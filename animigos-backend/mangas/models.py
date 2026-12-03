from django.db import models


class Manga(models.Model):
    """
    Catálogo híbrido persistente de Manga, Manhwa, Manhua, One-Shots y Novelas Ligeras.
    Se alimenta y actualiza bajo demanda o por lotes desde AniList GraphQL (con respaldo Jikan),
    sirviendo como caché persistente en PostgreSQL / SQLite y fallback local ante caídas externas.
    """
    anilist_id = models.IntegerField(
        primary_key=True,
        help_text="ID único oficial en AniList (garantizado para Manga, Manhwa, Manhua y Light Novels)",
    )
    mal_id = models.IntegerField(
        null=True,
        blank=True,
        db_index=True,
        help_text="ID oficial en MyAnimeList cuando está disponible",
    )

    title = models.CharField(max_length=350, db_index=True)
    title_english = models.CharField(max_length=350, blank=True, default='')
    title_native = models.CharField(max_length=350, blank=True, default='')

    synopsis = models.TextField(blank=True, default='')
    synopsis_es = models.TextField(blank=True, default='', help_text="Sinopsis traducida al español")

    image_url = models.TextField(blank=True, default='')
    banner_url = models.TextField(blank=True, default='')
    cover_color = models.CharField(max_length=20, blank=True, default='')

    score = models.DecimalField(max_digits=4, decimal_places=2, null=True, blank=True, db_index=True)
    popularity = models.IntegerField(default=0, db_index=True)
    favourites = models.IntegerField(default=0)
    trending = models.IntegerField(default=0, db_index=True)

    # MANGA, NOVEL, ONE_SHOT
    format = models.CharField(max_length=30, blank=True, default='MANGA', db_index=True)
    # JP (Manga), KR (Manhwa), CN / TW (Manhua)
    country_of_origin = models.CharField(max_length=10, blank=True, default='JP', db_index=True)
    # FINISHED, RELEASING, NOT_YET_RELEASED, CANCELLED, HIATUS
    status = models.CharField(max_length=40, blank=True, default='FINISHED', db_index=True)

    chapters = models.IntegerField(null=True, blank=True)
    volumes = models.IntegerField(null=True, blank=True)
    start_year = models.IntegerField(null=True, blank=True, db_index=True)
    end_year = models.IntegerField(null=True, blank=True)
    start_date = models.DateField(null=True, blank=True)
    end_date = models.DateField(null=True, blank=True)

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
    external_links = models.JSONField(
        default=list,
        blank=True,
        help_text="Plataformas legales de lectura y sitios oficiales",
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
        return f"{self.title} (AL:{self.anilist_id})"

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
