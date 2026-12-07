from django.db import models


class Manga(models.Model):
    """
    Catálogo unificado y persistente de Manga, Manhwa, Manhua, Pornhwa (+18),
    One-Shots y Novelas Ligeras en Animigos.

    Unifica 4 fuentes externas mediante llaves externas únicas y opcionales:
    - anilist_id      -> AniList GraphQL (metadatos, tags, relaciones con Anime, JP/KR/CN y +18)
    - mal_id          -> MyAnimeList / Jikan (cruce con tabla Anime y rankings MAL)
    - mangadex_id     -> MangaDex v5 (puente de IDs `al`/`mal`/`mu`, capítulos y fechas exactas)
    - mangaupdates_id -> MangaUpdates v1 (calculable por int(mu, 36); releases diarios para Calendario/Agenda)
    """
    id = models.BigAutoField(primary_key=True)

    anilist_id = models.IntegerField(
        unique=True,
        null=True,
        blank=True,
        db_index=True,
        help_text="ID único oficial en AniList",
    )
    mal_id = models.IntegerField(
        unique=True,
        null=True,
        blank=True,
        db_index=True,
        help_text="ID oficial en MyAnimeList cuando está disponible",
    )
    mangadex_id = models.UUIDField(
        unique=True,
        null=True,
        blank=True,
        db_index=True,
        help_text="UUID oficial en MangaDex",
    )
    mangaupdates_id = models.BigIntegerField(
        unique=True,
        null=True,
        blank=True,
        db_index=True,
        help_text="series_id numérico oficial en MangaUpdates (equivalente a int(links['mu'], 36))",
    )

    title = models.CharField(max_length=350, db_index=True)
    title_english = models.CharField(max_length=350, blank=True, default='')
    title_native = models.CharField(max_length=350, blank=True, default='')
    synonyms = models.JSONField(default=list, blank=True, help_text="Títulos alternativos y sinónimos")

    synopsis = models.TextField(blank=True, default='')
    synopsis_es = models.TextField(blank=True, default='', help_text="Sinopsis traducida al español")

    image_url = models.TextField(blank=True, default='')
    banner_url = models.TextField(blank=True, default='')
    cover_color = models.CharField(max_length=20, blank=True, default='')

    score = models.DecimalField(max_digits=4, decimal_places=2, null=True, blank=True, db_index=True)
    rank = models.IntegerField(
        null=True,
        blank=True,
        db_index=True,
        help_text="Ranking unificado de Animigos (Manga + Manhwa + Manhua) calculado por puntaje bayesiano ponderado",
    )
    rank_score = models.FloatField(
        null=True,
        blank=True,
        db_index=True,
        help_text="Puntaje bayesiano ponderado (0–10) usado para ordenar el ranking unificado",
    )
    popularity = models.IntegerField(default=0, db_index=True)
    favourites = models.IntegerField(default=0)
    trending = models.IntegerField(default=0, db_index=True)

    # MANGA, NOVEL, ONE_SHOT
    format = models.CharField(max_length=30, blank=True, default='MANGA', db_index=True)
    # JP (Manga), KR (Manhwa), CN / TW / HK (Manhua)
    country_of_origin = models.CharField(max_length=10, blank=True, default='JP', db_index=True)
    # FINISHED, RELEASING, NOT_YET_RELEASED, CANCELLED, HIATUS
    status = models.CharField(max_length=40, blank=True, default='FINISHED', db_index=True)

    is_adult = models.BooleanField(
        default=False,
        db_index=True,
        help_text="Marca obras +18 (incluye Pornhwa / Hentai / Erótico), ocultas por defecto salvo opt-in",
    )
    content_rating = models.CharField(
        max_length=20,
        blank=True,
        default='safe',
        db_index=True,
        help_text="safe, suggestive, erotica, pornographic",
    )

    chapters = models.IntegerField(null=True, blank=True)
    volumes = models.IntegerField(null=True, blank=True)
    start_year = models.IntegerField(null=True, blank=True, db_index=True)
    end_year = models.IntegerField(null=True, blank=True)
    start_date = models.DateField(null=True, blank=True)
    end_date = models.DateField(null=True, blank=True)

    # Seguimiento de lanzamientos recientes para Calendario y Agenda de Manga
    latest_chapter = models.CharField(max_length=32, blank=True, default='')
    latest_chapter_num = models.FloatField(null=True, blank=True, db_index=True)
    latest_chapter_at = models.DateTimeField(null=True, blank=True, db_index=True)
    release_weekday = models.SmallIntegerField(
        null=True,
        blank=True,
        db_index=True,
        help_text="Día de la semana habitual de publicación (0=Lunes .. 6=Domingo)",
    )

    genres = models.JSONField(default=list, blank=True, help_text="Lista de géneros")
    tags_data = models.JSONField(
        default=list,
        blank=True,
        help_text="Tags temáticos ponderados con indicador de spoiler",
    )
    authors_data = models.JSONField(
        default=list,
        blank=True,
        help_text="Autores e ilustradores (mangakas) con id compatible con staff de AniList",
    )
    characters_data = models.JSONField(
        default=list,
        blank=True,
        help_text="Personajes principales y secundarios del manga",
    )
    relations_data = models.JSONField(
        default=list,
        blank=True,
        help_text="Adaptaciones al anime (mal_id) y obras relacionadas de la franquicia (anilist_id)",
    )
    related_anime_mal_ids = models.JSONField(
        default=list,
        blank=True,
        help_text="Lista de mal_id de animes adaptados/relacionados para cruce rápido Anime <-> Manga",
    )
    external_links = models.JSONField(
        default=list,
        blank=True,
        help_text="Plataformas legales de lectura y sitios oficiales",
    )
    recommendations_data = models.JSONField(
        default=list,
        blank=True,
        help_text="Recomendaciones persistentes de obras similares (AniList + similitud local)",
    )

    is_detail_synced = models.BooleanField(
        default=False,
        help_text="Indica si ya se descargaron personajes, relaciones completas y enlaces oficiales",
    )
    detail_synced_at = models.DateTimeField(null=True, blank=True)
    last_synced_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "Manga"
        verbose_name_plural = "Mangas"
        ordering = ['-popularity', '-score']

    def __str__(self):
        return f"{self.title} (ID:{self.id} | AL:{self.anilist_id or '-'})"

    @property
    def media_subtype(self) -> str:
        """Clasificación editorial amigable: NOVEL, ONE_SHOT, MANHWA, MANHUA o MANGA."""
        fmt = (self.format or 'MANGA').upper()
        if fmt == 'NOVEL':
            return 'NOVEL'
        if fmt == 'ONE_SHOT':
            return 'ONE_SHOT'
        origin = (self.country_of_origin or 'JP').upper()
        if origin == 'KR':
            return 'MANHWA'
        if origin in ('CN', 'TW', 'HK'):
            return 'MANHUA'
        return 'MANGA'

    @property
    def is_pornhwa(self) -> bool:
        return bool(self.is_adult and (self.country_of_origin or '').upper() == 'KR')
