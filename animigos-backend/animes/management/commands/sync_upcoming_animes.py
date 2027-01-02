import datetime
import html
import re
import time
from django.core.cache import cache
from django.core.management.base import BaseCommand
from django.utils import timezone

from animes.models import Anime
from core.services.fuentes_externas import ANILIST_URL, _post_json

UPCOMING_STATUS_QUERY = """
query ($page: Int) {
  Page(page: $page, perPage: 50) {
    pageInfo { hasNextPage currentPage lastPage total }
    media(type: ANIME, status: NOT_YET_RELEASED, sort: POPULARITY_DESC, isAdult: false) {
      idMal
      title { romaji english native }
      description(asHtml: false)
      coverImage { extraLarge large }
      bannerImage
      averageScore
      popularity
      episodes
      duration
      status
      season
      seasonYear
      startDate { year month day }
      format
      genres
      tags { name category rank isMediaSpoiler }
      studios(isMain: true) { nodes { name } }
    }
  }
}
"""

FUTURE_YEAR_QUERY = """
query ($page: Int, $startDateGreater: FuzzyDateInt) {
  Page(page: $page, perPage: 50) {
    pageInfo { hasNextPage currentPage lastPage total }
    media(type: ANIME, startDate_greater: $startDateGreater, sort: POPULARITY_DESC, isAdult: false) {
      idMal
      title { romaji english native }
      description(asHtml: false)
      coverImage { extraLarge large }
      bannerImage
      averageScore
      popularity
      episodes
      duration
      status
      season
      seasonYear
      startDate { year month day }
      format
      genres
      tags { name category rank isMediaSpoiler }
      studios(isMain: true) { nodes { name } }
    }
  }
}
"""

BY_MAL_IDS_QUERY = """
query ($ids: [Int]) {
  Page(page: 1, perPage: 50) {
    media(type: ANIME, idMal_in: $ids) {
      idMal
      coverImage { extraLarge large }
      bannerImage
      status
      season
      seasonYear
      startDate { year month day }
      popularity
    }
  }
}
"""

HTML_TAG_RE = re.compile(r'<[^>]+>')


def _clean_synopsis(raw: str) -> str:
    if not raw:
        return ''
    cleaned = HTML_TAG_RE.sub('', raw)
    return html.unescape(cleaned).strip()


def _parse_start_date(sd: dict | None) -> datetime.date | None:
    if not isinstance(sd, dict):
        return None
    y = sd.get('year')
    if not isinstance(y, int) or y < 1900 or y > 2100:
        return None
    m = sd.get('month') if isinstance(sd.get('month'), int) and 1 <= sd.get('month') <= 12 else 1
    d = sd.get('day') if isinstance(sd.get('day'), int) and 1 <= sd.get('day') <= 28 else 1
    try:
        return datetime.date(y, m, d)
    except ValueError:
        return None


def _build_tags(raw_tags: list | None) -> tuple[list[dict], str]:
    if not isinstance(raw_tags, list):
        return [], ''
    cleaned = []
    cache_parts = []
    for t in raw_tags:
        if not isinstance(t, dict) or t.get('isMediaSpoiler'):
            continue
        name = str(t.get('name') or '').strip()
        if not name:
            continue
        cleaned.append({
            'name': name,
            'category': str(t.get('category') or '').strip(),
            'rank': int(t.get('rank') or 0),
        })
        cache_parts.append(name.lower())
    tags_cache = ('|' + '|'.join(cache_parts) + '|') if cache_parts else ''
    return cleaned, tags_cache


class Command(BaseCommand):
    help = "Sincroniza todos los animes por estrenar (2027, 2028+ y TBA sin fecha) desde AniList con idMal."

    def add_arguments(self, parser):
        parser.add_argument(
            '--max-pages',
            type=int,
            default=30,
            help='Máximo de páginas de 50 animes por consulta (default: 30 = hasta 1500 títulos por pasada)',
        )
        parser.add_argument(
            '--delay',
            type=float,
            default=0.85,
            help='Pausa en segundos entre páginas para respetar rate limit de AniList (default: 0.85s)',
        )
        parser.add_argument(
            '--year-from',
            type=int,
            default=2027,
            help='Año inicial para la pasada de futuros estrenos (default: 2027)',
        )

    def _upsert_media(self, m: dict, seen_mal_ids: set[int]) -> tuple[int, int]:
        mal_id = m.get('idMal')
        if not isinstance(mal_id, int) or mal_id <= 0 or mal_id in seen_mal_ids:
            return 0, 0
        seen_mal_ids.add(mal_id)

        titles = m.get('title') or {}
        title = (titles.get('romaji') or titles.get('english') or '').strip()
        if not title:
            return 0, 0

        title_en = (titles.get('english') or '').strip()[:300]
        title_jp = (titles.get('native') or '').strip()[:300]
        synopsis = _clean_synopsis(m.get('description') or '')
        cover = m.get('coverImage') or {}
        image_url = (cover.get('extraLarge') or cover.get('large') or '').strip()
        banner_url = (m.get('bannerImage') or '').strip()

        avg_score = m.get('averageScore')
        score_10 = round(float(avg_score) / 10.0, 2) if isinstance(avg_score, (int, float)) and avg_score > 0 else None
        popularity = m.get('popularity') if isinstance(m.get('popularity'), int) else None
        episodes = m.get('episodes') if isinstance(m.get('episodes'), int) and m.get('episodes') > 0 else None
        duration = m.get('duration') if isinstance(m.get('duration'), (int, float)) and m.get('duration') > 0 else None

        status = str(m.get('status') or 'NOT_YET_RELEASED').strip()
        season = str(m.get('season') or '').strip()
        start_date = _parse_start_date(m.get('startDate'))
        season_year = m.get('seasonYear')
        if not isinstance(season_year, int) and start_date:
            season_year = start_date.year
        elif not isinstance(season_year, int):
            season_year = None

        fmt = str(m.get('format') or 'TV').strip()[:30]
        genres = [str(g) for g in (m.get('genres') or []) if g]
        studios = ((m.get('studios') or {}).get('nodes') or [])
        studio_name = str(studios[0].get('name') or '').strip()[:100] if studios else ''
        tags_data, tags_cache = _build_tags(m.get('tags'))

        existing = Anime.objects.filter(mal_id=mal_id).first()
        if not existing:
            Anime.objects.create(
                mal_id=mal_id,
                title=title[:300],
                title_english=title_en,
                title_japanese=title_jp,
                synopsis=synopsis,
                image_url=image_url,
                banner_url=banner_url,
                score=score_10,
                popularity=popularity,
                episodes=episodes,
                duration=duration,
                status=status,
                season=season,
                season_year=season_year,
                release_date=start_date,
                studio=studio_name,
                genres=genres,
                tags_data=tags_data,
                tags_cache=tags_cache,
                type=fmt,
            )
            return 1, 0

        updated_fields = []
        if image_url and (
            not existing.image_url
            or 'placeholder' in existing.image_url
            or ('anilist.co' not in existing.image_url and 'myanimelist.net' not in existing.image_url)
        ):
            existing.image_url = image_url
            updated_fields.append('image_url')
        if banner_url and not existing.banner_url:
            existing.banner_url = banner_url
            updated_fields.append('banner_url')
        if title_en and not existing.title_english:
            existing.title_english = title_en
            updated_fields.append('title_english')
        if title_jp and not existing.title_japanese:
            existing.title_japanese = title_jp
            updated_fields.append('title_japanese')
        if synopsis and not existing.synopsis:
            existing.synopsis = synopsis
            updated_fields.append('synopsis')
        if studio_name and not existing.studio:
            existing.studio = studio_name
            updated_fields.append('studio')
        if genres and not existing.genres:
            existing.genres = genres
            updated_fields.append('genres')
        if tags_data and not existing.tags_data:
            existing.tags_data = tags_data
            existing.tags_cache = tags_cache
            updated_fields.extend(['tags_data', 'tags_cache'])
        if status and existing.status != status:
            existing.status = status
            updated_fields.append('status')
        if season and existing.season != season:
            existing.season = season
            updated_fields.append('season')
        if season_year is not None and existing.season_year != season_year:
            existing.season_year = season_year
            updated_fields.append('season_year')
        if start_date and existing.release_date != start_date:
            existing.release_date = start_date
            updated_fields.append('release_date')
        if episodes is not None and existing.episodes != episodes:
            existing.episodes = episodes
            updated_fields.append('episodes')
        if popularity is not None and existing.popularity != popularity:
            existing.popularity = popularity
            updated_fields.append('popularity')
        if score_10 is not None and existing.score is None:
            existing.score = score_10
            updated_fields.append('score')

        if updated_fields:
            existing.last_synced_at = timezone.now()
            updated_fields.append('last_synced_at')
            existing.save(update_fields=updated_fields)
            return 0, 1
        return 0, 0

    def _run_pass(self, label: str, query: str, base_vars: dict, max_pages: int, delay: float, seen: set[int]) -> tuple[int, int]:
        created_total = 0
        updated_total = 0
        self.stdout.write(f"\n[{label}] Consultando AniList...")
        for page in range(1, max_pages + 1):
            vars_payload = {**base_vars, 'page': page}
            try:
                resp = _post_json(ANILIST_URL, {'query': query, 'variables': vars_payload}, reintentos=2)
            except Exception as exc:
                self.stdout.write(self.style.WARNING(f"  Página {page} falló ({exc}), deteniendo pasada."))
                break

            page_data = (resp.get('data') or {}).get('Page') or {}
            items = page_data.get('media') or []
            page_info = page_data.get('pageInfo') or {}
            if not items:
                break

            p_created = 0
            p_updated = 0
            for m in items:
                c, u = self._upsert_media(m, seen)
                p_created += c
                p_updated += u

            created_total += p_created
            updated_total += p_updated
            self.stdout.write(
                f"  Pág {page}/{page_info.get('lastPage') or '?'}: {len(items)} leídos · +{p_created} nuevos · ~{p_updated} actualizados"
            )

            if not page_info.get('hasNextPage'):
                break
            time.sleep(delay)

        return created_total, updated_total

    def _repair_future_entries(self, year_from: int, delay: float) -> int:
        """
        Repara imágenes rotas/vacías y fechas incorrectas (ej. animes ya finalizados
        etiquetados por error con season_year >= 2027) consultando AniList por lote idMal_in.
        """
        candidates = list(
            Anime.objects.filter(season_year__gte=year_from).only(
                'mal_id', 'image_url', 'banner_url', 'status', 'season', 'season_year', 'release_date', 'popularity'
            )
        )
        to_fix = [
            a for a in candidates
            if (not a.image_url or 'anilist.co' not in a.image_url) or (a.status and a.status.upper() == 'FINISHED')
        ]
        if not to_fix:
            return 0

        self.stdout.write(f"\n[Reparación 2027+] Verificando {len(to_fix)} entradas en AniList (imágenes y años)...")
        fixed = 0
        for i in range(0, len(to_fix), 50):
            batch = to_fix[i:i + 50]
            by_id = {a.mal_id: a for a in batch}
            try:
                resp = _post_json(
                    ANILIST_URL,
                    {'query': BY_MAL_IDS_QUERY, 'variables': {'ids': list(by_id.keys())}},
                    reintentos=2,
                )
            except Exception as exc:
                self.stdout.write(self.style.WARNING(f"  Lote {i // 50 + 1} falló ({exc})"))
                continue

            items = ((resp.get('data') or {}).get('Page') or {}).get('media') or []
            found_ids = set()
            for m in items:
                mal_id = m.get('idMal')
                anime = by_id.get(mal_id)
                if not anime:
                    continue
                found_ids.add(mal_id)
                cover = m.get('coverImage') or {}
                hd_img = (cover.get('extraLarge') or cover.get('large') or '').strip()
                banner = (m.get('bannerImage') or '').strip()
                sd = _parse_start_date(m.get('startDate'))
                real_year = m.get('seasonYear') or (sd.year if sd else None)
                real_season = str(m.get('season') or '').strip()
                real_status = str(m.get('status') or '').strip()
                pop = m.get('popularity')

                fields = []
                if hd_img and anime.image_url != hd_img:
                    anime.image_url = hd_img
                    fields.append('image_url')
                if banner and not anime.banner_url:
                    anime.banner_url = banner
                    fields.append('banner_url')
                if real_year is not None and anime.season_year != real_year:
                    anime.season_year = real_year
                    fields.append('season_year')
                if real_season and anime.season != real_season:
                    anime.season = real_season
                    fields.append('season')
                if real_status and anime.status != real_status:
                    anime.status = real_status
                    fields.append('status')
                if sd and anime.release_date != sd:
                    anime.release_date = sd
                    fields.append('release_date')
                if isinstance(pop, int) and anime.popularity != pop:
                    anime.popularity = pop
                    fields.append('popularity')
                if fields:
                    anime.last_synced_at = timezone.now()
                    fields.append('last_synced_at')
                    anime.save(update_fields=fields)
                    fixed += 1

            # Fallback MAL HTML para especiales/recaps FINISHED que no existen en AniList
            missing_finished = [
                a for mid, a in by_id.items()
                if mid not in found_ids and str(a.status or '').upper() == 'FINISHED'
            ]
            if missing_finished:
                from animes.enrichment import enrich_anime_from_mal_html
                for mf_anime in missing_finished:
                    try:
                        if enrich_anime_from_mal_html(mf_anime):
                            fixed += 1
                    except Exception:
                        pass
                    time.sleep(0.5)
            time.sleep(delay)
        self.stdout.write(f"  -> {fixed} entradas reparadas (imágenes HD y años corregidos).")
        return fixed

    def handle(self, *args, **options):
        max_pages = options['max_pages']
        delay = options['delay']
        year_from = options['year_from']

        seen: set[int] = set()
        start_date_gt = (year_from - 1) * 10000 + 1231  # ej: 20261231 para >= 2027-01-01
        c1, u1 = self._run_pass(
            label=f"Futuros estrenos ({year_from}+)",
            query=FUTURE_YEAR_QUERY,
            base_vars={'startDateGreater': start_date_gt},
            max_pages=max_pages,
            delay=delay,
            seen=seen,
        )
        c2, u2 = self._run_pass(
            label="Animes por estrenar (NOT_YET_RELEASED / TBA)",
            query=UPCOMING_STATUS_QUERY,
            base_vars={},
            max_pages=max_pages,
            delay=delay,
            seen=seen,
        )
        repaired = self._repair_future_entries(year_from, delay)

        # Limpiar caché de catálogo para que los nuevos animes y años aparezcan de inmediato
        try:
            cache.clear()
        except Exception:
            pass

        cnt_2027 = Anime.objects.filter(season_year=2027).count()
        cnt_2028_plus = Anime.objects.filter(season_year__gte=2028).count()
        cnt_tba = Anime.objects.filter(status='NOT_YET_RELEASED', season_year__isnull=True).count()
        cnt_total = Anime.objects.count()

        self.stdout.write(self.style.SUCCESS(
            f"\n=== Sync completado ===\n"
            f"Nuevos creados: {c1 + c2} | Actualizados: {u1 + u2}\n"
            f"Animes 2027: {cnt_2027} | Animes 2028+: {cnt_2028_plus} | Sin fecha (TBA): {cnt_tba}\n"
            f"Total catálogo Anime: {cnt_total:,}"
        ))
