"""
Sincroniza `country_of_origin` y `is_japanese_origin` en la tabla Anime usando:
  1. Cruce local instantáneo con estudios no japoneses y con `Manga.objects.exclude(country_of_origin='JP')`.
  2. Batches de 50 animes contra AniList GraphQL (`countryOfOrigin`, `studios`, `relations.edges.node.countryOfOrigin`)
     para detectar donghua (CN/TW/HK), aeni (KR) y adaptaciones de manhwa/manhua (ej. Solo Leveling, Tower of God).
"""

import json
import time
import urllib.error
import urllib.request
from typing import Dict, List, Set

from django.core.management.base import BaseCommand
from django.db.models import Q

from animes.models import Anime
from animes.origin import compute_is_japanese_origin, is_non_japanese_studio
from mangas.models import Manga

ANILIST_URL = 'https://graphql.anilist.co'

ANILIST_ORIGIN_BATCH_QUERY = """
query ($malIds: [Int], $perPage: Int) {
  Page(perPage: $perPage) {
    media(idMal_in: $malIds, type: ANIME) {
      idMal
      countryOfOrigin
      studios(isMain: true) {
        nodes { name }
      }
      relations {
        edges {
          relationType
          node {
            type
            countryOfOrigin
          }
        }
      }
    }
  }
}
"""


def _fetch_anilist_origin_batch(mal_ids: List[int]) -> Dict[int, dict]:
    if not mal_ids:
        return {}
    payload = json.dumps({
        'query': ANILIST_ORIGIN_BATCH_QUERY,
        'variables': {'malIds': mal_ids, 'perPage': len(mal_ids)},
    }).encode('utf-8')
    req = urllib.request.Request(
        ANILIST_URL,
        data=payload,
        headers={
            'Content-Type': 'application/json',
            'Accept': 'application/json',
            'User-Agent': 'AnimigosOriginSync/1.0',
        },
        method='POST',
    )
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=20) as resp:
                data = json.loads(resp.read().decode('utf-8'))
            media_list = ((data.get('data') or {}).get('Page') or {}).get('media') or []
            return {int(m['idMal']): m for m in media_list if m and m.get('idMal')}
        except urllib.error.HTTPError as e:
            if e.code == 429:
                retry_after = int(e.headers.get('Retry-After', '30') or '30')
                wait_s = min(max(retry_after, 5), 65)
                time.sleep(wait_s)
                continue
            if e.code >= 500 and attempt < 3:
                time.sleep(2 * (attempt + 1))
                continue
            return {}
        except Exception:
            if attempt < 3:
                time.sleep(2 * (attempt + 1))
                continue
            return {}
    return {}


class Command(BaseCommand):
    help = 'Sincroniza country_of_origin e is_japanese_origin para el filtro "Solo animes japoneses".'

    def add_arguments(self, parser):
        parser.add_argument(
            '--local-only',
            action='store_true',
            help='Solo ejecuta el cruce local (Manga no japonés + estudios conocidos) sin consultar AniList.',
        )
        parser.add_argument(
            '--force',
            action='store_true',
            help='Re-sincroniza también animes que ya tienen country_of_origin.',
        )
        parser.add_argument(
            '--limit',
            type=int,
            default=0,
            help='Máximo de animes a consultar en AniList (0 = todos los pendientes).',
        )
        parser.add_argument(
            '--batch-size',
            type=int,
            default=50,
            help='Tamaño de lote para AniList GraphQL (máx. 50).',
        )
        parser.add_argument(
            '--sleep',
            type=float,
            default=0.75,
            help='Pausa en segundos entre lotes para respetar el rate limit de AniList.',
        )

    def handle(self, *args, **options):
        # Paso 1: Mapa de mal_id -> países no japoneses desde la tabla Manga
        non_jp_manga_by_mal: Dict[int, Set[str]] = {}
        non_jp_mangas = (
            Manga.objects.exclude(country_of_origin='JP')
            .exclude(country_of_origin='')
            .values_list('country_of_origin', 'related_anime_mal_ids')
        )
        for origin_code, mal_list in non_jp_mangas:
            code = str(origin_code or '').strip().upper()
            if not code or code == 'JP' or not isinstance(mal_list, list):
                continue
            for mid in mal_list:
                try:
                    mid_int = int(mid)
                except (TypeError, ValueError):
                    continue
                non_jp_manga_by_mal.setdefault(mid_int, set()).add(code)

        self.stdout.write(
            f'[1/2] Cruce local: {len(non_jp_manga_by_mal)} animes vinculados a Manhwa/Manhua/Novelas no japonesas.'
        )

        # Marcar inmediatamente los que ya sabemos localmente que no son japoneses
        local_non_jp_ids: Set[int] = set(non_jp_manga_by_mal.keys())
        for mal_id, studio in Anime.objects.exclude(studio='').values_list('mal_id', 'studio'):
            if is_non_japanese_studio(studio):
                local_non_jp_ids.add(mal_id)

        if local_non_jp_ids:
            updated_local = Anime.objects.filter(
                mal_id__in=local_non_jp_ids,
                is_japanese_origin=True,
            ).update(is_japanese_origin=False)
            self.stdout.write(
                f'      -> {updated_local} animes marcados como is_japanese_origin=False vía cruce local.'
            )

        if options['local_only']:
            self.stdout.write(self.style.SUCCESS('Cruce local finalizado (--local-only).'))
            return

        # Paso 2: Consulta en lotes a AniList GraphQL (priorizando los más populares / puntuados)
        qs = Anime.objects.all().order_by('-scored_by', 'popularity', 'mal_id')
        if not options['force']:
            qs = qs.filter(Q(country_of_origin='') | Q(country_of_origin__isnull=True))

        limit = int(options['limit'] or 0)
        if limit > 0:
            qs = qs[:limit]

        animes_to_sync = list(qs.only('mal_id', 'studio', 'country_of_origin', 'is_japanese_origin'))
        total = len(animes_to_sync)
        self.stdout.write(f'[2/2] Sincronizando {total} animes contra AniList GraphQL...')

        batch_size = max(1, min(50, int(options['batch_size'] or 50)))
        sleep_s = max(0.0, float(options['sleep'] or 0.75))

        synced = 0
        non_jp_count = 0

        for i in range(0, total, batch_size):
            chunk = animes_to_sync[i : i + batch_size]
            mal_ids = [a.mal_id for a in chunk]
            media_map = _fetch_anilist_origin_batch(mal_ids)

            to_update: List[Anime] = []
            for anime in chunk:
                m = media_map.get(anime.mal_id)
                if m:
                    country = str(m.get('countryOfOrigin') or '').strip().upper()[:10]
                    studio_nodes = ((m.get('studios') or {}).get('nodes') or [])
                    extra_studios = [n.get('name') for n in studio_nodes if isinstance(n, dict) and n.get('name')]
                    rel_edges = ((m.get('relations') or {}).get('edges') or [])
                    is_jp = compute_is_japanese_origin(
                        country_of_origin=country,
                        studio=anime.studio,
                        extra_studios=extra_studios,
                        anilist_relation_edges=rel_edges,
                        linked_source_countries=non_jp_manga_by_mal.get(anime.mal_id),
                    )
                    anime.country_of_origin = country or 'JP'
                    anime.is_japanese_origin = is_jp
                    if not is_jp:
                        non_jp_count += 1
                    to_update.append(anime)
                    synced += 1
                else:
                    # No existe en AniList -> aplicar heurística local y marcar para no re-consultar
                    is_jp = compute_is_japanese_origin(
                        country_of_origin='',
                        studio=anime.studio,
                        linked_source_countries=non_jp_manga_by_mal.get(anime.mal_id),
                    )
                    anime.country_of_origin = 'UNK'
                    anime.is_japanese_origin = is_jp
                    if not is_jp:
                        non_jp_count += 1
                    to_update.append(anime)

            if to_update:
                Anime.objects.bulk_update(to_update, ['country_of_origin', 'is_japanese_origin'])

            done = min(i + batch_size, total)
            if done % 500 == 0 or done == total:
                self.stdout.write(
                    f'      Progreso: {done}/{total} (encontrados en AniList: {synced}, no japoneses: {non_jp_count})'
                )

            if done < total and sleep_s > 0:
                time.sleep(sleep_s)

        total_non_jp = Anime.objects.filter(is_japanese_origin=False).count()
        self.stdout.write(
            self.style.SUCCESS(
                f'Sincronización completada. Total de animes no japoneses en BD: {total_non_jp}.'
            )
        )
