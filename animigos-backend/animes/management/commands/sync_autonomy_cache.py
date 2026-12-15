import time
from django.core.management import call_command
from django.core.management.base import BaseCommand
from animes.models import AnimeTheme, Character, ExternalSnapshot, StaffPerson
from core.services.fuentes_externas import (
    obtener_detalle_personaje_unificado,
    obtener_detalle_staff,
    obtener_horario_semanal,
    obtener_noticias,
    obtener_proximos_lanzamientos,
)
from mangas.models import Manga
from mangas.services import (
    get_or_sync_manga_detail,
    get_similar_mangas,
    recompute_manga_rankings,
    sync_mangaupdates_releases,
)


class Command(BaseCommand):
    help = (
        "Mantenimiento de autonomía total de Animigos (ideal para cron diario en EC2): "
        "actualiza snapshots persistentes (Calendario Anime, Próximos Estrenos, Noticias RSS, MangaUpdates), "
        "pre-nutre detalles y recomendaciones de Mangas/Novelas y persiste Personajes y Staff en BD."
    )

    def add_arguments(self, parser):
        parser.add_argument(
            '--manga-details',
            type=int,
            default=30,
            help='Cantidad de mangas/novelas top sin detalle enriquecido a pre-nutrir (default: 30).',
        )
        parser.add_argument(
            '--manga-recs',
            type=int,
            default=40,
            help='Cantidad de mangas/novelas top sin recomendaciones en BD a pre-nutrir (default: 40).',
        )
        parser.add_argument(
            '--characters',
            type=int,
            default=20,
            help='Cantidad de personajes top encontrados en detalles a persistir en tabla Character (default: 20).',
        )
        parser.add_argument(
            '--delay',
            type=float,
            default=2.2,
            help='Pausa entre peticiones a AniList para respetar 30 req/min sin bloqueos (default: 2.2s).',
        )
        parser.add_argument(
            '--animethemes-pages',
            type=int,
            default=4,
            help='Páginas recientes (50 animes/pág, orden UPDATED_AT_DESC) a sincronizar desde AnimeThemes.moe (default: 4 = 200 animes recientes; 0 = omitir).',
        )

    def handle(self, *args, **options):
        delay = max(1.0, options['delay'])
        n_details = max(0, options['manga_details'])
        n_recs = max(0, options['manga_recs'])
        n_chars = max(0, options['characters'])
        n_theme_pages = max(0, options['animethemes_pages'])

        self.stdout.write(self.style.MIGRATE_HEADING("1/5 Actualizando snapshots persistentes (Calendario, Estrenos, Noticias RSS)..."))
        try:
            sched = obtener_horario_semanal(7)
            self.stdout.write(f"  Calendario semanal Anime guardado: {len(sched)} emisiones")
        except Exception as exc:
            self.stderr.write(f"  Error calendario semanal: {exc}")
        time.sleep(delay)

        try:
            upcoming = obtener_proximos_lanzamientos(90)
            self.stdout.write(f"  Próximos estrenos Anime guardados: {len(upcoming)} lanzamientos")
        except Exception as exc:
            self.stderr.write(f"  Error próximos estrenos: {exc}")
        time.sleep(delay)

        try:
            news = obtener_noticias()
            self.stdout.write(f"  Noticias RSS guardadas: {len(news)} artículos")
        except Exception as exc:
            self.stderr.write(f"  Error noticias RSS: {exc}")

        self.stdout.write(self.style.MIGRATE_HEADING("2/5 Sincronizando lanzamientos diarios MangaUpdates + Ranking..."))
        try:
            mu = sync_mangaupdates_releases(pages=2)
            self.stdout.write(f"  MangaUpdates: {mu['releases_seen']} releases revisados | {mu['matched_mangas']} obras actualizadas")
        except Exception as exc:
            self.stderr.write(f"  Error MangaUpdates: {exc}")
        recompute_manga_rankings()

        if n_details > 0:
            self.stdout.write(self.style.MIGRATE_HEADING(f"3/5 Pre-nutriendo detalles de hasta {n_details} Mangas/Novelas top..."))
            pending_details = list(
                Manga.objects.filter(is_detail_synced=False, anilist_id__isnull=False)
                .order_by('-popularity', '-score')[:n_details]
            )
            ok_d = 0
            for m in pending_details:
                try:
                    get_or_sync_manga_detail(m.anilist_id)
                    ok_d += 1
                except Exception:
                    pass
                time.sleep(delay)
            self.stdout.write(f"  Detalles enriquecidos en BD: {ok_d}/{len(pending_details)}")

        if n_recs > 0:
            self.stdout.write(self.style.MIGRATE_HEADING(f"4/5 Pre-nutriendo recomendaciones de hasta {n_recs} Mangas/Novelas top..."))
            pending_recs = list(
                Manga.objects.filter(recommendations_data=[], anilist_id__isnull=False)
                .order_by('-popularity', '-score')[:n_recs]
            )
            ok_r = 0
            for m in pending_recs:
                try:
                    recs = get_similar_mangas(m, limit=12)
                    if recs:
                        ok_r += 1
                except Exception:
                    pass
                time.sleep(delay)
            self.stdout.write(f"  Recomendaciones guardadas en BD: {ok_r}/{len(pending_recs)}")

        if n_chars > 0:
            self.stdout.write(self.style.MIGRATE_HEADING(f"5/5 Persistiendo personajes unificados en tabla Character (hasta {n_chars})..."))
            existing_cids = set(Character.objects.values_list('anilist_id', flat=True))
            candidate_cids: list[int] = []
            for m in Manga.objects.filter(is_detail_synced=True).order_by('-popularity')[:100]:
                for ch in (m.characters_data or [])[:4]:
                    cid = ch.get('id')
                    if cid and int(cid) not in existing_cids and int(cid) not in candidate_cids:
                        candidate_cids.append(int(cid))
                        if len(candidate_cids) >= n_chars:
                            break
                if len(candidate_cids) >= n_chars:
                    break

            ok_c = 0
            for cid in candidate_cids:
                try:
                    if obtener_detalle_personaje_unificado(cid):
                        ok_c += 1
                except Exception:
                    pass
                time.sleep(delay)
            self.stdout.write(f"  Personajes persistidos en BD: {ok_c}/{len(candidate_cids)}")

        if n_theme_pages > 0:
            self.stdout.write(
                self.style.MIGRATE_HEADING(
                    f"6/6 Sincronizando Openings y Endings recientes desde AnimeThemes.moe ({n_theme_pages} páginas x 50 animes)..."
                )
            )
            try:
                call_command(
                    'sync_animethemes',
                    sort='UPDATED_AT_DESC',
                    max_pages=n_theme_pages,
                    page_size=50,
                    delay=0.25,
                    stdout=self.stdout,
                    stderr=self.stderr,
                )
            except Exception as exc:
                self.stderr.write(f"  Error sincronizando AnimeThemes.moe: {exc}")

        self.stdout.write(
            self.style.SUCCESS(
                f"\nAutonomía BD actualizada -> "
                f"Personajes: {Character.objects.count()} | "
                f"Staff/Autores: {StaffPerson.objects.count()} | "
                f"Snapshots: {ExternalSnapshot.objects.count()} | "
                f"Mangas con recs en BD: {Manga.objects.exclude(recommendations_data=[]).count()} | "
                f"Openings/Endings: {AnimeTheme.objects.count()}"
            )
        )
