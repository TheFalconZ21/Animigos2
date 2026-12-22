from django.core.management.base import BaseCommand
from animes.season_history_service import seed_curated_history, fetch_and_cache_season_news


class Command(BaseCommand):
    help = 'Puebla efemérides, trivia histórica y opcionalmente noticias relevantes por temporada en SeasonHistoricalNote.'

    def add_arguments(self, parser):
        parser.add_argument(
            '--fetch-news',
            action='store_true',
            help='También consulta y cachea hasta 5 noticias relevantes por temporada para los años indicados.',
        )
        parser.add_argument('--from-year', type=int, default=2009)
        parser.add_argument('--to-year', type=int, default=2025)

    def handle(self, *args, **options):
        created, updated = seed_curated_history()
        self.stdout.write(
            self.style.SUCCESS(f'Trivia e hitos curados sincronizados: {created} nuevos, {updated} actualizados.')
        )

        if options['fetch_news']:
            total_news = 0
            for yr in range(options['from_year'], options['to_year'] + 1):
                for season in ('WINTER', 'SPRING', 'SUMMER', 'FALL'):
                    n = fetch_and_cache_season_news(yr, season, limit=5)
                    total_news += n
                    if n:
                        self.stdout.write(f'  [{yr} {season}] +{n} noticias relevantes cacheadas')
            self.stdout.write(self.style.SUCCESS(f'Total noticias históricas cacheadas: {total_news}'))
