from django.db import models

class Anime(models.Model):
    mal_id = models.IntegerField(primary_key=True, help_text="ID oficial de MyAnimeList")
    title = models.CharField(max_length=300, db_index=True)
    title_english = models.CharField(max_length=300, blank=True, default='')
    title_japanese = models.CharField(max_length=300, blank=True, default='')
    synopsis = models.TextField(blank=True, default='')
    synopsis_es = models.TextField(blank=True, default='', help_text="Sinopsis traducida al español")
    
    image_url = models.TextField(blank=True, default='')
    banner_url = models.TextField(blank=True, default='')
    
    score = models.DecimalField(max_digits=4, decimal_places=2, null=True, blank=True, db_index=True)
    scored_by = models.IntegerField(default=0)
    popularity = models.IntegerField(null=True, blank=True)
    rank = models.IntegerField(null=True, blank=True)
    
    # Métrica para el recomendador: Índice de polarización / controversia
    polarization_index = models.DecimalField(max_digits=4, decimal_places=2, default=0.00, db_index=True,
                                             help_text="Desviación típica histórica de calificaciones (0=consenso, >2.5=polarización)")
    
    episodes = models.IntegerField(null=True, blank=True)
    duration = models.DecimalField(max_digits=6, decimal_places=2, null=True, blank=True)
    status = models.CharField(max_length=50, blank=True, default='FINISHED')
    
    season = models.CharField(max_length=20, blank=True, default='')
    season_year = models.IntegerField(null=True, blank=True, db_index=True)
    
    studio = models.CharField(max_length=100, blank=True, default='')
    genres = models.JSONField(default=list, help_text="Lista de géneros como JSON array")
    tags_data = models.JSONField(
        default=list,
        blank=True,
        help_text="Tags ponderados de AniList: [{'name': 'Cyberpunk', 'category': 'Theme', 'rank': 92}]"
    )
    tags_cache = models.TextField(
        blank=True,
        default='',
        db_index=True,
        help_text="Índice textual plano delimitado para filtrado rápido: |cyberpunk|time manipulation|"
    )
    type = models.CharField(max_length=30, blank=True, default='TV')
    country_of_origin = models.CharField(
        max_length=10,
        blank=True,
        default='',
        db_index=True,
        help_text="Código ISO de país de producción en AniList (JP, CN, KR, TW, etc.)"
    )
    is_japanese_origin = models.BooleanField(
        default=True,
        db_index=True,
        help_text="True si es producción japonesa (estudio japonés) y no adapta material chino/coreano"
    )
    release_date = models.DateField(null=True, blank=True, db_index=True, help_text="Fecha de estreno confirmada (AAAA-MM-DD)")
    relations_data = models.JSONField(
        default=list,
        blank=True,
        help_text="Obras relacionadas de la franquicia: [{'relation_type': 'SEQUEL', 'format': 'TV', 'mal_id': 28701, 'title': '...', 'image_url': '...'}]"
    )
    characters_data = models.JSONField(
        default=list,
        blank=True,
        help_text="Personajes del anime con descripción y seiyuu/actores de voz cacheados desde AniList"
    )
    streaming_data = models.JSONField(
        default=list,
        blank=True,
        help_text="Plataformas legales de streaming oficiales donde está disponible el anime"
    )
    staff_data = models.JSONField(
        default=list,
        blank=True,
        help_text="Autores originales (mangakas), directores, productores y staff principal del anime"
    )
    
    last_synced_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "Anime"
        verbose_name_plural = "Animes"
        ordering = ['-score', 'popularity']

    def __str__(self):
        return f"{self.title} ({self.mal_id})"


class AnimeRecommendation(models.Model):
    """
    Grafo de co-recomendaciones entre animes del dataset.
    Permite al recomendador sugerir candidatos afines a los gustos del grupo.
    """
    source = models.ForeignKey(Anime, on_delete=models.CASCADE, related_name='recommendations_from')
    target = models.ForeignKey(Anime, on_delete=models.CASCADE, related_name='recommendations_to')
    strength = models.IntegerField(default=1, help_text="Cantidad de votos de recomendación mutua de la comunidad")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = "Recomendación de Anime"
        verbose_name_plural = "Recomendaciones de Anime"
        unique_together = ('source', 'target')
        ordering = ['-strength']

    def __str__(self):
        return f"{self.source.title} -> {self.target.title} ({self.strength} votos)"


class AnimeScoreHistory(models.Model):
    """
    Registro histórico y evolutivo de calificaciones y métricas de cada anime.
    Soporta los cortes anuales del dataset (2018–2026) y las actualizaciones
    mensuales automáticas continuas.
    """
    anime = models.ForeignKey(Anime, on_delete=models.CASCADE, related_name='score_history')
    year = models.PositiveSmallIntegerField(db_index=True)
    month = models.PositiveSmallIntegerField(
        null=True, blank=True, db_index=True,
        help_text="Mes de la captura (1-12) o null para cortes consolidados anuales"
    )
    recorded_at = models.DateField(db_index=True, help_text="Fecha de referencia de la captura")
    score = models.DecimalField(max_digits=4, decimal_places=2, null=True, blank=True)
    scored_by = models.BigIntegerField(default=0)
    members = models.BigIntegerField(default=0)
    rank = models.IntegerField(null=True, blank=True)
    popularity = models.IntegerField(null=True, blank=True)
    favorites = models.IntegerField(null=True, blank=True)

    class Meta:
        verbose_name = "Histórico de Puntuación"
        verbose_name_plural = "Históricos de Puntuación"
        ordering = ['recorded_at']
        constraints = [
            models.UniqueConstraint(fields=['anime', 'recorded_at'], name='unique_anime_recorded_at')
        ]

    def __str__(self):
        period = f"{self.year}-{self.month:02d}" if self.month else str(self.year)
        return f"{self.anime_id} [{period}]: ★ {self.score or 'N/A'}"


class ExternalReferenceMedia(models.Model):
    """
    Catálogo de Películas y Series de TV (no anime) extraído de TMDB para dar
    referencias enriquecidas de gustos al recomendador y calibrador.
    """
    MEDIA_TYPE_CHOICES = [
        ('movie', 'Película'),
        ('tv', 'Serie de TV'),
    ]

    tmdb_id = models.IntegerField(db_index=True)
    media_type = models.CharField(max_length=10, choices=MEDIA_TYPE_CHOICES, default='movie', db_index=True)
    title = models.CharField(max_length=400, db_index=True)
    original_title = models.CharField(max_length=400, blank=True, default='', db_index=True)
    release_year = models.CharField(max_length=10, blank=True, default='', db_index=True)
    poster_path = models.TextField(blank=True, default='')
    backdrop_path = models.TextField(blank=True, default='')

    vote_average = models.DecimalField(max_digits=4, decimal_places=2, null=True, blank=True)
    vote_count = models.IntegerField(default=0, db_index=True)
    popularity = models.DecimalField(max_digits=10, decimal_places=3, default=0.0, db_index=True)

    overview = models.TextField(blank=True, default='')
    genres = models.JSONField(default=list, help_text="Lista de géneros TMDB como JSON array")
    keywords = models.JSONField(default=list, blank=True, help_text="Palabras clave de la obra")

    number_of_seasons = models.IntegerField(null=True, blank=True, help_text="Para series de TV")
    number_of_episodes = models.IntegerField(null=True, blank=True, help_text="Para series de TV")

    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = "Referencia Externa (TMDB)"
        verbose_name_plural = "Referencias Externas (TMDB)"
        ordering = ['-vote_count', '-popularity']
        constraints = [
            models.UniqueConstraint(fields=['tmdb_id', 'media_type'], name='unique_tmdb_media')
        ]

    def __str__(self):
        icon = '🎬' if self.media_type == 'movie' else '📺'
        return f"{icon} {self.title} ({self.release_year})"


class Character(models.Model):
    """
    Ficha persistente unificada de Personaje (clave global: AniList Character.id).
    Compartida entre Anime, Manga, Manhwa, Manhua y Novelas Ligeras para autonomía offline-safe.
    """
    anilist_id = models.IntegerField(primary_key=True)
    name = models.CharField(max_length=255, db_index=True)
    native_name = models.CharField(max_length=255, blank=True, default='')
    alternative_names = models.JSONField(default=list, blank=True)
    image_url = models.TextField(blank=True, default='')
    role = models.CharField(max_length=32, blank=True, default='SUPPORTING')
    role_display = models.CharField(max_length=64, blank=True, default='Secundario')
    favourites = models.IntegerField(default=0, db_index=True)
    age = models.CharField(max_length=64, blank=True, default='')
    gender = models.CharField(max_length=64, blank=True, default='')
    birthday = models.CharField(max_length=64, blank=True, default='')
    blood_type = models.CharField(max_length=32, blank=True, default='')
    description = models.TextField(blank=True, default='')
    description_es = models.TextField(blank=True, default='')
    animeography = models.JSONField(default=list, blank=True)
    mangaography = models.JSONField(default=list, blank=True)
    voice_actors = models.JSONField(default=list, blank=True)
    updated_at = models.DateTimeField(auto_now=True, db_index=True)

    class Meta:
        verbose_name = "Personaje Unificado"
        verbose_name_plural = "Personajes Unificados"
        ordering = ['-favourites', 'name']

    def to_payload(self) -> dict:
        return {
            'id': self.anilist_id,
            'name': self.name,
            'native_name': self.native_name,
            'alternative_names': self.alternative_names or [],
            'image_url': self.image_url,
            'role': self.role,
            'role_display': self.role_display,
            'favourites': self.favourites,
            'base_favourites': self.favourites,
            'age': self.age,
            'gender': self.gender,
            'birthday': self.birthday,
            'blood_type': self.blood_type,
            'description': self.description,
            'description_es': self.description_es,
            'animeography': self.animeography or [],
            'mangaography': self.mangaography or [],
            'voice_actors': self.voice_actors or [],
        }

    def __str__(self):
        return f"{self.name} (AL:{self.anilist_id})"


class StaffPerson(models.Model):
    """
    Ficha persistente unificada de Seiyuu / Actor de Voz / Mangaka / Autor / Staff
    (clave global: AniList Staff.id), incluyendo redes sociales y Wikipedia cacheados en BD.
    """
    anilist_id = models.IntegerField(primary_key=True)
    name = models.CharField(max_length=255, db_index=True)
    native_name = models.CharField(max_length=255, blank=True, default='')
    alternative_names = models.JSONField(default=list, blank=True)
    language = models.CharField(max_length=64, blank=True, default='')
    language_display = models.CharField(max_length=64, blank=True, default='')
    image_url = models.TextField(blank=True, default='')
    occupations = models.JSONField(default=list, blank=True)
    gender = models.CharField(max_length=64, blank=True, default='')
    age = models.CharField(max_length=64, blank=True, default='')
    birthday = models.CharField(max_length=64, blank=True, default='')
    hometown = models.CharField(max_length=255, blank=True, default='')
    blood_type = models.CharField(max_length=32, blank=True, default='')
    years_active = models.JSONField(default=list, blank=True)
    favourites = models.IntegerField(default=0, db_index=True)
    description = models.TextField(blank=True, default='')
    description_es = models.TextField(blank=True, default='')
    wikipedia = models.JSONField(null=True, blank=True)
    social_links = models.JSONField(default=list, blank=True)
    voice_works = models.JSONField(default=list, blank=True)
    production_works = models.JSONField(default=list, blank=True)
    updated_at = models.DateTimeField(auto_now=True, db_index=True)

    class Meta:
        verbose_name = "Staff / Seiyuu / Autor"
        verbose_name_plural = "Staff / Seiyuu / Autores"
        ordering = ['-favourites', 'name']

    def to_payload(self) -> dict:
        return {
            'id': self.anilist_id,
            'name': self.name,
            'native_name': self.native_name,
            'alternative_names': self.alternative_names or [],
            'language': self.language,
            'language_display': self.language_display,
            'image_url': self.image_url,
            'occupations': self.occupations or [],
            'gender': self.gender,
            'age': self.age,
            'birthday': self.birthday,
            'hometown': self.hometown,
            'blood_type': self.blood_type,
            'years_active': self.years_active or [],
            'favourites': self.favourites,
            'description': self.description,
            'description_es': self.description_es,
            'wikipedia': self.wikipedia,
            'social_links': self.social_links or [],
            'voice_works': self.voice_works or [],
            'production_works': self.production_works or [],
        }

    def __str__(self):
        return f"{self.name} (AL:{self.anilist_id})"


class ExternalSnapshot(models.Model):
    """
    Snapshot persistente en BD para feeds dinámicos (calendario semanal de anime,
    próximos lanzamientos, noticias RSS) que sobrevive reinicios y caídas de APIs externas.
    """
    key = models.CharField(max_length=120, primary_key=True)
    payload = models.JSONField(default=dict, blank=True)
    updated_at = models.DateTimeField(auto_now=True, db_index=True)

    class Meta:
        verbose_name = "Snapshot Externo"
        verbose_name_plural = "Snapshots Externos"

    def __str__(self):
        return f"{self.key} ({self.updated_at:%Y-%m-%d %H:%M})"


class AnimeTheme(models.Model):
    """
    Opening (OP) o Ending (ED) de un anime sincronizado desde AnimeThemes.moe (GraphQL).
    Almacena canción, artistas, link de video .webm (priorizando NC/sin créditos) y audio .ogg.
    """
    THEME_TYPE_CHOICES = [
        ('OP', 'Opening'),
        ('ED', 'Ending'),
    ]

    animethemes_id = models.IntegerField(unique=True, db_index=True)
    anime = models.ForeignKey(Anime, on_delete=models.CASCADE, related_name='themes')
    animethemes_slug = models.CharField(max_length=255, blank=True, default='')
    theme_type = models.CharField(max_length=4, choices=THEME_TYPE_CHOICES, default='OP', db_index=True)
    sequence = models.PositiveSmallIntegerField(default=1)
    slug = models.CharField(max_length=24, blank=True, default='OP1')
    song_title = models.CharField(max_length=400, blank=True, default='', db_index=True)
    song_title_native = models.CharField(max_length=400, blank=True, default='')
    artists = models.JSONField(default=list, blank=True)
    episodes = models.CharField(max_length=120, blank=True, default='')
    video_url = models.TextField(blank=True, default='')
    audio_url = models.TextField(blank=True, default='')
    video_basename = models.CharField(max_length=300, blank=True, default='')
    resolution = models.PositiveSmallIntegerField(null=True, blank=True)
    is_creditless = models.BooleanField(default=False)
    is_spoiler = models.BooleanField(default=False)
    is_nsfw = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "Tema Musical (OP/ED)"
        verbose_name_plural = "Temas Musicales (OP/ED)"
        ordering = ['anime_id', 'theme_type', 'sequence', 'animethemes_id']
        indexes = [
            models.Index(fields=['anime', 'theme_type', 'sequence']),
            models.Index(fields=['theme_type', 'song_title']),
        ]

    def __str__(self):
        return f"{self.anime.title} — {self.slug or self.theme_type}: {self.song_title or 'Sin título'}"


class SeasonHistoricalNote(models.Model):
    """
    Efemérides, trivia histórica y noticias relevantes de la industria del anime/manga
    asociadas a un año y opcionalmente a una temporada específica (WINTER/SPRING/SUMMER/FALL).
    Se almacena en nuestra BD para servir de forma autónoma e instantánea en Temporadas.
    """
    KIND_CHOICES = [
        ('trivia', 'Trivia'),
        ('hito', 'Hito histórico'),
        ('noticia', 'Noticia de la época'),
    ]

    year = models.IntegerField(db_index=True)
    season = models.CharField(
        max_length=16,
        blank=True,
        default='',
        db_index=True,
        help_text="WINTER, SPRING, SUMMER, FALL o vacío para hitos anuales",
    )
    kind = models.CharField(max_length=16, choices=KIND_CHOICES, default='noticia', db_index=True)
    title = models.CharField(max_length=260)
    summary = models.TextField(blank=True, default='')
    source_name = models.CharField(max_length=100, blank=True, default='')
    source_url = models.TextField(blank=True, default='')
    image_url = models.TextField(blank=True, default='')
    published_date = models.CharField(max_length=32, blank=True, default='')
    relevance_score = models.IntegerField(default=50, db_index=True)
    external_key = models.CharField(max_length=220, unique=True, db_index=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = "Efeméride / Noticia Histórica"
        verbose_name_plural = "Efemérides y Noticias Históricas"
        ordering = ['-relevance_score', '-published_date', 'id']
        indexes = [
            models.Index(fields=['year', 'season', 'kind']),
        ]

    def __str__(self):
        tag = f"{self.year} {self.season}".strip()
        return f"[{tag}] ({self.kind}) {self.title[:60]}"

