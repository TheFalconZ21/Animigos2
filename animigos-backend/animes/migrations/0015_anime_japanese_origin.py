from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('animes', '0014_season_historical_note'),
    ]

    operations = [
        migrations.AddField(
            model_name='anime',
            name='country_of_origin',
            field=models.CharField(
                blank=True,
                db_index=True,
                default='',
                help_text='Código ISO de país de producción en AniList (JP, CN, KR, TW, etc.)',
                max_length=10,
            ),
        ),
        migrations.AddField(
            model_name='anime',
            name='is_japanese_origin',
            field=models.BooleanField(
                db_index=True,
                default=True,
                help_text='True si es producción japonesa (estudio japonés) y no adapta material chino/coreano',
            ),
        ),
    ]
