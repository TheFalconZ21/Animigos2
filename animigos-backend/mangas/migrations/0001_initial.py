# Generated for Animigos mangas app

from django.db import migrations, models


class Migration(migrations.Migration):

    initial = True

    dependencies = []

    operations = [
        migrations.CreateModel(
            name='Manga',
            fields=[
                ('anilist_id', models.IntegerField(help_text='ID único oficial en AniList (garantizado para Manga, Manhwa, Manhua y Light Novels)', primary_key=True, serialize=False)),
                ('mal_id', models.IntegerField(blank=True, db_index=True, help_text='ID oficial en MyAnimeList cuando está disponible', null=True)),
                ('title', models.CharField(db_index=True, max_length=350)),
                ('title_english', models.CharField(blank=True, default='', max_length=350)),
                ('title_native', models.CharField(blank=True, default='', max_length=350)),
                ('synopsis', models.TextField(blank=True, default='')),
                ('synopsis_es', models.TextField(blank=True, default='', help_text='Sinopsis traducida al español')),
                ('image_url', models.TextField(blank=True, default='')),
                ('banner_url', models.TextField(blank=True, default='')),
                ('cover_color', models.CharField(blank=True, default='', max_length=20)),
                ('score', models.DecimalField(blank=True, db_index=True, decimal_places=2, max_digits=4, null=True)),
                ('popularity', models.IntegerField(db_index=True, default=0)),
                ('favourites', models.IntegerField(default=0)),
                ('trending', models.IntegerField(db_index=True, default=0)),
                ('format', models.CharField(blank=True, db_index=True, default='MANGA', max_length=30)),
                ('country_of_origin', models.CharField(blank=True, db_index=True, default='JP', max_length=10)),
                ('status', models.CharField(blank=True, db_index=True, default='FINISHED', max_length=40)),
                ('chapters', models.IntegerField(blank=True, null=True)),
                ('volumes', models.IntegerField(blank=True, null=True)),
                ('start_year', models.IntegerField(blank=True, db_index=True, null=True)),
                ('end_year', models.IntegerField(blank=True, null=True)),
                ('start_date', models.DateField(blank=True, null=True)),
                ('end_date', models.DateField(blank=True, null=True)),
                ('genres', models.JSONField(blank=True, default=list, help_text='Lista de géneros')),
                ('tags_data', models.JSONField(blank=True, default=list, help_text='Tags temáticos ponderados con indicador de spoiler')),
                ('authors_data', models.JSONField(blank=True, default=list, help_text='Autores e ilustradores (mangakas) con id compatible con staff de AniList')),
                ('characters_data', models.JSONField(blank=True, default=list, help_text='Personajes principales y secundarios del manga')),
                ('relations_data', models.JSONField(blank=True, default=list, help_text='Adaptaciones al anime (mal_id) y obras relacionadas de la franquicia (anilist_id)')),
                ('external_links', models.JSONField(blank=True, default=list, help_text='Plataformas legales de lectura y sitios oficiales')),
                ('is_detail_synced', models.BooleanField(default=False, help_text='Indica si ya se descargaron personajes, relaciones completas y enlaces oficiales')),
                ('detail_synced_at', models.DateTimeField(blank=True, null=True)),
                ('last_synced_at', models.DateTimeField(auto_now=True)),
            ],
            options={
                'verbose_name': 'Manga',
                'verbose_name_plural': 'Mangas',
                'ordering': ['-popularity', '-score'],
            },
        ),
    ]
