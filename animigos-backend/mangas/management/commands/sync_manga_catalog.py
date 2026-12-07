import time
from django.core.management.base import BaseCommand
from mangas.models import Manga
from mangas.services import (
    fetch_anilist_catalog_page_safe,
    link_mangas_with_mangadex,
    recompute_manga_rankings,
    sync_mangaupdates_releases,
)


class Command(BaseCommand):
    help = (
        "Construye y enriquece la base de datos local unificada de Manga, Manhwa, Manhua, Novelas Ligeras "
        "y Pornhwa (+18) combinando AniList GraphQL (rate-limit safe) + MangaDex + MangaUpdates."
    )

    def add_arguments(self, parser):
        parser.add_argument(
            '--pages',
            type=int,
            default=2,
            help='Páginas de 50 obras por categoría en AniList (default: 2 -> 100 obras por categoría).',
        )
        parser.add_argument(
            '--bulk',
            action='store_true',
            help='Modo masivo (~18,000 obras equilibradas entre Manga JP, Manhwa KR, Manhua CN, Novelas y +18).',
        )
        parser.add_argument(
            '--start-page',
            type=int,
            default=1,
            help='Página inicial para reanudar sincronizaciones (default: 1).',
        )
        parser.add_argument(
            '--include-adult',
            action='store_true',
            help='Incluye lote de obras +18 / Pornhwa (KR) desde AniList.',
        )
        parser.add_argument(
            '--mangadex-pages',
            type=int,
            default=5,
            help='Páginas de 100 obras a recorrer en MangaDex para cruzar mangadex_id y mangaupdates_id (default: 5).',
        )
        parser.add_argument(
            '--skip-releases',
            action='store_true',
            help='Omite la sincronización de lanzamientos diarios de MangaUpdates.',
        )
        parser.add_argument(
            '--only',
            type=str,
            default='',
            help='Lista separada por comas de categorías a sincronizar (ej: MANHWA,MANHUA,NOVEL,PORNHWA).',
        )
        parser.add_argument(
            '--delay',
            type=float,
            default=2.2,
            help='Pausa mínima entre peticiones a AniList para respetar ~27 req/min sin bloqueos (default: 2.2s).',
        )

    def handle(self, *args, **options):
        pages = max(1, options['pages'])
        bulk = options['bulk']
        start_page = max(1, options['start_page'])
        include_adult = options['include_adult'] or bulk
        md_pages = max(0, options['mangadex_pages'])
        skip_releases = options['skip_releases']
        delay = max(1.0, options['delay'])

        if bulk:
            # Distribución equilibrada (AniList cap = 100 págs/query -> hasta ~16,000 obras)
            buckets = [
                ('Manga (JP)', 'MANGA', 100),
                ('Manhwa (KR)', 'MANHWA', 80),
                ('Manhua (CN)', 'MANHUA', 50),
                ('Novelas Ligeras', 'NOVEL', 60),
                ('Pornhwa (KR +18)', 'PORNHWA', 30),
            ]
            if md_pages == 5:
                md_pages = 20
        else:
            buckets = [
                ('Manga (JP)', 'MANGA', min(100, pages)),
                ('Manhwa (KR)', 'MANHWA', min(100, pages)),
                ('Manhua (CN)', 'MANHUA', min(100, pages)),
                ('Novelas Ligeras', 'NOVEL', min(100, pages)),
            ]
            if include_adult:
                buckets.append(('Pornhwa (KR +18)', 'PORNHWA', min(100, pages)))

        only_raw = (options.get('only') or '').strip().upper()
        if only_raw:
            allowed_codes = {c.strip() for c in only_raw.split(',') if c.strip()}
            buckets = [b for b in buckets if b[1] in allowed_codes]

        self.stdout.write(
            self.style.MIGRATE_HEADING(
                f"1/3 Sincronizando catálogo desde AniList (delay={delay}s, rate-limit safe)..."
            )
        )

        requests_done = 0
        for label, fmt_code, max_pages in buckets:
            self.stdout.write(f"\n>>> Categoría: {label} (hasta {max_pages} páginas x 50 obras)")
            for p in range(start_page, max_pages + 1):
                res = fetch_anilist_catalog_page_safe(
                    formato=fmt_code,
                    page=p,
                    per_page=50,
                    ordering='-popularity',
                )
                requests_done += 1
                rem_txt = f"{res['remaining']}/{res['limit']}" if res.get('remaining') is not None else "n/a"
                if res.get('ok'):
                    if p == start_page or p % 5 == 0 or not res.get('has_next'):
                        total_now = Manga.objects.count()
                        self.stdout.write(
                            f"  [{label}] pág {p}/{max_pages} | lote={res['count']} | "
                            f"rate={rem_txt} | total BD={total_now}"
                        )
                        self.stdout.flush()
                    if not res.get('has_next') or res['count'] == 0:
                        self.stdout.write(f"  [{label}] fin natural alcanzado en página {p}.")
                        break
                else:
                    self.stderr.write(
                        f"  [{label}] pág {p} omitida tras reintentos: {res.get('error')}"
                    )

                # Recalcular ranking cada 50 páginas para que la web ya muestre datos rankeados en vivo
                if requests_done % 50 == 0:
                    rk_mid = recompute_manga_rankings()
                    self.stdout.write(
                        f"  [Checkpoint] Rankings actualizados -> Manga={rk_mid['ranked_manga']} | "
                        f"Novelas={rk_mid['ranked_novels']} | +18={rk_mid['ranked_adult']}"
                    )
                    self.stdout.flush()

                time.sleep(delay)

        if md_pages > 0:
            self.stdout.write(
                self.style.MIGRATE_HEADING(
                    f"\n2/3 Cruzando IDs con MangaDex ({md_pages} páginas x 100 obras)..."
                )
            )
            md_stats = link_mangas_with_mangadex(max_pages=md_pages, delay_seconds=0.35)
            self.stdout.write(
                f"  Escaneados: {md_stats['scanned']} | MangaDex enlazados: {md_stats['mangadex_linked']} "
                f"| MangaUpdates enlazados: {md_stats['mangaupdates_linked']} | Filas actualizadas: {md_stats['updated_rows']}"
            )

        if not skip_releases:
            self.stdout.write(
                self.style.MIGRATE_HEADING("\n3/3 Sincronizando lanzamientos diarios desde MangaUpdates...")
            )
            mu_stats = sync_mangaupdates_releases(pages=3)
            self.stdout.write(
                f"  Releases revisados: {mu_stats['releases_seen']} | Mangas actualizados: {mu_stats['matched_mangas']}"
            )

        rk_stats = recompute_manga_rankings()
        self.stdout.write(
            f"\n  Rankings finales -> Manga/Manhwa/Manhua: {rk_stats['ranked_manga']} | "
            f"Novelas: {rk_stats['ranked_novels']} | +18: {rk_stats['ranked_adult']} "
            f"| media C={rk_stats['mean_score']} | umbral m={rk_stats['m_threshold']}"
        )

        total = Manga.objects.count()
        with_mal = Manga.objects.exclude(mal_id__isnull=True).count()
        with_md = Manga.objects.exclude(mangadex_id__isnull=True).count()
        with_mu = Manga.objects.exclude(mangaupdates_id__isnull=True).count()
        adult_cnt = Manga.objects.filter(is_adult=True).count()
        novels_cnt = Manga.objects.filter(format='NOVEL', is_adult=False).count()
        self.stdout.write(
            self.style.SUCCESS(
                f"\nBD de Manga/Novelas lista -> Total: {total} | Novelas: {novels_cnt} | "
                f"con mal_id: {with_mal} | con mangadex_id: {with_md} | "
                f"con mangaupdates_id: {with_mu} | +18: {adult_cnt}"
            )
        )
