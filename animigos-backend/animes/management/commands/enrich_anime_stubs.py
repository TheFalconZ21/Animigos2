"""
Enriquece registros incompletos (stubs) de Anime usando:
  1. AniList GraphQL en lotes de 50 (~60ms por lote).
  2. MyAnimeList HTML directo (~350ms) para PVs, CMs, Recaps y Planetariums
     que no están indexados en AniList.

Ejemplos:
  python manage.py enrich_anime_stubs --username hatsunemiku2
  python manage.py enrich_anime_stubs --limit 200 --delay 0.6
"""

import time
import urllib.error
from django.core.management.base import BaseCommand
from django.db.models import Q

from animes.enrichment import (
    apply_anilist_media,
    enrich_anime_from_mal_html,
    fetch_anilist_by_mal_ids,
    is_anime_stub,
)
from animes.models import Anime
from users.models import User, UserAnimeEntry


class Command(BaseCommand):
    help = 'Enriquece animes incompletos (stubs con placeholder.jpg o sin metadatos) vía AniList + MAL.'

    def add_arguments(self, parser):
        parser.add_argument(
            '--username',
            type=str,
            default='',
            help='Enriquecer únicamente los animes incompletos de la lista de un usuario específico.',
        )
        parser.add_argument(
            '--limit',
            type=int,
            default=200,
            help='Máximo de animes a procesar en esta ejecución (default: 200).',
        )
        parser.add_argument(
            '--delay',
            type=float,
            default=0.6,
            help='Pausa en segundos entre peticiones directas a MyAnimeList HTML (default: 0.6s).',
        )

    def handle(self, *args, **options):
        username = (options['username'] or '').strip()
        limit = max(1, int(options['limit']))
        delay = max(0.3, float(options['delay']))

        stub_q = (
            Q(image_url='')
            | Q(image_url__icontains='placeholder')
            | Q(synopsis__startswith='Importado desde Top MyAnimeList')
            | Q(synopsis__startswith='Importado automáticamente desde MyAnimeList')
            | Q(title__icontains='&amp;')
            | Q(title__icontains='&#039;')
        )

        if username:
            user = User.objects.filter(username__iexact=username).first()
            if not user:
                self.stderr.write(self.style.ERROR(f"Usuario '{username}' no encontrado."))
                return
            mal_ids = list(
                UserAnimeEntry.objects.filter(user=user).values_list('anime_id', flat=True)
            )
            qs = Anime.objects.filter(mal_id__in=mal_ids).filter(stub_q).order_by('mal_id')
        else:
            qs = Anime.objects.filter(stub_q).order_by('rank', 'mal_id')

        targets = list(qs[:limit])
        total = len(targets)
        self.stdout.write(f"Encontrados {total} animes stub por enriquecer.", ending='\n')
        self.stdout.flush()

        # Fase 1: Batch por AniList GraphQL (50 por llamada)
        anilist_enriched = 0
        remaining_for_mal = []
        for i in range(0, total, 50):
            batch = targets[i : i + 50]
            batch_ids = [a.mal_id for a in batch]
            media_map = fetch_anilist_by_mal_ids(batch_ids, timeout=10.0)
            for anime in batch:
                media = media_map.get(anime.mal_id)
                if media and apply_anilist_media(anime, media) and not is_anime_stub(anime):
                    anilist_enriched += 1
                else:
                    remaining_for_mal.append(anime)
            time.sleep(0.35)

        self.stdout.write(
            f"Fase 1 (AniList batch): {anilist_enriched} enriquecidos. "
            f"Pendientes para Fase 2 (MAL HTML): {len(remaining_for_mal)}."
        )
        self.stdout.flush()

        # Fase 2: Fallback directo a MyAnimeList HTML para PVs/CMs/Planetariums
        mal_enriched = 0
        failed = 0
        total_mal = len(remaining_for_mal)
        for idx, anime in enumerate(remaining_for_mal, start=1):
            success = False
            for attempt in range(3):
                try:
                    success = enrich_anime_from_mal_html(anime, timeout=8.0)
                    break
                except urllib.error.HTTPError as e:
                    if e.code in (429, 403):
                        wait_s = 3.0 * (attempt + 1)
                        self.stdout.write(
                            self.style.WARNING(f"  [{e.code}] Rate limit en #{anime.mal_id}, esperando {wait_s:.1f}s...")
                        )
                        self.stdout.flush()
                        time.sleep(wait_s)
                    else:
                        break

            if success:
                mal_enriched += 1
            else:
                failed += 1

            if idx % 15 == 0 or idx == total_mal:
                self.stdout.write(
                    f"  Fase 2 progreso: {idx}/{total_mal} (MAL enriquecidos={mal_enriched}, sin_cambios={failed})"
                )
                self.stdout.flush()

            if idx < total_mal:
                time.sleep(delay)

        self.stdout.write(
            self.style.SUCCESS(
                f"Finalizado: {anilist_enriched} vía AniList + {mal_enriched} vía MAL HTML "
                f"({anilist_enriched + mal_enriched}/{total} enriquecidos, {failed} sin cambios)."
            )
        )
        self.stdout.flush()
