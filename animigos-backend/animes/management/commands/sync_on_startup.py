import time
from datetime import datetime, timezone as dt_tz
from django.core.management import call_command
from django.core.management.base import BaseCommand
from django.utils import timezone

from animes.models import Anime, ExternalSnapshot
from core.services.fuentes_externas import (
    ANILIST_URL,
    _post_json,
    obtener_horario_semanal,
    obtener_noticias,
    obtener_proximos_lanzamientos,
)
from mangas.services import sync_mangaupdates_releases

CURRENT_SEASON_ANIME_QUERY = """
query ($season: MediaSeason, $year: Int, $page: Int) {
  Page(page: $page, perPage: 50) {
    pageInfo { hasNextPage }
    media(type: ANIME, season: $season, seasonYear: $year, sort: POPULARITY_DESC, isAdult: false) {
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
      format
      genres
      studios(isMain: true) { nodes { name } }
    }
  }
}
"""


def _current_and_next_season() -> list[tuple[str, int]]:
    now = datetime.now(dt_tz.utc)
    month = now.month
    year = now.year
    if month in (1, 2, 3):
        return [('WINTER', year), ('SPRING', year)]
    if month in (4, 5, 6):
        return [('SPRING', year), ('SUMMER', year)]
    if month in (7, 8, 9):
        return [('SUMMER', year), ('FALL', year)]
    return [('FALL', year), ('WINTER', year + 1)]


def _sync_seasonal_animes_from_anilist(max_pages_per_season: int = 2) -> tuple[int, int]:
    """
    Sincroniza los animes más populares de la temporada actual y la próxima desde AniList:
    actualiza episodios, estado, nota y popularidad, y crea estrenos nuevos si aún no existen.
    """
    created_count = 0
    updated_count = 0

    for season, year in _current_and_next_season():
        for page in range(1, max_pages_per_season + 1):
            try:
                resp = _post_json(
                    ANILIST_URL,
                    {
                        'query': CURRENT_SEASON_ANIME_QUERY,
                        'variables': {'season': season, 'year': year, 'page': page},
                    },
                    reintentos=1,
                )
            except Exception:
                break

            page_data = (resp.get('data') or {}).get('Page') or {}
            items = page_data.get('media') or []
            if not items:
                break

            for m in items:
                mal_id = m.get('idMal')
                if not isinstance(mal_id, int) or mal_id <= 0:
                    continue

                titles = m.get('title') or {}
                title = (titles.get('romaji') or titles.get('english') or '').strip()
                if not title:
                    continue

                avg_score = m.get('averageScore')
                score_10 = round(float(avg_score) / 10.0, 2) if isinstance(avg_score, (int, float)) and avg_score > 0 else None
                studios = ((m.get('studios') or {}).get('nodes') or [])
                studio_name = str(studios[0].get('name') or '') if studios else ''
                cover = m.get('coverImage') or {}
                image_url = cover.get('extraLarge') or cover.get('large') or ''

                existing = Anime.objects.filter(mal_id=mal_id).first()
                if existing:
                    changed = []
                    new_status = str(m.get('status') or existing.status or 'RELEASING')
                    if new_status and new_status != existing.status:
                        existing.status = new_status
                        changed.append('status')
                    if isinstance(m.get('episodes'), int) and m['episodes'] > 0 and existing.episodes != m['episodes']:
                        existing.episodes = m['episodes']
                        changed.append('episodes')
                    if score_10 is not None and not existing.score:
                        existing.score = score_10
                        changed.append('score')
                    if m.get('bannerImage') and not existing.banner_url:
                        existing.banner_url = m['bannerImage']
                        changed.append('banner_url')
                    if changed:
                        changed.append('last_synced_at')
                        existing.save(update_fields=changed)
                        updated_count += 1
                else:
                    Anime.objects.create(
                        mal_id=mal_id,
                        title=title[:300],
                        title_english=str(titles.get('english') or '')[:300],
                        title_japanese=str(titles.get('native') or '')[:300],
                        synopsis=str(m.get('description') or ''),
                        image_url=image_url,
                        banner_url=str(m.get('bannerImage') or ''),
                        score=score_10,
                        scored_by=int(m.get('popularity') or 0),
                        episodes=m.get('episodes') if isinstance(m.get('episodes'), int) else None,
                        duration=m.get('duration') if isinstance(m.get('duration'), (int, float)) else None,
                        status=str(m.get('status') or 'RELEASING')[:50],
                        season=str(m.get('season') or season).lower()[:20],
                        season_year=m.get('seasonYear') or year,
                        studio=studio_name[:100],
                        genres=m.get('genres') if isinstance(m.get('genres'), list) else [],
                        type=str(m.get('format') or 'TV')[:30],
                    )
                    created_count += 1

            if not (page_data.get('pageInfo') or {}).get('hasNextPage'):
                break
            time.sleep(1.2)

    return created_count, updated_count


class Command(BaseCommand):
    help = (
        "Sincronización automática ligera al encender EC2 / levantar la BD. "
        "Respeta un enfriamiento (--min-hours) para no repetir trabajo si se reinicia varias veces al día."
    )

    def add_arguments(self, parser):
        parser.add_argument(
            '--min-hours',
            type=float,
            default=12.0,
            help='Horas mínimas desde la última sincronización de arranque (default: 12).',
        )
        parser.add_argument(
            '--force',
            action='store_true',
            help='Ignora el enfriamiento y ejecuta la sincronización ahora mismo.',
        )

    def handle(self, *args, **options):
        min_hours = max(0.0, float(options['min_hours']))
        force = bool(options['force'])
        now = timezone.now()

        snap = ExternalSnapshot.objects.filter(key='last_startup_sync').first()
        if snap and not force and min_hours > 0:
            elapsed_h = (now - snap.updated_at).total_seconds() / 3600.0
            if elapsed_h < min_hours:
                self.stdout.write(
                    self.style.NOTICE(
                        f"Omitiendo sync_on_startup: ya se ejecutó hace {elapsed_h:.1f} h (umbral: {min_hours:.1f} h)."
                    )
                )
                return

        summary = {}
        self.stdout.write(self.style.MIGRATE_HEADING("=== [Startup Sync] Iniciando actualización al levantar BD ==="))

        # 1. Animes de temporada actual y próxima
        try:
            created, updated = _sync_seasonal_animes_from_anilist(max_pages_per_season=2)
            summary['animes_seasonal'] = {'created': created, 'updated': updated}
            self.stdout.write(f"  [1/4] Animes temporada actual/próxima: +{created} nuevos, {updated} actualizados")
        except Exception as exc:
            summary['animes_seasonal_error'] = str(exc)
            self.stderr.write(f"  [1/4] Error animes de temporada: {exc}")

        # 2. Snapshots dinámicos (Calendario 7d, Próximos 90d, Noticias RSS)
        try:
            sched = obtener_horario_semanal(7)
            time.sleep(1.0)
            upcoming = obtener_proximos_lanzamientos(90)
            time.sleep(1.0)
            news = obtener_noticias()
            summary['snapshots'] = {'schedule': len(sched), 'upcoming': len(upcoming), 'news': len(news)}
            self.stdout.write(
                f"  [2/4] Snapshots: {len(sched)} emisiones, {len(upcoming)} próximos estrenos, {len(news)} noticias"
            )
        except Exception as exc:
            summary['snapshots_error'] = str(exc)
            self.stderr.write(f"  [2/4] Error snapshots: {exc}")

        # 3. Lanzamientos recientes de Manga y Novelas (MangaUpdates)
        try:
            mu_stats = sync_mangaupdates_releases(days=3)
            summary['mangaupdates'] = mu_stats
            self.stdout.write(f"  [3/4] MangaUpdates (últimos 3 días): {mu_stats}")
        except Exception as exc:
            summary['mangaupdates_error'] = str(exc)
            self.stderr.write(f"  [3/4] Error MangaUpdates: {exc}")

        # 4. Pre-nutrición ligera de detalles de manga/novelas y AnimeThemes recientes
        try:
            call_command(
                'sync_autonomy_cache',
                manga_details=12,
                manga_recs=15,
                characters=8,
                animethemes_pages=2,
                delay=1.8,
            )
            summary['autonomy_cache'] = 'ok'
            self.stdout.write("  [4/4] Autonomía (mangas/novelas/temas) actualizada.")
        except Exception as exc:
            summary['autonomy_cache_error'] = str(exc)
            self.stderr.write(f"  [4/4] Error sync_autonomy_cache: {exc}")

        ExternalSnapshot.objects.update_or_create(
            key='last_startup_sync',
            defaults={'payload': {'ran_at': now.isoformat(), 'summary': summary}},
        )
        self.stdout.write(self.style.SUCCESS("=== [Startup Sync] Finalizado correctamente ==="))
