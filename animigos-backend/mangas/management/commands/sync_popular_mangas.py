import time
from django.core.management.base import BaseCommand
from mangas.services import fetch_and_cache_manga_catalog
from mangas.models import Manga


class Command(BaseCommand):
    help = "Sincroniza lotes iniciales de mangas, manhwas y novelas ligeras populares desde AniList hacia la BD local."

    def add_arguments(self, parser):
        parser.add_argument(
            '--pages',
            type=int,
            default=3,
            help='Cantidad de páginas de 50 obras por categoría a sincronizar (default: 3)',
        )

    def handle(self, *args, **options):
        pages = max(1, min(15, options['pages']))
        presets = [
            ('Mangas populares (JP)', {'formato': 'MANGA', 'ordering': '-popularity'}),
            ('Mangas mejor valorados (JP)', {'formato': 'MANGA', 'ordering': '-score'}),
            ('Manhwas populares (KR)', {'formato': 'MANHWA', 'ordering': '-popularity'}),
            ('Novelas Ligeras populares', {'formato': 'NOVEL', 'ordering': '-popularity'}),
        ]

        for label, base_params in presets:
            self.stdout.write(self.style.MIGRATE_HEADING(f"Sincronizando: {label}..."))
            for p in range(1, pages + 1):
                res = fetch_and_cache_manga_catalog({**base_params, 'page': p, 'page_size': 50})
                self.stdout.write(
                    f"  Página {p}/{pages}: {len(res['results'])} obras ({res['source']})"
                )
                time.sleep(0.6)

        total = Manga.objects.count()
        self.stdout.write(self.style.SUCCESS(f"Sincronización completada. Total en BD: {total} obras."))
