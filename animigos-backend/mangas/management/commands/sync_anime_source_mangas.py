import json
import logging
import time
import urllib.error
import urllib.request

from django.core.management.base import BaseCommand
from django.db import transaction

from animes.models import Anime
from core.services.fuentes_externas import ANILIST_URL, USER_AGENT
from mangas.models import Manga
from mangas.services import _parse_media_node, recompute_manga_rankings, upsert_mangas_batch

logger = logging.getLogger(__name__)

ANIME_SOURCE_MANGA_QUERY = """
query ($ids: [Int]) {
  Page(page: 1, perPage: 50) {
    media(
      idMal_in: $ids,
      type: ANIME
    ) {
      id
      idMal
      source
      relations {
        edges {
          relationType(version: 2)
          node {
            id
            idMal
            type
            isAdult
            format
            countryOfOrigin
            status(version: 2)
            chapters
            volumes
            averageScore
            popularity
            favourites
            trending
            genres
            synonyms
            description(asHtml: false)
            startDate { year month day }
            endDate { year month day }
            title { romaji english native }
            coverImage { extraLarge large medium color }
            bannerImage
            tags {
              name
              category
              rank
              isMediaSpoiler
              isGeneralSpoiler
            }
            staff(sort: [RELEVANCE, ID], perPage: 4) {
              edges {
                role
                node {
                  id
                  name { full native }
                  image { large medium }
                }
              }
            }
          }
        }
      }
    }
  }
}
"""


def _fetch_anime_sources_batch(mal_ids: list[int], max_retries: int = 6) -> dict:
    body_bytes = json.dumps(
        {'query': ANIME_SOURCE_MANGA_QUERY, 'variables': {'ids': mal_ids}}
    ).encode('utf-8')
    headers = {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'User-Agent': USER_AGENT,
    }
    last_err = None
    for attempt in range(1, max_retries + 1):
        req = urllib.request.Request(ANILIST_URL, data=body_bytes, headers=headers, method='POST')
        try:
            with urllib.request.urlopen(req, timeout=25) as resp:
                rem_raw = resp.headers.get('X-RateLimit-Remaining')
                lim_raw = resp.headers.get('X-RateLimit-Limit')
                reset_raw = resp.headers.get('X-RateLimit-Reset')
                payload = json.loads(resp.read().decode('utf-8'))

                media = (((payload.get('data') or {}).get('Page')) or {}).get('media') or []
                remaining = int(rem_raw) if rem_raw and rem_raw.isdigit() else None
                limit = int(lim_raw) if lim_raw and lim_raw.isdigit() else None
                reset_ts = int(reset_raw) if reset_raw and reset_raw.isdigit() else None

                if remaining is not None and remaining <= 3:
                    now_ts = int(time.time())
                    wait_s = max(6, (reset_ts - now_ts + 2) if reset_ts and reset_ts > now_ts else 15)
                    time.sleep(min(wait_s, 65))

                return {
                    'ok': True,
                    'media': media,
                    'remaining': remaining,
                    'limit': limit,
                }
        except urllib.error.HTTPError as exc:
            last_err = exc
            if exc.code == 429:
                retry_hdr = exc.headers.get('Retry-After') if exc.headers else None
                wait_s = int(retry_hdr) + 3 if retry_hdr and retry_hdr.isdigit() else 63
                logger.warning("AniList HTTP 429 en batch anime->manga: esperando %ss...", wait_s)
                time.sleep(min(wait_s, 120))
                continue
            if exc.code in (500, 502, 503, 504):
                time.sleep(min(60, 5 * attempt))
                continue
            if exc.code == 400:
                return {'ok': True, 'media': [], 'remaining': None, 'limit': None}
            raise
        except Exception as exc:
            last_err = exc
            time.sleep(min(45, 5 * attempt))

    return {'ok': False, 'media': [], 'error': str(last_err), 'remaining': None, 'limit': None}


class Command(BaseCommand):
    help = (
        "Escanea todos los animes de la BD local (en lotes de 50 vía AniList GraphQL, rate-limit safe), "
        "identifica los que son adaptaciones de Manga/Manhwa/Manhua/Novela Ligera y asegura que cada obra "
        "original exista en la tabla Manga y esté vinculada bidireccionalmente con su anime."
    )

    def add_arguments(self, parser):
        parser.add_argument(
            '--delay',
            type=float,
            default=2.2,
            help='Pausa mínima entre lotes de 50 animes (default: 2.2s -> ~27 req/min).',
        )
        parser.add_argument(
            '--max-batches',
            type=int,
            default=0,
            help='Máximo de lotes de 50 animes a procesar (0 = todos los animes no vinculados).',
        )
        parser.add_argument(
            '--start-batch',
            type=int,
            default=1,
            help='Lote inicial para reanudar (1-indexed).',
        )

    def handle(self, *args, **options):
        delay = max(1.0, options['delay'])
        max_batches = max(0, options['max_batches'])
        start_batch = max(1, options['start_batch'])

        linked_anime_ids: set[int] = set()
        for rel_list in Manga.objects.values_list('related_anime_mal_ids', flat=True).iterator():
            if rel_list:
                linked_anime_ids.update(int(x) for x in rel_list if x)

        candidate_mal_ids = list(
            Anime.objects.exclude(type__iexact='MUSIC')
            .exclude(mal_id__in=linked_anime_ids)
            .order_by('-scored_by', '-score', 'mal_id')
            .values_list('mal_id', flat=True)
        )

        batch_size = 50
        batches = [
            candidate_mal_ids[i:i + batch_size]
            for i in range(0, len(candidate_mal_ids), batch_size)
        ]
        if start_batch > 1:
            batches = batches[start_batch - 1:]
        if max_batches > 0:
            batches = batches[:max_batches]

        total_batches = len(batches)
        before_mangas = Manga.objects.count()
        self.stdout.write(
            self.style.MIGRATE_HEADING(
                f"Iniciando backfill Anime -> Obra Original: {len(candidate_mal_ids)} animes sin enlace "
                f"en {total_batches} lotes de 50 (delay={delay}s). BD Manga actual: {before_mangas}."
            )
        )
        self.stdout.flush()

        total_adapted_animes = 0
        total_source_nodes = 0
        links_updated = 0

        for idx, mal_batch in enumerate(batches, start=1):
            res = _fetch_anime_sources_batch(mal_batch)
            if not res.get('ok'):
                self.stderr.write(f"  [Lote {idx}/{total_batches}] omitido: {res.get('error')}")
                time.sleep(delay)
                continue

            media_list = res.get('media') or []
            adapted_media = [
                a for a in media_list
                if (a.get('source') or '').upper()
                in ('MANGA', 'LIGHT_NOVEL', 'WEB_NOVEL', 'NOVEL', 'ONE_SHOT')
            ]
            total_adapted_animes += len(adapted_media)

            # Mapa anilist_id -> (node, set of anime mal_ids)
            source_nodes_by_al: dict[int, tuple[dict, set[int]]] = {}
            for anime_node in adapted_media:
                anime_mal_id = anime_node.get('idMal')
                if not anime_mal_id:
                    continue
                edges = ((anime_node.get('relations') or {}).get('edges')) or []
                for edge in edges:
                    rel_type = (edge.get('relationType') or '').upper()
                    node = edge.get('node') or {}
                    if node.get('type') != 'MANGA':
                        continue
                    if rel_type not in ('SOURCE', 'ADAPTATION'):
                        continue
                    al_id = node.get('id')
                    if not al_id:
                        continue
                    if al_id not in source_nodes_by_al:
                        source_nodes_by_al[al_id] = (node, {int(anime_mal_id)})
                    else:
                        source_nodes_by_al[al_id][1].add(int(anime_mal_id))

            if source_nodes_by_al:
                parsed_list = []
                for al_id, (mnode, anime_set) in source_nodes_by_al.items():
                    parsed = _parse_media_node(mnode, is_detail=False)
                    parsed['related_anime_mal_ids'] = sorted(anime_set)
                    parsed_list.append(parsed)

                total_source_nodes += len(parsed_list)
                saved_objs = upsert_mangas_batch(parsed_list, is_detail=False)

                # Fusionar related_anime_mal_ids sin perder los que ya existían
                al_to_anime_set = {al_id: aset for al_id, (_, aset) in source_nodes_by_al.items()}
                to_merge = []
                for obj in saved_objs:
                    extra = al_to_anime_set.get(obj.anilist_id)
                    if not extra:
                        continue
                    existing = set(obj.related_anime_mal_ids or [])
                    merged = sorted(existing | extra)
                    if merged != (obj.related_anime_mal_ids or []):
                        obj.related_anime_mal_ids = merged
                        to_merge.append(obj)
                if to_merge:
                    with transaction.atomic():
                        Manga.objects.bulk_update(to_merge, ['related_anime_mal_ids'])
                    links_updated += len(to_merge)

            if idx == 1 or idx % 10 == 0 or idx == total_batches:
                rem_txt = (
                    f"{res['remaining']}/{res['limit']}"
                    if res.get('remaining') is not None
                    else 'n/a'
                )
                now_total = Manga.objects.count()
                self.stdout.write(
                    f"  [Lote {idx}/{total_batches}] adaptados={total_adapted_animes} | "
                    f"fuentes={total_source_nodes} | enlaces_act={links_updated} | "
                    f"rate={rem_txt} | total BD={now_total} (+{now_total - before_mangas})"
                )
                self.stdout.flush()

            if idx % 50 == 0:
                rk = recompute_manga_rankings()
                self.stdout.write(
                    f"  [Checkpoint] Rankings actualizados -> Manga={rk['ranked_manga']} | "
                    f"Novelas={rk['ranked_novels']} | +18={rk['ranked_adult']}"
                )
                self.stdout.flush()

            time.sleep(delay)

        rk_final = recompute_manga_rankings()
        after_mangas = Manga.objects.count()
        final_linked: set[int] = set()
        for rel_list in Manga.objects.values_list('related_anime_mal_ids', flat=True).iterator():
            if rel_list:
                final_linked.update(int(x) for x in rel_list if x)

        self.stdout.write(
            self.style.SUCCESS(
                f"\nBackfill Anime -> Manga/Novela completado:\n"
                f"  - Total BD Manga/Novelas: {after_mangas} (+{after_mangas - before_mangas} nuevas obras originales)\n"
                f"  - Animes únicos vinculados a su obra original: {len(final_linked)} (antes: {len(linked_anime_ids)})\n"
                f"  - Rankings finales -> Manga/Manhwa/Manhua: {rk_final['ranked_manga']} | "
                f"Novelas: {rk_final['ranked_novels']} | +18: {rk_final['ranked_adult']}"
            )
        )
