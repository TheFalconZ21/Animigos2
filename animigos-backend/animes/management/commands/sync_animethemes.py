import time
import requests
from django.core.management.base import BaseCommand
from animes.models import Anime, AnimeTheme

ANIMETHEMES_GRAPHQL_URL = 'https://graphql.animethemes.moe/'
HEADERS = {
    'User-Agent': 'Animigos/2.0 (Anime Social Platform; respectful sync)',
    'Content-Type': 'application/json',
    'Accept': 'application/json',
}

PAGE_QUERY = """
query ($first: Int!, $page: Int!, $sort: [AnimeSort!], $year: Int) {
  animePagination(first: $first, page: $page, sort: $sort, year: $year) {
    paginatorInfo {
      currentPage
      lastPage
      total
      hasMorePages
    }
    data {
      id
      slug
      resources(first: 15) {
        edges {
          node {
            site
            externalId
          }
        }
      }
      animethemes {
        id
        type
        sequence
        slug
        song {
          title {
            romaji
            native
          }
          performances {
            artist {
              name {
                main
                native
              }
            }
          }
        }
        animethemeentries {
          version
          episodes
          nsfw
          spoiler
          videos(first: 6) {
            edges {
              node {
                basename
                link
                resolution
                nc
                audio {
                  link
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


def _extract_mal_id(anime_node: dict) -> int | None:
    edges = ((anime_node.get('resources') or {}).get('edges') or [])
    for edge in edges:
        node = (edge or {}).get('node') or {}
        if str(node.get('site') or '').upper() == 'MAL' and node.get('externalId'):
            try:
                return int(node['externalId'])
            except (TypeError, ValueError):
                return None
    return None


def _pick_best_entry_and_video(entries: list) -> tuple[dict | None, dict | None]:
    """
    Elige el mejor video disponible para un OP/ED:
    1) Prioriza entradas sin spoiler/nsfw cuando existan,
    2) Prioriza videos creditless (nc=True),
    3) Prioriza mayor resolución (1080p > 720p > resto).
    """
    best_score = None
    best_pair: tuple[dict | None, dict | None] = (None, None)

    for entry in (entries or []):
        if not isinstance(entry, dict):
            continue
        vid_edges = ((entry.get('videos') or {}).get('edges') or [])
        for v_edge in vid_edges:
            vid = (v_edge or {}).get('node') or {}
            link = str(vid.get('link') or '').strip()
            if not link:
                continue
            is_nc = 1 if vid.get('nc') else 0
            no_spoiler = 0 if entry.get('spoiler') else 1
            no_nsfw = 0 if entry.get('nsfw') else 1
            res = int(vid.get('resolution') or 0)
            # Preferir 720p/1080p sobre resoluciones extremas o 0
            res_score = 1080 if res == 1080 else (900 if res == 720 else res)
            score = (is_nc, no_nsfw, no_spoiler, res_score)
            if best_score is None or score > best_score:
                best_score = score
                best_pair = (entry, vid)

    return best_pair


def _parse_anime_themes_payload(anime_node: dict, mal_id: int) -> list[dict]:
    anime_slug = str(anime_node.get('slug') or '').strip()[:255]
    parsed = []

    for theme in (anime_node.get('animethemes') or []):
        if not isinstance(theme, dict):
            continue
        theme_type = str(theme.get('type') or '').upper().strip()
        if theme_type not in ('OP', 'ED'):
            continue

        at_id = theme.get('id')
        if not at_id:
            continue

        entry, video = _pick_best_entry_and_video(theme.get('animethemeentries') or [])
        if not video:
            continue

        song = theme.get('song') or {}
        title_obj = song.get('title') or {}
        song_title = str(title_obj.get('romaji') or title_obj.get('native') or '').strip()[:400]
        song_native = str(title_obj.get('native') or '').strip()[:400]

        artists = []
        seen_artists = set()
        for perf in (song.get('performances') or []):
            art = (perf or {}).get('artist') or {}
            name_obj = art.get('name') or {}
            a_name = str(name_obj.get('main') or name_obj.get('native') or '').strip()
            if a_name and a_name.lower() not in seen_artists:
                seen_artists.add(a_name.lower())
                artists.append(a_name)

        seq = int(theme.get('sequence') or 1)
        slug = str(theme.get('slug') or f'{theme_type}{seq}').strip()[:24]
        audio_obj = video.get('audio') or {}

        parsed.append({
            'animethemes_id': int(at_id),
            'anime_id': mal_id,
            'animethemes_slug': anime_slug,
            'theme_type': theme_type,
            'sequence': max(1, seq),
            'slug': slug,
            'song_title': song_title,
            'song_title_native': song_native,
            'artists': artists,
            'episodes': str((entry or {}).get('episodes') or '').strip()[:120],
            'video_url': str(video.get('link') or '').strip(),
            'audio_url': str(audio_obj.get('link') or '').strip(),
            'video_basename': str(video.get('basename') or '').strip()[:300],
            'resolution': int(video.get('resolution')) if video.get('resolution') else None,
            'is_creditless': bool(video.get('nc', False)),
            'is_spoiler': bool((entry or {}).get('spoiler', False)),
            'is_nsfw': bool((entry or {}).get('nsfw', False)),
        })

    return parsed


def _upsert_themes_batch(records: list[dict]) -> tuple[int, int]:
    if not records:
        return 0, 0

    # Dedup por animethemes_id dentro del lote
    by_id = {r['animethemes_id']: r for r in records}
    existing = {
        obj.animethemes_id: obj
        for obj in AnimeTheme.objects.filter(animethemes_id__in=by_id.keys())
    }

    to_create = []
    to_update = []
    update_fields = [
        'anime_id', 'animethemes_slug', 'theme_type', 'sequence', 'slug',
        'song_title', 'song_title_native', 'artists', 'episodes',
        'video_url', 'audio_url', 'video_basename', 'resolution',
        'is_creditless', 'is_spoiler', 'is_nsfw',
    ]

    for at_id, rec in by_id.items():
        if at_id in existing:
            obj = existing[at_id]
            for f in update_fields:
                setattr(obj, f, rec[f])
            to_update.append(obj)
        else:
            to_create.append(AnimeTheme(**rec))

    if to_create:
        AnimeTheme.objects.bulk_create(to_create, ignore_conflicts=True)
    if to_update:
        AnimeTheme.objects.bulk_update(to_update, update_fields, batch_size=200)

    return len(to_create), len(to_update)


class Command(BaseCommand):
    help = 'Nutre la tabla AnimeTheme (Openings y Endings con links .webm/.ogg) desde AnimeThemes.moe GraphQL.'

    def add_arguments(self, parser):
        parser.add_argument('--start-page', type=int, default=1, help='Página inicial (default: 1)')
        parser.add_argument('--max-pages', type=int, default=0, help='Máximo de páginas a procesar (0 = todas)')
        parser.add_argument('--page-size', type=int, default=50, help='Animes por página (default: 50, máx: 100)')
        parser.add_argument('--delay', type=float, default=1.1, help='Segundos de pausa entre peticiones (default: 1.1)')
        parser.add_argument(
            '--sort',
            type=str,
            default='',
            help='Orden opcional de AnimeThemes GraphQL (ej. UPDATED_AT_DESC, CREATED_AT_DESC, YEAR_DESC, ID)',
        )
        parser.add_argument(
            '--year',
            type=int,
            default=0,
            help='Filtrar solo animes de un año específico (0 = todos)',
        )

    def handle(self, *args, **options):
        start_page = max(1, int(options['start_page']))
        max_pages = max(0, int(options['max_pages']))
        page_size = max(10, min(100, int(options['page_size'])))
        delay = max(0.15, float(options['delay']))
        sort_val = str(options.get('sort') or '').strip().upper()
        year_val = int(options.get('year') or 0)

        existing_mal_ids = set(Anime.objects.values_list('mal_id', flat=True))
        mode_desc = f'sort={sort_val}' if sort_val else 'catálogo completo'
        if year_val > 0:
            mode_desc += f', year={year_val}'
        self.stdout.write(
            self.style.MIGRATE_HEADING(
                f'Iniciando sincronización AnimeThemes.moe ({mode_desc} | catálogo local: {len(existing_mal_ids)} animes)...'
            )
        )

        page = start_page
        pages_done = 0
        total_created = 0
        total_updated = 0
        matched_animes = 0

        while True:
            if max_pages and pages_done >= max_pages:
                break

            gql_vars = {'first': page_size, 'page': page}
            if sort_val:
                gql_vars['sort'] = [sort_val]
            if year_val > 0:
                gql_vars['year'] = year_val

            resp_json = None
            for attempt in range(4):
                try:
                    resp = requests.post(
                        ANIMETHEMES_GRAPHQL_URL,
                        json={'query': PAGE_QUERY, 'variables': gql_vars},
                        headers=HEADERS,
                        timeout=30,
                    )
                    if resp.status_code == 429:
                        wait_s = min(30, 4 * (attempt + 1))
                        self.stdout.write(self.style.WARNING(f'  [429] Rate limit en pág {page}, esperando {wait_s}s...'))
                        time.sleep(wait_s)
                        continue
                    if resp.status_code >= 500:
                        wait_s = 3 * (attempt + 1)
                        self.stdout.write(self.style.WARNING(f'  [{resp.status_code}] Error temporal en pág {page}, reintentando en {wait_s}s...'))
                        time.sleep(wait_s)
                        continue
                    resp.raise_for_status()
                    resp_json = resp.json()
                    break
                except Exception as exc:
                    if attempt == 3:
                        self.stderr.write(f'Error definitivo en página {page}: {exc}')
                        return
                    time.sleep(2 * (attempt + 1))

            if not resp_json or resp_json.get('errors'):
                self.stderr.write(f'Errores GraphQL en página {page}: {resp_json.get("errors") if resp_json else "sin respuesta"}')
                break

            pag = ((resp_json.get('data') or {}).get('animePagination') or {})
            info = pag.get('paginatorInfo') or {}
            anime_list = pag.get('data') or []
            if not anime_list:
                break

            batch_records = []
            page_matched = 0
            for a_node in anime_list:
                mal_id = _extract_mal_id(a_node)
                if not mal_id or mal_id not in existing_mal_ids:
                    continue
                page_matched += 1
                batch_records.extend(_parse_anime_themes_payload(a_node, mal_id))

            c_cnt, u_cnt = _upsert_themes_batch(batch_records)
            total_created += c_cnt
            total_updated += u_cnt
            matched_animes += page_matched
            pages_done += 1

            last_page = info.get('lastPage') or '?'
            self.stdout.write(
                f'  Página {page}/{last_page}: {page_matched} animes cruzados | +{c_cnt} nuevos, ~{u_cnt} actualizados (acum: {total_created + total_updated} temas)'
            )

            if not info.get('hasMorePages'):
                break
            page += 1
            time.sleep(delay)

        op_count = AnimeTheme.objects.filter(theme_type='OP').count()
        ed_count = AnimeTheme.objects.filter(theme_type='ED').count()
        self.stdout.write(
            self.style.SUCCESS(
                f'Sincronización completada: {matched_animes} animes cruzados | Total en BD: {op_count} OPs + {ed_count} EDs = {op_count + ed_count} temas.'
            )
        )
