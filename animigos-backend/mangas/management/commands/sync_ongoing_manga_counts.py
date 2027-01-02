"""
Sincroniza capítulos actuales y volúmenes publicados para mangas, manhwas, manhuas
y novelas ligeras en emisión (`RELEASING` / `HIATUS`) usando MangaUpdates API v1.
"""

import time

from django.core.management.base import BaseCommand
from django.db.models import Q

from mangas.models import Manga
from mangas.ongoing_counts import sync_ongoing_manga_progress


class Command(BaseCommand):
    help = 'Obtiene capítulos y volúmenes actuales de mangas y novelas ligeras en emisión vía MangaUpdates v1.'

    def add_arguments(self, parser):
        parser.add_argument(
            '--limit',
            type=int,
            default=500,
            help='Máximo de obras en emisión a procesar (ordenadas por popularidad, default: 500; 0 = todas).',
        )
        parser.add_argument(
            '--novels-only',
            action='store_true',
            help='Sincroniza únicamente Novelas Ligeras en emisión.',
        )
        parser.add_argument(
            '--force',
            action='store_true',
            help='Re-consulta incluso obras que ya tienen latest_chapter y volumes.',
        )
        parser.add_argument(
            '--delay',
            type=float,
            default=0.35,
            help='Pausa en segundos entre obras (default: 0.35s).',
        )

    def handle(self, *args, **options):
        qs = Manga.objects.filter(status__in=['RELEASING', 'HIATUS']).order_by('-popularity', '-score')
        if options['novels_only']:
            qs = qs.filter(format='NOVEL')

        if not options['force']:
            qs = qs.filter(
                Q(latest_chapter='') | Q(latest_chapter__isnull=True) | Q(volumes__isnull=True)
            )

        limit = int(options['limit'] or 0)
        if limit > 0:
            qs = qs[:limit]

        items = list(qs)
        total = len(items)
        self.stdout.write(f'Procesando {total} obras en emisión vía MangaUpdates v1...')

        updated = 0
        delay = max(0.0, float(options['delay'] or 0.35))

        for idx, manga in enumerate(items, start=1):
            try:
                if sync_ongoing_manga_progress(manga):
                    updated += 1
            except Exception as exc:
                self.stdout.write(self.style.WARNING(f'  Error en {manga.title}: {exc}'))

            if idx % 25 == 0 or idx == total:
                self.stdout.write(f'  Progreso: {idx}/{total} (actualizados={updated})')

            if idx < total and delay > 0:
                time.sleep(delay)

        self.stdout.write(
            self.style.SUCCESS(f'Sincronización completada: {updated}/{total} obras actualizadas.')
        )
