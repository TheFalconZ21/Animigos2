"""
Enriquece registros incompletos (stubs) de Anime desde Jikan v4 (MyAnimeList):
- Rellena póster real, sinopsis, tipo (PV/CM/Special/OVA/etc.), estudio, año, episodios, géneros.
- Limpia entidades HTML doblemente escapadas en títulos (&amp;#039; -> ').

Ejemplos:
  python manage.py enrich_anime_stubs --username hatsunemiku2
  python manage.py enrich_anime_stubs --limit 100 --delay 0.85
"""

import time
import urllib.error
from django.core.management.base import BaseCommand
from django.db.models import Q

from animes.enrichment import enrich_anime_from_jikan, is_anime_stub
from animes.models import Anime
from users.models import User, UserAnimeEntry


class Command(BaseCommand):
    help = 'Enriquece animes incompletos (stubs con placeholder.jpg o sin metadatos) desde Jikan v4.'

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
            default=0.85,
            help='Pausa en segundos entre peticiones a Jikan v4 (default: 0.85s).',
        )

    def handle(self, *args, **options):
        username = (options['username'] or '').strip()
        limit = max(1, int(options['limit']))
        delay = max(0.35, float(options['delay']))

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
        self.stdout.write(f"Encontrados {total} animes stub por enriquecer.")

        enriched = 0
        failed = 0
        for idx, anime in enumerate(targets, start=1):
            if not is_anime_stub(anime):
                continue

            success = False
            for attempt in range(3):
                try:
                    success = enrich_anime_from_jikan(anime, timeout=8.0)
                    break
                except urllib.error.HTTPError as e:
                    if e.code == 429:
                        wait_s = 3.0 * (attempt + 1)
                        self.stdout.write(
                            self.style.WARNING(f"  [429] Rate limit en #{anime.mal_id}, esperando {wait_s:.1f}s...")
                        )
                        time.sleep(wait_s)
                    else:
                        break

            if success:
                enriched += 1
            else:
                failed += 1

            if idx % 15 == 0 or idx == total:
                self.stdout.write(
                    f"  Progreso: {idx}/{total} (enriquecidos={enriched}, sin_cambios={failed})"
                )

            if idx < total:
                time.sleep(delay)

        self.stdout.write(
            self.style.SUCCESS(
                f"Finalizado: {enriched} animes enriquecidos, {failed} sin cambios (de {total} procesados)."
            )
        )
