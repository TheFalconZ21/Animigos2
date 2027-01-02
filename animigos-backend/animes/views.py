from collections import Counter, defaultdict
from rest_framework import viewsets, filters, status
from rest_framework.decorators import action
from rest_framework.permissions import IsAdminUser
from rest_framework.response import Response
from rest_framework.pagination import PageNumberPagination
from django.conf import settings
from django.db.models import Q, F, Count, Avg
from django.core.cache import cache

from .models import Anime, AnimeRecommendation, AnimeScoreHistory
from .enrichment import enrich_anime_from_jikan, is_anime_stub
from .serializers import AnimeSerializer, AnimeRecommendationSerializer, AnimeScoreHistorySerializer
from core.constants import (
    CACHE_TTL_SHORT,
    CACHE_TTL_MEDIUM,
    CACHE_TTL_LONG,
    CACHE_PREFIX_CATALOG,
    CACHE_PREFIX_TOP_ANIMES,
    CACHE_PREFIX_RECOMMENDATIONS,
    CACHE_PREFIX_STUDIOS,
    CACHE_PREFIX_SCHEDULE,
    CACHE_PREFIX_UPCOMING,
    CACHE_PREFIX_SEASONS_TIMELINE,
    CACHE_PREFIX_SEASON_METRICS,
)
from core.utils.cache import cached_api_response, build_cache_key
from core.services.fuentes_externas import (
    obtener_horario_semanal,
    obtener_proximos_lanzamientos,
    obtener_relaciones_anime,
    obtener_personajes_y_streaming_anime,
    obtener_personajes_streaming_y_staff_anime,
    obtener_detalle_staff,
    obtener_episodios_emitidos_anime,
    buscar_personajes_y_staff_global,
    traducir_sinopsis_es,
    _translate_description_es,
)


class AnimeCatalogPagination(PageNumberPagination):
    """Paginación para el catálogo: 50 animes a la vez por requerimiento de diseño."""
    page_size = 50
    page_size_query_param = 'page_size'
    max_page_size = 100


class AnimeViewSet(viewsets.ReadOnlyModelViewSet):
    """
    API endpoint para consultar el catálogo de animes.
    Soporta búsqueda por texto, filtrado multi-género y multi-taxonomía de AniList (intersección AND),
    estudio, año, temporada, formato, nota mínima, no secuelas, no en mi lista,
    recomendadas por amigos, ordenación por defecto por nota descendiente y caché intermedia.
    Pilar 4.1 y 4.3 de la Directiva de Arquitectura.
    """
    queryset = Anime.objects.all()
    serializer_class = AnimeSerializer
    pagination_class = AnimeCatalogPagination
    filter_backends = []

    def retrieve(self, request, *args, **kwargs):
        instance = self.get_object()

        # Enriquecimiento automático bajo demanda si es un registro stub (placeholder / sin metadatos)
        if is_anime_stub(instance):
            try:
                enrich_anime_from_jikan(instance, timeout=4.5)
            except Exception:
                pass

        # Traducción automática bajo demanda (Opción 1 híbrida):
        # si aún no tiene synopsis_es, se traduce una sola vez y se persiste en BD.
        if not instance.synopsis_es and instance.synopsis:
            translated = traducir_sinopsis_es(instance.synopsis)
            if translated:
                instance.synopsis_es = translated
                try:
                    Anime.objects.filter(pk=instance.mal_id).update(synopsis_es=translated)
                except Exception:
                    pass

        serializer = self.get_serializer(instance)
        data = dict(serializer.data)

        status_upper = str(instance.status or '').upper()
        needs_live_eps = (
            not instance.episodes
            or status_upper in ('RELEASING', 'CURRENTLY AIRING', 'AIRING', 'HIATUS')
        )
        if needs_live_eps:
            live = obtener_episodios_emitidos_anime(instance.mal_id) or {}
            if live.get('aired_episodes') is not None:
                data['aired_episodes'] = live['aired_episodes']
            if live.get('next_airing_episode') is not None:
                data['next_airing_episode'] = live['next_airing_episode']
            if live.get('next_airing_at') is not None:
                data['next_airing_at'] = live['next_airing_at']
            if not data.get('episodes') and live.get('episodes'):
                data['episodes'] = live['episodes']
                try:
                    update_fields = ['episodes']
                    instance.episodes = live['episodes']
                    if live.get('status') and live['status'] != instance.status:
                        instance.status = live['status']
                        data['status'] = live['status']
                        update_fields.append('status')
                    instance.save(update_fields=update_fields)
                except Exception:
                    pass
        elif instance.episodes:
            data['aired_episodes'] = instance.episodes

        return Response(data)

    def get_queryset(self):
        if getattr(self, 'action', None) in ('retrieve', 'recommendations', 'relations', 'history'):
            return Anime.objects.all()

        if Anime.objects.count() < 10000:
            try:
                from django.core.management import call_command
                call_command('load_anime_bulk')
                call_command('seed_initial_data')
            except Exception as e:
                import logging
                logging.getLogger(__name__).error(f"Error auto-seeding initial animes: {e}")
        qs = super().get_queryset()
        params = self.request.query_params

        q = params.get('q') or params.get('search')
        genre = params.get('genre') or params.get('genres')
        tags_param = params.get('tags') or params.get('taxonomies') or params.get('tag')
        studio = params.get('studio')
        year = params.get('year')
        season_param = params.get('season') or params.get('temporada')
        min_score = params.get('min_score') or params.get('minScore')
        max_score = params.get('max_score') or params.get('maxScore')
        format_param = params.get('format') or params.get('type') or params.get('formato')
        status_param = params.get('status')
        streaming_param = params.get('streaming') or params.get('platform') or params.get('platforms')
        no_sequels = params.get('no_sequels') or params.get('noSequels')
        japanese_only = params.get('japanese_only') or params.get('japaneseOnly')
        rated_only = params.get('rated_only') or params.get('ratedOnly')
        exclude_music = params.get('exclude_music') or params.get('excludeMusic')
        not_in_my_list = params.get('not_in_my_list') or params.get('notInMyList')
        recommended_by_friends = params.get('recommended_by_friends') or params.get('recommendedByFriends')
        exclude_ids_param = params.get('exclude_ids')

        # 1. Búsqueda por texto (título, título inglés, título japonés, estudio)
        if q:
            qs = qs.filter(
                Q(title__icontains=q) |
                Q(title_english__icontains=q) |
                Q(title_japanese__icontains=q) |
                Q(studio__icontains=q)
            )

        # 2. Filtro Multi-Género y Multi-Taxonomía de AniList (Intersección AND: debe cumplir TODOS los seleccionados)
        combined_terms = []
        if genre:
            for g in str(genre).split(','):
                g_clean = g.strip()
                if g_clean and g_clean.lower() not in ('todos', 'todos los géneros', 'todos los generos', 'all'):
                    if g_clean not in combined_terms:
                        combined_terms.append(g_clean)

        if tags_param:
            for t in str(tags_param).split(','):
                t_clean = t.strip()
                if t_clean and t_clean.lower() not in ('todos', 'todas', 'all'):
                    if t_clean not in combined_terms:
                        combined_terms.append(t_clean)

        for term in combined_terms:
            term_lower = term.lower()
            qs = qs.filter(
                Q(tags_cache__icontains=f"|{term_lower}|") |
                Q(genres__icontains=term)
            )

        # 3. Filtro por Estudio
        if studio and studio.lower() not in ('todos', 'todos los estudios', 'all'):
            qs = qs.filter(studio__iexact=studio)

        # 4. Filtro por Año (incluye soporte para 'tba' / 'sin_fecha')
        year_int = None
        if year and year.lower() not in ('todos', 'todos los años', 'todos los anos', 'all'):
            if year.lower() in ('tba', 'sin_fecha', 'sin fecha', 'none'):
                qs = qs.filter(season_year__isnull=True, status='NOT_YET_RELEASED')
            else:
                try:
                    year_int = int(year)
                    qs = qs.filter(season_year=year_int)
                except ValueError:
                    pass

        # 5. Filtro por Temporada
        if season_param and season_param.lower() not in ('todas', 'todas las temporadas', 'all'):
            season_map = {
                'otono': 'fall',
                'otoño': 'fall',
                'fall': 'fall',
                'primavera': 'spring',
                'spring': 'spring',
                'verano': 'summer',
                'summer': 'summer',
                'invierno': 'winter',
                'winter': 'winter',
            }
            season_norm = season_map.get(season_param.lower(), season_param.lower())
            qs = qs.filter(season__iexact=season_norm)

        # 6. Filtro por Rango de Nota (Mínima y Máxima)
        if min_score and min_score.lower() not in ('todas', 'todas las notas', 'all'):
            try:
                qs = qs.filter(score__gte=float(min_score.replace(',', '.')))
            except ValueError:
                pass
        if max_score and max_score.lower() not in ('todas', 'todas las notas', 'all'):
            try:
                qs = qs.filter(score__lte=float(max_score.replace(',', '.')))
            except ValueError:
                pass

        # 7. Filtro por Formato (TV/Serie, Película/Movie, OVA, etc.)
        if format_param and format_param.lower() not in ('todos', 'todos los formatos', 'all'):
            format_map = {
                'pelicula': 'Movie',
                'película': 'Movie',
                'movie': 'Movie',
                'serie': 'TV',
                'tv': 'TV',
                'tv_short': 'TV_SHORT',
                'ova': 'OVA',
                'ona': 'ONA',
                'special': 'Special',
                'especial': 'Special',
            }
            fmt_norm = format_map.get(format_param.lower(), format_param)
            qs = qs.filter(type__iexact=fmt_norm)

        # 8. Filtro por Estado
        if status_param and status_param.lower() not in ('todos', 'all'):
            qs = qs.filter(status__iexact=status_param)

        # 9. Filtro No Secuelas (excluye obras con PREQUEL en relations_data, marca _is_sequel_ y títulos de secuela)
        if no_sequels and str(no_sequels).lower() in ('true', '1', 'yes'):
            if Anime.objects.exclude(relations_data=[]).exclude(relations_data__isnull=True).count() < 1000:
                try:
                    from django.core.management import call_command
                    call_command('load_anime_relations')
                except Exception:
                    pass
            qs = qs.exclude(
                Q(relations_data__icontains='"relation_type": "PREQUEL"') |
                Q(relations_data__icontains='"relation_type":"PREQUEL"') |
                Q(tags_cache__icontains='|_is_sequel_|') |
                Q(title__icontains=' 2nd') |
                Q(title__icontains=' 3rd') |
                Q(title__icontains=' 4th') |
                Q(title__icontains=' 5th') |
                Q(title__icontains=' 6th') |
                Q(title__icontains='Season 2') |
                Q(title__icontains='Season 3') |
                Q(title__icontains='Season 4') |
                Q(title__icontains='Season 5') |
                Q(title__icontains='Season 6') |
                Q(title__icontains='Part 2') |
                Q(title__icontains='Part 3') |
                Q(title__icontains='Part II') |
                Q(title__icontains='Part III') |
                Q(title__icontains=' II') |
                Q(title__icontains=' III') |
                Q(title__icontains=' IV') |
                Q(title__icontains='Final Season') |
                Q(title__icontains='The Final') |
                Q(title__icontains='Kanketsu-hen') |
                Q(title__icontains='Zoku-hen') |
                Q(title__icontains='Movie 2') |
                Q(title__icontains='Movie 3') |
                Q(title__icontains='STAGE') |
                Q(title_english__icontains='Season 2') |
                Q(title_english__icontains='Season 3') |
                Q(title_english__icontains='Season 4') |
                Q(title_english__icontains='Part 2') |
                Q(title_english__icontains='Part 3') |
                Q(title_english__icontains='The Final')
            )

        # 9b. Filtro Solo Animes Japoneses (excluye producciones o adaptaciones chinas/coreanas)
        if japanese_only and str(japanese_only).lower() in ('true', '1', 'yes'):
            qs = qs.filter(is_japanese_origin=True)

        # 9c. Filtro Solo con Nota (excluye animes sin puntuación)
        if rated_only and str(rated_only).lower() in ('true', '1', 'yes'):
            qs = qs.filter(score__isnull=False, score__gt=0)

        # 9d. Excluir videos musicales en el catálogo principal (siguen accesibles en buscador superior, relaciones y ficha directa)
        if self.action == 'list' and exclude_music and str(exclude_music).lower() in ('true', '1', 'yes'):
            qs = qs.exclude(type__iexact='Music')

        # 10. Filtro No en Mi Lista
        if not_in_my_list and str(not_in_my_list).lower() in ('true', '1', 'yes'):
            if self.request.user.is_authenticated:
                qs = qs.exclude(user_list_entries__user=self.request.user)
            if exclude_ids_param:
                try:
                    ids = [int(x.strip()) for x in exclude_ids_param.split(',') if x.strip().isdigit()]
                    if ids:
                        qs = qs.exclude(mal_id__in=ids)
                except Exception:
                    pass

        # 11. Filtro por Plataformas de Streaming Oficiales (Unión OR si se eligen varias plataformas)
        if streaming_param and str(streaming_param).strip().lower() not in ('todas', 'todos', 'all'):
            if Anime.objects.exclude(streaming_data=[]).exclude(streaming_data__isnull=True).count() < 1000:
                try:
                    from django.core.management import call_command
                    call_command('load_anime_streaming')
                except Exception as e:
                    import logging
                    logging.getLogger(__name__).error(f"Error auto-loading streaming platforms: {e}")

            platform_aliases_map = {
                'crunchyroll': ['Crunchyroll'],
                'netflix': ['Netflix'],
                'disney plus': ['Disney Plus', 'Disney+', 'Star+'],
                'disney+': ['Disney Plus', 'Disney+', 'Star+'],
                'star+': ['Disney Plus', 'Disney+', 'Star+'],
                'amazon prime video': ['Amazon Prime Video', 'Prime Video'],
                'prime video': ['Amazon Prime Video', 'Prime Video'],
                'hidive': ['HIDIVE'],
                'hulu': ['Hulu'],
                'max': ['Max', 'HBO Max'],
                'hbo max': ['Max', 'HBO Max'],
                'bilibili': ['Bilibili', 'Bilibili TV'],
                'bilibili tv': ['Bilibili', 'Bilibili TV'],
                'youtube': ['YouTube'],
                'iqiyi': ['iQIYI', 'iQ'],
                'iq': ['iQIYI', 'iQ'],
                'tubi tv': ['Tubi TV'],
                'retrocrush': ['RetroCrush'],
                'tencent video': ['Tencent Video', 'WeTV'],
                'wetv': ['Tencent Video', 'WeTV'],
                'adult swim': ['Adult Swim'],
                'apple tv+': ['Apple TV+', 'Apple TV'],
                'apple tv': ['Apple TV+', 'Apple TV'],
            }

            streaming_q = Q()
            has_streaming_terms = False
            for raw_plat in str(streaming_param).split(','):
                p_clean = raw_plat.strip()
                if not p_clean:
                    continue
                aliases = platform_aliases_map.get(p_clean.lower(), [p_clean])
                for alias in aliases:
                    streaming_q |= (
                        Q(streaming_data__icontains=f'"site": "{alias}"') |
                        Q(streaming_data__icontains=f'"site":"{alias}"')
                    )
                    has_streaming_terms = True

            if has_streaming_terms:
                qs = qs.filter(streaming_q)


        # 12. Ordenación (nulls_last=True para paridad estricta entre SQLite y PostgreSQL)
        import datetime as _dt
        is_upcoming_filter = (
            (year_int is not None and year_int >= _dt.date.today().year)
            or (year and year.lower() in ('tba', 'sin_fecha', 'sin fecha', 'none'))
            or (status_param and 'NOT_YET' in status_param.upper())
        )
        ordering_param = params.get('ordering', '-score')
        if not ordering_param or ordering_param in ('-score', '-score_mal'):
            if not q and not min_score and not max_score and not is_upcoming_filter:
                qs = qs.filter(Q(scored_by__gte=100) | Q(rank__isnull=False)).order_by(
                    F('score').desc(nulls_last=True), F('rank').asc(nulls_last=True), '-scored_by'
                )
            else:
                qs = qs.order_by(
                    F('score').desc(nulls_last=True),
                    F('popularity').desc(nulls_last=True),
                    F('rank').asc(nulls_last=True),
                    '-scored_by',
                )
        elif ordering_param == 'score':
            qs = qs.order_by(F('score').asc(nulls_last=True), 'scored_by')
        elif ordering_param in ('-popularity', '-scored_by', 'popularity_desc', '-members'):
            if is_upcoming_filter:
                qs = qs.order_by(F('popularity').desc(nulls_last=True), '-scored_by', F('score').desc(nulls_last=True))
            else:
                qs = qs.order_by('-scored_by', F('popularity').desc(nulls_last=True), F('score').desc(nulls_last=True))
        elif ordering_param in ('popularity', 'scored_by', 'popularity_asc', 'members'):
            qs = qs.order_by('scored_by', F('score').asc(nulls_last=True))
        elif ordering_param in ('-season_year', '-year'):
            qs = qs.order_by(F('season_year').desc(nulls_last=True), F('score').desc(nulls_last=True))
        elif ordering_param in ('season_year', 'year', '+season_year'):
            qs = qs.order_by(F('season_year').asc(nulls_last=True), F('score').desc(nulls_last=True))
        elif ordering_param == 'title':
            qs = qs.order_by('title')
        elif ordering_param == '-title':
            qs = qs.order_by('-title')
        elif ordering_param == '-rank':
            qs = qs.order_by(F('rank').desc(nulls_last=True))
        elif ordering_param == 'rank':
            qs = qs.order_by(F('rank').asc(nulls_last=True))
        elif ordering_param == '-polarization_index':
            qs = qs.order_by(F('polarization_index').desc(nulls_last=True))
        elif ordering_param == 'polarization_index':
            qs = qs.order_by(F('polarization_index').asc(nulls_last=True))
        else:
            try:
                qs = qs.order_by(ordering_param)
            except Exception:
                qs = qs.order_by(F('score').desc(nulls_last=True), '-scored_by')

        return qs

    def list(self, request, *args, **kwargs):
        """
        Listado paginado y filtrable con caché intermedia (Pilar 4.1).
        """
        query_dict = dict(request.query_params.items())
        cache_key = build_cache_key(f"{CACHE_PREFIX_CATALOG}:list", query_dict)
        cached_data = cache.get(cache_key)

        if cached_data is not None:
            hit_res = Response(cached_data)
            hit_res['X-Cache-Status'] = 'HIT'
            hit_res['X-Cache-Key'] = cache_key
            return hit_res

        response = super().list(request, *args, **kwargs)
        if response.status_code == 200 and hasattr(response, 'data'):
            cache.set(cache_key, response.data, timeout=CACHE_TTL_SHORT)
            response['X-Cache-Status'] = 'MISS'
            if settings.DEBUG:
                response['X-Cache-Key'] = cache_key
        return response

    @action(detail=False, methods=['post'], url_path='sync_catalog', permission_classes=[IsAdminUser])
    def sync_catalog(self, request):
        """Carga masivamente los 30,000+ animes, tags, historial temporal y recomendaciones."""
        import logging
        from django.core.management import call_command
        call_command('load_anime_bulk')
        try:
            call_command('load_anime_history')
        except Exception as e:
            logging.error(f"Error cargando anime history: {e}")
        try:
            call_command('load_anime_recommendations')
        except Exception as e:
            logging.error(f"Error cargando anime recommendations: {e}")
        try:
            call_command('load_anime_relations')
        except Exception as e:
            logging.error(f"Error cargando anime relations: {e}")
        try:
            call_command('load_anime_streaming')
        except Exception as e:
            logging.error(f"Error cargando anime streaming: {e}")
        try:
            call_command('seed_initial_data')
        except Exception as e:
            logging.error(f"Error seeding initial data: {e}")
        try:
            call_command('seed_users')
        except Exception as e:
            logging.error(f"Error seeding users: {e}")
        from animes.models import AnimeScoreHistory, AnimeRecommendation
        return Response({
            'status': 'success',
            'total_animes': Anime.objects.count(),
            'total_history': AnimeScoreHistory.objects.count(),
            'total_recommendations': AnimeRecommendation.objects.count(),
            'total_with_relations': Anime.objects.exclude(relations_data=[]).exclude(relations_data__isnull=True).count(),
            'message': 'Catálogo maestro, tags, historial, recomendaciones y relaciones sincronizados completamente.',
        })

    @action(detail=False, methods=['post'], url_path='sync-catalog', permission_classes=[IsAdminUser])
    def sync_catalog_hyphen(self, request):
        return self.sync_catalog(request)

    @action(detail=False, methods=['get'], url_path='global-people-search')
    def global_people_search(self, request):
        """
        Búsqueda global de Personajes, Seiyuus, Autores y Staff ordenada por popularidad.
        """
        q = str(request.query_params.get('q') or '').strip()
        try:
            limit = max(1, min(int(request.query_params.get('limit', 4)), 10))
        except (TypeError, ValueError):
            limit = 4
        if len(q) < 2:
            return Response({'characters': [], 'staff': []})
        return Response(buscar_personajes_y_staff_global(q, limit=limit))

    @action(detail=False, methods=['get'])
    @cached_api_response(timeout=CACHE_TTL_MEDIUM, prefix=CACHE_PREFIX_TOP_ANIMES)
    def top(self, request):
        """Devuelve los mejores animes por puntuación (en caché por 30 minutos)."""
        try:
            limit = max(1, min(int(request.query_params.get('limit', 50)), 100))
        except (TypeError, ValueError):
            limit = 50
        top_animes = Anime.objects.filter(score__isnull=False, scored_by__gte=500).order_by('-score', '-scored_by')[:limit]
        serializer = self.get_serializer(top_animes, many=True)
        return Response(serializer.data)

    @action(detail=False, methods=['get'])
    @cached_api_response(timeout=CACHE_TTL_MEDIUM, prefix=CACHE_PREFIX_SCHEDULE)
    def schedule(self, request):
        """
        Episodios que se emiten en los próximos 7 días (proxy de AniList con caché de 30 min).
        """
        try:
            return Response(obtener_horario_semanal())
        except Exception:
            return Response([])

    @action(detail=False, methods=['get'])
    @cached_api_response(timeout=CACHE_TTL_LONG, prefix=CACHE_PREFIX_UPCOMING)
    def upcoming(self, request):
        """
        Series nuevas, temporadas y películas que se estrenan en los próximos 90 días.
        """
        try:
            return Response(obtener_proximos_lanzamientos())
        except Exception:
            return Response([])

    @action(detail=False, methods=['get'])
    @cached_api_response(timeout=CACHE_TTL_LONG, prefix='genres_v2')
    def genres(self, request):
        """Devuelve lista de géneros únicos presentes en el catálogo sanitizados."""
        genres_set = set()
        for anime in Anime.objects.exclude(genres=[]).only('genres'):
            if anime.genres and isinstance(anime.genres, list):
                for g in anime.genres:
                    cg = str(g).strip('[]"\' \t\r\n')
                    if cg:
                        genres_set.add(cg)
        return Response(sorted(list(genres_set)))

    @action(detail=False, methods=['get'])
    @cached_api_response(timeout=CACHE_TTL_LONG, prefix='taxonomies_v2')
    def taxonomies(self, request):
        """
        Devuelve el catálogo completo de Géneros y Media Tags de AniList (con su categoría y conteo)
        para el selector multi-filtro del Catálogo, asegurando sanitización de brackets y comillas.
        """
        genre_counter = Counter()
        tag_counter = Counter()
        tag_categories = {}

        for anime in Anime.objects.only('genres', 'tags_data').iterator(chunk_size=2500):
            if isinstance(anime.genres, list):
                for g in anime.genres:
                    cg = str(g).strip('[]"\' \t\r\n')
                    if cg:
                        genre_counter[cg] += 1
            if isinstance(anime.tags_data, list):
                for t in anime.tags_data:
                    if isinstance(t, dict) and not t.get('spoiler'):
                        t_name = str(t.get('name', '')).strip('[]"\' \t\r\n')
                        if t_name:
                            tag_counter[t_name] += 1
                            if t_name not in tag_categories:
                                raw_cat = str(t.get('category', 'Theme'))
                                if raw_cat.lower().startswith('cast'):
                                    norm_cat = 'Cast'
                                elif raw_cat.lower().startswith('setting'):
                                    norm_cat = 'Setting'
                                elif raw_cat.lower().startswith('demographic') or raw_cat.lower().startswith('technical'):
                                    norm_cat = 'Demographic'
                                else:
                                    norm_cat = 'Theme'
                                tag_categories[t_name] = norm_cat

        genres_list = [
            {'name': name, 'category': 'Genre', 'count': count}
            for name, count in sorted(genre_counter.items(), key=lambda x: (-x[1], x[0]))
            if count >= 2
        ]

        tags_list = [
            {
                'name': name,
                'category': tag_categories.get(name, 'Theme'),
                'count': count,
            }
            for name, count in tag_counter.most_common(220)
            if count >= 3
        ]

        return Response({
            'genres': genres_list,
            'tags': tags_list,
        })

    @action(detail=False, methods=['get'])
    @cached_api_response(timeout=CACHE_TTL_LONG, prefix='years')
    def years(self, request):
        """Devuelve lista de años disponibles en el catálogo."""
        years = (
            Anime.objects.exclude(season_year__isnull=True)
            .values_list('season_year', flat=True)
            .distinct()
            .order_by('-season_year')
        )
        return Response(list(years))

    @action(detail=False, methods=['get'], url_path='seasons-timeline')
    @cached_api_response(timeout=CACHE_TTL_LONG, prefix='seasons_timeline_asc_v7')
    def seasons_timeline(self, request):
        """
        Retorna la lista ordenada de años disponibles (de pasado a futuro: izquierda a derecha)
        con su conteo de animes, nota media y los top 10 animes más populares (por miembros/votos)
        para alimentar la vista previa interactiva de la línea de tiempo.
        """
        from datetime import date as _date
        from django.db.models.functions import Coalesce, Greatest
        max_year = max(2027, _date.today().year)

        years_qs = (
            Anime.objects.filter(season_year__gte=1960, season_year__lte=max_year)
            .values('season_year')
            .annotate(count=Count('mal_id'), avg_score=Avg('score'))
            .order_by('season_year')
        )

        popular_animes = (
            Anime.objects.filter(season_year__gte=1960, season_year__lte=max_year)
            .exclude(image_url='')
            .annotate(effective_members=Greatest(Coalesce('scored_by', 0), Coalesce('popularity', 0)))
            .order_by('season_year', '-effective_members')
            .values('mal_id', 'title', 'title_english', 'image_url', 'banner_url', 'scored_by', 'popularity', 'score', 'season_year')
        )
        popular_by_year = defaultdict(list)
        for a in popular_animes.iterator(chunk_size=1000):
            if len(popular_by_year[a['season_year']]) < 10:
                popular_by_year[a['season_year']].append({
                    'mal_id': a['mal_id'],
                    'title': a['title_english'] or a['title'],
                    'image_url': a['image_url'],
                    'banner_url': a.get('banner_url') or a['image_url'],
                    'scored_by': a['scored_by'],
                    'score': float(a['score']) if a['score'] is not None else 0.0
                })

        data = [
            {
                'year': item['season_year'],
                'count': item['count'],
                'avg_score': round(float(item['avg_score'] or 0), 2),
                'top_popular': popular_by_year.get(item['season_year'], [])
            }
            for item in years_qs
        ]
        return Response(data)

    @action(detail=False, methods=['get'], url_path='season-metrics')
    @cached_api_response(timeout=CACHE_TTL_LONG, prefix='season_metrics_v3')
    def season_metrics(self, request):
        """
        Retorna las métricas cuantitativas y cualitativas de un año específico y sus 4 temporadas:
        - Total de animes
        - Nota media
        - Género más popular
        - Top 3 animes por nota y votos
        - Desglose detallado por Invierno, Primavera, Verano, Otoño
        """
        year_str = request.query_params.get('year')
        season_req = request.query_params.get('season')

        if not year_str:
            latest_year = (
                Anime.objects.filter(season_year__isnull=False)
                .order_by('-season_year')
                .values_list('season_year', flat=True)
                .first()
            )
            year = latest_year or 2024
        else:
            try:
                year = int(year_str)
            except ValueError:
                return Response({'error': 'Parámetro year inválido'}, status=status.HTTP_400_BAD_REQUEST)

        from django.db.models.functions import Coalesce, Greatest

        def serialize_top(items):
            out = []
            for it in items:
                sc = float(it['score']) if it['score'] is not None else 0.0
                votes = it['scored_by'] or 0
                pop_members = it.get('popularity') or 0
                out.append({
                    'mal_id': it['mal_id'],
                    'title': it['title'],
                    'title_english': it['title_english'] or it['title'],
                    'score': sc,
                    'scored_by': votes if sc > 0 else max(votes, pop_members),
                    'image_url': it['image_url'],
                    'type': it['type'] or 'TV',
                    'season': it['season'] or '',
                    'studio': it['studio'] or ''
                })
            return out

        qs_year = Anime.objects.filter(season_year=year)
        total_year = qs_year.count()
        avg_score_year = qs_year.filter(score__gt=0).aggregate(a=Avg('score'))['a'] or 0

        # Género más popular
        genres_counter = Counter()
        for g_list in qs_year.values_list('genres', flat=True):
            if isinstance(g_list, list):
                for g in g_list:
                    if g and isinstance(g, str):
                        genres_counter[g.strip()] += 1
        top_genre_year = genres_counter.most_common(1)[0][0] if genres_counter else "Variado"

        top_3_year_raw = list(
            qs_year.filter(score__gt=0)
            .order_by('-score', '-scored_by')[:3]
            .values('mal_id', 'title', 'title_english', 'score', 'scored_by', 'popularity', 'image_url', 'type', 'season', 'studio')
        )
        if len(top_3_year_raw) < 3:
            seen_top_ids = [it['mal_id'] for it in top_3_year_raw]
            fallback_year = list(
                qs_year.exclude(mal_id__in=seen_top_ids)
                .exclude(image_url='')
                .annotate(effective_members=Greatest(Coalesce('scored_by', 0), Coalesce('popularity', 0)))
                .order_by('-effective_members')[: 3 - len(top_3_year_raw)]
                .values('mal_id', 'title', 'title_english', 'score', 'scored_by', 'popularity', 'image_url', 'type', 'season', 'studio')
            )
            top_3_year_raw.extend(fallback_year)
        top_3_year = serialize_top(top_3_year_raw)

        # 4 temporadas del año
        seasons_config = [
            ('Winter', 'Invierno', '❄️'),
            ('Spring', 'Primavera', '🌸'),
            ('Summer', 'Verano', '☀️'),
            ('Fall', 'Otoño', '🍁')
        ]
        seasons_dict = {}
        for s_key, s_es, s_ico in seasons_config:
            qs_s = qs_year.filter(season__iexact=s_key)
            s_cnt = qs_s.count()
            s_avg = qs_s.filter(score__gt=0).aggregate(a=Avg('score'))['a'] or 0
            s_genres = Counter()
            for g_list in qs_s.values_list('genres', flat=True):
                if isinstance(g_list, list):
                    for g in g_list:
                        if g and isinstance(g, str):
                            s_genres[g.strip()] += 1
            s_top_g = s_genres.most_common(1)[0][0] if s_genres else "Variado"
            s_top_3_raw = list(
                qs_s.filter(score__gt=0)
                .order_by('-score', '-scored_by')[:3]
                .values('mal_id', 'title', 'title_english', 'score', 'scored_by', 'popularity', 'image_url', 'type', 'season', 'studio')
            )
            if len(s_top_3_raw) < 3:
                seen_s_ids = [it['mal_id'] for it in s_top_3_raw]
                fallback_s = list(
                    qs_s.exclude(mal_id__in=seen_s_ids)
                    .exclude(image_url='')
                    .annotate(effective_members=Greatest(Coalesce('scored_by', 0), Coalesce('popularity', 0)))
                    .order_by('-effective_members')[: 3 - len(s_top_3_raw)]
                    .values('mal_id', 'title', 'title_english', 'score', 'scored_by', 'popularity', 'image_url', 'type', 'season', 'studio')
                )
                s_top_3_raw.extend(fallback_s)
            seasons_dict[s_key] = {
                'season': s_key,
                'name_es': s_es,
                'icon': s_ico,
                'count': s_cnt,
                'avg_score': round(float(s_avg), 2),
                'top_genre': s_top_g,
                'top_3': serialize_top(s_top_3_raw)
            }

        response_payload = {
            'year': year,
            'total_animes': total_year,
            'avg_score': round(float(avg_score_year), 2),
            'top_genre': top_genre_year,
            'top_3': top_3_year,
            'seasons': seasons_dict
        }

        if season_req:
            season_norm = season_req.capitalize()
            if season_norm in seasons_dict:
                response_payload['selected_season'] = seasons_dict[season_norm]

        return Response(response_payload)

    @action(detail=True, methods=['get'])
    @cached_api_response(timeout=CACHE_TTL_MEDIUM, prefix=CACHE_PREFIX_RECOMMENDATIONS)
    def recommendations(self, request, pk=None):
        """Devuelve las mejores recomendaciones cruzadas para este anime, con fallback inteligente si hay pocas."""
        try:
            anime = self.get_object()
            limit = int(request.query_params.get('limit', 12))
            recoms = list(
                AnimeRecommendation.objects.filter(source=anime)
                .select_related('target')
                .order_by('-strength')[:limit]
            )

            if len(recoms) < limit:
                existing_target_ids = {r.target_id for r in recoms}
                existing_target_ids.add(anime.mal_id)

                # 1. Fallback por franquicia (ej. JoJo, Bleach, Frieren, Gintama)
                title = anime.title or ''
                franchise_prefix = (
                    title.split(':')[0]
                    .split(' 2nd')[0]
                    .split(' 3rd')[0]
                    .split(' 4th')[0]
                    .split(' Season')[0]
                    .split(' Part')[0]
                    .split(' Movie')[0]
                    .strip()
                )
                if len(franchise_prefix) >= 4:
                    franchise_targets = list(
                        Anime.objects.filter(title__icontains=franchise_prefix)
                        .exclude(mal_id__in=existing_target_ids)
                        .exclude(score__isnull=True)
                        .order_by('-score')[:limit - len(recoms)]
                    )
                    for ft in franchise_targets:
                        rec_obj = AnimeRecommendation(
                            source=anime,
                            target=ft,
                            strength=25
                        )
                        recoms.append(rec_obj)
                        existing_target_ids.add(ft.mal_id)

                # 2. Fallback por afinidad temática/género y alta puntuación
                if len(recoms) < limit and anime.genres and isinstance(anime.genres, list) and len(anime.genres) > 0:
                    first_genre = str(anime.genres[0]).strip()
                    if first_genre:
                        affinity_targets = list(
                            Anime.objects.filter(genres__icontains=first_genre)
                            .exclude(mal_id__in=existing_target_ids)
                            .exclude(score__isnull=True)
                            .order_by('-score')[:limit - len(recoms)]
                        )
                        for at in affinity_targets:
                            rec_obj = AnimeRecommendation(
                                source=anime,
                                target=at,
                                strength=10
                            )
                            recoms.append(rec_obj)
                            existing_target_ids.add(at.mal_id)

            serializer = AnimeRecommendationSerializer(recoms[:limit], many=True)
            return Response(serializer.data)
        except Exception as e:
            import logging
            logging.getLogger(__name__).error(f"Error en recommendations para {pk}: {e}")
            return Response([])

    @action(detail=True, methods=['get'])
    @cached_api_response(timeout=CACHE_TTL_LONG, prefix='anime_relations')
    def relations(self, request, pk=None):
        """Devuelve las obras relacionadas de la franquicia (precuelas, secuelas, spin-offs...)."""
        anime = self.get_object()
        if anime.relations_data and len(anime.relations_data) > 0:
            return Response(anime.relations_data)

        # Si aún no tiene relaciones cacheadas en la DB, consultar a AniList
        rels = obtener_relaciones_anime(anime.mal_id)
        if rels:
            anime.relations_data = rels
            anime.save(update_fields=['relations_data'])
        return Response(rels)

    def _enrich_characters_with_user_favorites(self, chars, request_user):
        """
        Enriquece una lista de personajes con el conteo reactivo de favoritos de los usuarios
        de Animigos en PostgreSQL (UserFavoriteCharacter) y la bandera `is_favourite`.
        """
        if not chars:
            return []
        try:
            from users.models import UserFavoriteCharacter
            char_ids = [int(c.get('id')) for c in chars if c.get('id')]
            if not char_ids:
                return chars
            counts_qs = (
                UserFavoriteCharacter.objects.filter(character_id__in=char_ids)
                .values('character_id')
                .annotate(total=Count('id'))
            )
            counts_map = {row['character_id']: row['total'] for row in counts_qs}
            user_fav_ids = set()
            if request_user and request_user.is_authenticated:
                user_fav_ids = set(
                    UserFavoriteCharacter.objects.filter(
                        user=request_user,
                        character_id__in=char_ids,
                    ).values_list('character_id', flat=True)
                )

            enriched = []
            for c in chars:
                item = dict(c)
                cid = int(item.get('id') or 0)
                base_fav = int(item.get('base_favourites', item.get('favourites') or 0))
                animigos_cnt = counts_map.get(cid, 0)
                item['base_favourites'] = base_fav
                item['animigos_favourites'] = animigos_cnt
                item['favourites'] = base_fav + animigos_cnt
                item['is_favourite'] = cid in user_fav_ids
                enriched.append(item)
            return enriched
        except Exception:
            return chars

    @action(detail=True, methods=['get'], url_path='characters-streaming')
    def characters_streaming(self, request, pk=None):
        """
        Devuelve los personajes (con descripción, seiyuu/actores de voz y animeografía),
        el staff / equipo de producción y autoría (mangaka, director, productor, compositor...)
        y las plataformas legales de streaming donde está disponible el anime.
        Cachea permanentemente en PostgreSQL tras la primera consulta a AniList.
        """
        anime = self.get_object()
        has_chars = isinstance(anime.characters_data, list) and len(anime.characters_data) > 0
        has_stream = isinstance(anime.streaming_data, list) and len(anime.streaming_data) > 0
        has_staff = isinstance(anime.staff_data, list) and len(anime.staff_data) > 0

        if has_chars and has_staff:
            return Response({
                'characters': self._enrich_characters_with_user_favorites(anime.characters_data or [], request.user),
                'streaming': anime.streaming_data or [],
                'staff': anime.staff_data or [],
            })

        chars, streaming, staff_list = obtener_personajes_streaming_y_staff_anime(anime.mal_id)
        update_fields = []
        if chars and not has_chars:
            anime.characters_data = chars
            update_fields.append('characters_data')
        if streaming and not has_stream:
            anime.streaming_data = streaming
            update_fields.append('streaming_data')
        if staff_list:
            anime.staff_data = staff_list
            update_fields.append('staff_data')
        if update_fields:
            anime.save(update_fields=update_fields)

        final_chars = anime.characters_data if has_chars else chars
        return Response({
            'characters': self._enrich_characters_with_user_favorites(final_chars or [], request.user),
            'streaming': anime.streaming_data if has_stream else streaming,
            'staff': anime.staff_data if has_staff else staff_list,
        })

    @action(detail=False, methods=['get'], url_path=r'staff/(?P<staff_id>\d+)')
    def staff_detail(self, request, staff_id=None):
        """
        Devuelve la ficha dedicada de un actor de doblaje / seiyuu, autor / mangaka,
        director, productor o miembro del staff, incluyendo redes sociales, enlace a Wikipedia,
        biografía en español y todas las obras donde ha trabajado o tiene autoría.
        Los personajes doblados por el seiyuu se ordenan por popularidad (número total de favoritos).
        """
        detail = obtener_detalle_staff(int(staff_id))
        if not detail:
            return Response({'error': 'Persona o miembro del staff no encontrado.'}, status=status.HTTP_404_NOT_FOUND)

        payload = dict(detail)
        voice_works = [dict(vw) for vw in (payload.get('voice_works') or [])]
        if voice_works:
            try:
                from users.models import UserFavoriteCharacter
                c_ids = [int(vw['character_id']) for vw in voice_works if vw.get('character_id')]
                counts_map = {}
                user_fav_ids = set()
                if c_ids:
                    counts_qs = (
                        UserFavoriteCharacter.objects.filter(character_id__in=c_ids)
                        .values('character_id')
                        .annotate(total=Count('id'))
                    )
                    counts_map = {row['character_id']: row['total'] for row in counts_qs}
                    if request.user and request.user.is_authenticated:
                        user_fav_ids = set(
                            UserFavoriteCharacter.objects.filter(
                                user=request.user,
                                character_id__in=c_ids,
                            ).values_list('character_id', flat=True)
                        )
                for vw in voice_works:
                    cid = int(vw.get('character_id') or 0)
                    base_fav = int(vw.get('base_character_favourites', vw.get('character_favourites') or 0))
                    animigos_cnt = counts_map.get(cid, 0)
                    vw['base_character_favourites'] = base_fav
                    vw['animigos_character_favourites'] = animigos_cnt
                    vw['character_favourites'] = base_fav + animigos_cnt
                    vw['is_character_favourite'] = cid in user_fav_ids
                voice_works.sort(
                    key=lambda x: (-int(x.get('character_favourites') or 0), -float(x.get('score') or 0))
                )
            except Exception:
                pass
            payload['voice_works'] = voice_works

        return Response(payload)

    @action(detail=True, methods=['get'], url_path=r'character/(?P<char_id>\d+)')
    def character_detail(self, request, pk=None, char_id=None):
        """
        Devuelve el detalle dedicado de un personaje del anime con su biografía traducida
        al español (cacheada en characters_data de PostgreSQL), actores de voz/seiyuu y animeografía.
        """
        anime = self.get_object()
        chars = anime.characters_data if isinstance(anime.characters_data, list) else []
        if not chars:
            chars, streaming = obtener_personajes_y_streaming_anime(anime.mal_id)
            if chars or streaming:
                anime.characters_data = chars
                anime.streaming_data = streaming
                anime.save(update_fields=['characters_data', 'streaming_data'])

        target_id = int(char_id)
        found = None
        modified = False
        for c in chars:
            if int(c.get('id') or 0) == target_id:
                if c.get('description') and not c.get('description_es'):
                    c['description_es'] = _translate_description_es(c['description'])
                    modified = True
                found = c
                break

        if modified:
            anime.characters_data = chars
            anime.save(update_fields=['characters_data'])

        if not found:
            return Response({'error': 'Personaje no encontrado.'}, status=status.HTTP_404_NOT_FOUND)
        enriched_list = self._enrich_characters_with_user_favorites([found], request.user)
        return Response(enriched_list[0] if enriched_list else found)

    @action(detail=False, methods=['get'], url_path=r'character/(?P<char_id>\d+)')
    def unified_character_detail(self, request, char_id=None):
        """
        Endpoint unificado de personaje por ID global de AniList (`GET /api/animes/character/<char_id>/`).
        Accesible desde Anime, Manga, Manhwa, Manhua y Novelas Ligeras, devolviendo biografía en español,
        seiyuu/actores de voz, animeografía y mangaografía/novelas completas.
        """
        from core.services.fuentes_externas import obtener_detalle_personaje_unificado

        data = obtener_detalle_personaje_unificado(int(char_id))
        if not data:
            return Response({'error': 'Personaje no encontrado.'}, status=status.HTTP_404_NOT_FOUND)
        enriched_list = self._enrich_characters_with_user_favorites([dict(data)], request.user)
        return Response(enriched_list[0] if enriched_list else data)

    @action(detail=False, methods=['get'])
    @cached_api_response(timeout=CACHE_TTL_LONG, prefix=CACHE_PREFIX_STUDIOS)
    def studios(self, request):
        """Devuelve lista agregada de estudios con cantidad de animes."""
        studios_data = (
            Anime.objects.exclude(studio='')
            .values('studio')
            .annotate(count=Count('mal_id'))
            .order_by('-count')[:50]
        )
        return Response(list(studios_data))

    @action(detail=True, methods=['get'])
    @cached_api_response(timeout=CACHE_TTL_LONG, prefix='anime_history')
    def history(self, request, pk=None):
        """Devuelve la evolución temporal histórica y mensual de la nota del anime."""
        anime = self.get_object()
        history_qs = anime.score_history.all().order_by('recorded_at')
        if not history_qs.exists() and AnimeScoreHistory.objects.count() == 0:
            try:
                from django.core.management import call_command
                call_command('load_anime_history')
                history_qs = anime.score_history.all().order_by('recorded_at')
            except Exception as e:
                import logging
                logging.getLogger(__name__).error(f"Error auto-loading anime history: {e}")
        serializer = AnimeScoreHistorySerializer(history_qs, many=True)
        return Response(serializer.data)

    @action(detail=False, methods=['get'], url_path='tmdb-search')
    def tmdb_search(self, request):
        """
        Busca películas y series en el catálogo indexado de TMDB (ExternalReferenceMedia).
        Pilar 4.1 de AGENTS.md: Proxy backend seguro y de alto rendimiento.
        """
        from .tmdb_service import search_tmdb_movies
        q = request.query_params.get('q', '')
        media_type = request.query_params.get('type') or request.query_params.get('media_type', 'all')
        try:
            limit = int(request.query_params.get('limit', 15))
        except (ValueError, TypeError):
            limit = 15
        results = search_tmdb_movies(q, media_type=media_type, limit=limit)
        return Response(results)

    @action(detail=False, methods=['post'], url_path='tmdb-recommendations')
    def tmdb_recommendations(self, request):
        """
        Cruza las películas de TMDB ingresadas por el usuario con el catálogo
        de animes de Animigos para generar recomendaciones de alta afinidad.
        """
        from .tmdb_service import cross_reference_tmdb_movies_with_anime
        movies = request.data.get('movies', [])
        recoms = cross_reference_tmdb_movies_with_anime(movies)
        return Response(recoms)

    @action(detail=False, methods=['post'], url_path='calibrate-recommendations')
    def calibrate_recommendations(self, request):
        """
        Calibrador y Recomendador Híbrido del Profesor Doki Doki.
        """
        from .recommender import calibrate_and_recommend
        data = request.data or {}
        tmdb_movies = data.get('tmdb_movies', [])
        liked_anime_ids = data.get('liked_anime_ids', [])
        favorite_genres = data.get('favorite_genres', [])
        disliked_genres = data.get('disliked_genres', [])
        tropes = data.get('tropes', [])
        pacing = data.get('pacing', '')
        preferred_format = data.get('preferred_format', '') or data.get('format', '')
        preferred_genre = data.get('preferred_genre', '') or data.get('genre', '')
        preferred_year_min_raw = data.get('preferred_year_min') or data.get('year_min') or data.get('min_year')
        preferred_year_min = None
        if preferred_year_min_raw is not None and str(preferred_year_min_raw).isdigit():
            preferred_year_min = int(preferred_year_min_raw)

        preferred_year_max_raw = data.get('preferred_year_max') or data.get('year_max') or data.get('max_year')
        preferred_year_max = None
        if preferred_year_max_raw is not None and str(preferred_year_max_raw).isdigit():
            preferred_year_max = int(preferred_year_max_raw)
        exclude_ids = data.get('exclude_ids', [])
        try:
            limit = max(1, min(15, int(data.get('limit', 5))))
        except (ValueError, TypeError):
            limit = 5

        if request.user and request.user.is_authenticated and (
            favorite_genres or liked_anime_ids or tmdb_movies or tropes
        ):
            try:
                from users.models import UserPreferences, UserAnimeEntry
                pref, _ = UserPreferences.objects.get_or_create(profile=request.user.profile)
                pref.onboarding_completed = True
                pref.favorite_genres = favorite_genres
                pref.disliked_genres = disliked_genres
                pref.preferred_duration = pacing
                p_settings = pref.privacy_settings or {}
                p_settings['tmdb_movies'] = tmdb_movies
                p_settings['liked_anime_ids'] = liked_anime_ids
                p_settings['tropes'] = tropes
                pref.privacy_settings = p_settings
                pref.save()

                for mal_id in liked_anime_ids:
                    try:
                        anime_obj = Anime.objects.filter(mal_id=mal_id).first()
                        if anime_obj:
                            UserAnimeEntry.objects.get_or_create(
                                user=request.user,
                                anime=anime_obj,
                                defaults={'status': 'visto', 'score': 9, 'is_favorite': True}
                            )
                    except Exception:
                        pass
            except Exception as e:
                import logging
                logging.getLogger(__name__).warning(f"Error sincronizando preferencias de calibración: {e}")

        reference_work = data.get('reference_work')
        reference_works = data.get('reference_works')
        netflix_mode = bool(data.get('netflix_mode', False))
        try:
            popularity_level = max(0, min(100, int(data.get('popularity_level', 50))))
        except (ValueError, TypeError):
            popularity_level = 50
        raw_excl_sp = data.get('exclude_sequels_and_spinoffs', True)
        exclude_sequels_and_spinoffs = (
            raw_excl_sp.lower() not in ('false', '0', 'no')
            if isinstance(raw_excl_sp, str)
            else bool(raw_excl_sp)
        )
        raw_jp_only = data.get('japanese_only', False)
        japanese_only = (
            raw_jp_only.lower() in ('true', '1', 'yes')
            if isinstance(raw_jp_only, str)
            else bool(raw_jp_only)
        )

        recommendations = calibrate_and_recommend(
            user=request.user if request.user.is_authenticated else None,
            tmdb_movies=tmdb_movies,
            liked_anime_ids=liked_anime_ids,
            favorite_genres=favorite_genres,
            disliked_genres=disliked_genres,
            tropes=tropes,
            pacing=pacing,
            preferred_format=preferred_format,
            preferred_genre=preferred_genre,
            preferred_year_min=preferred_year_min,
            preferred_year_max=preferred_year_max,
            popularity_level=popularity_level,
            exclude_sequels_and_spinoffs=exclude_sequels_and_spinoffs,
            japanese_only=japanese_only,
            reference_work=reference_work,
            reference_works=reference_works,
            netflix_mode=netflix_mode,
            exclude_ids=exclude_ids,
            limit=limit,
        )
        return Response(recommendations)

    @action(detail=False, methods=['get', 'post'], url_path='taste-analytics')
    def taste_analytics(self, request):
        """
        Retorna el Perfil Analítico de Gustos del Usuario.
        """
        from .recommender import build_user_taste_analytics
        data = request.data if request.method == 'POST' and request.data else {}
        analytics = build_user_taste_analytics(
            user=request.user if request.user.is_authenticated else None,
            liked_anime_ids=data.get('liked_anime_ids', []),
            favorite_genres=data.get('favorite_genres', []),
            tropes=data.get('tropes', []),
            tmdb_movies=data.get('tmdb_movies', []),
        )
        return Response(analytics)

    @action(detail=False, methods=['get'], url_path='test-search')
    def test_search(self, request):
        """
        Buscador optimizado para el paso de 'Animes que ya viste' en el calibrador.
        """
        q = request.query_params.get('q', '').strip()
        if not q or len(q) < 2:
            top_animes = Anime.objects.filter(
                score__gte=8.2, scored_by__gte=50000
            ).order_by(F('score').desc(nulls_last=True))[:12]
        else:
            top_animes = Anime.objects.filter(
                Q(title__icontains=q) | Q(title_english__icontains=q)
            ).order_by(F('score').desc(nulls_last=True), '-scored_by')[:12]

        results = [
            {
                'mal_id': a.mal_id,
                'title': a.title,
                'title_english': a.title_english,
                'image_url': a.image_url,
                'score': float(a.score) if a.score else 0.0,
                'season_year': a.season_year,
                'studio': a.studio,
                'genres': a.genres[:3] if isinstance(a.genres, list) else [],
            }
            for a in top_animes
        ]
        return Response(results)

    @action(detail=False, methods=['get'], url_path='season-history')
    def season_history(self, request):
        """
        Devuelve efemérides, trivia histórica y hasta 5 noticias relevantes de la época
        para un año y/o temporada (`?year=2009&season=SUMMER`).
        Las noticias históricas se cachean permanentemente en SeasonHistoricalNote.
        """
        from .models import SeasonHistoricalNote
        from .season_history_service import (
            SEASON_DATE_RANGES,
            build_db_trivia_for_period,
            fetch_and_cache_season_news,
            fetch_and_cache_wikipedia_year_notes,
            seed_curated_history,
        )

        try:
            year = int(request.query_params.get('year') or 0)
        except (TypeError, ValueError):
            return Response({'error': 'Parámetro year inválido.'}, status=status.HTTP_400_BAD_REQUEST)
        if year < 1960 or year > 2035:
            return Response({'year': year, 'season': '', 'items': []})

        season_raw = str(request.query_params.get('season') or '').strip().upper()
        season_up = season_raw if season_raw in SEASON_DATE_RANGES else ''

        # Garantizar que los hitos/trivia curados (desde 1960) estén cargados
        if SeasonHistoricalNote.objects.exclude(kind='noticia').count() < 40:
            seed_curated_history()

        # Si piden una temporada específica (>= 2007) y aún no tiene noticias cacheadas, poblarlas 1 sola vez
        if season_up and year >= 2007:
            has_news = SeasonHistoricalNote.objects.filter(
                year=year, season=season_up, kind='noticia'
            ).exists()
            if not has_news:
                fetch_and_cache_season_news(year, season_up, limit=5)
        elif not season_up and year >= 2007:
            # En vista de Año: asegurar al menos algunas noticias reales de ese año para rotar en los globos
            if SeasonHistoricalNote.objects.filter(year=year, kind='noticia').count() < 3:
                fetch_and_cache_season_news(year, 'FALL', limit=4)
                if SeasonHistoricalNote.objects.filter(year=year, kind='noticia').count() < 3:
                    fetch_and_cache_season_news(year, 'SPRING', limit=4)
        elif year < 2007:
            # Años clásicos (1960–2006): complementar con Wikipedia una sola vez si no hay registro
            if not SeasonHistoricalNote.objects.filter(year=year, source_name='Wikipedia').exists():
                fetch_and_cache_wikipedia_year_notes(year)

        if season_up:
            qs = SeasonHistoricalNote.objects.filter(year=year, season__in=[season_up, ''])
        else:
            qs = SeasonHistoricalNote.objects.filter(year=year)

        # Priorizar trivia/hitos primero, luego noticias por relevancia
        kind_weight = {'trivia': 3, 'hito': 2, 'noticia': 1}
        rows = sorted(
            list(qs[:20]),
            key=lambda r: (
                1 if (season_up and r.season == season_up) else 0,
                kind_weight.get(r.kind, 0),
                r.relevance_score,
            ),
            reverse=True,
        )[:6]

        serialized = [
            {
                'id': r.id,
                'year': r.year,
                'season': r.season,
                'kind': r.kind,
                'title': r.title,
                'summary': r.summary,
                'source_name': r.source_name,
                'source_url': r.source_url,
                'published_date': r.published_date,
                'relevance_score': r.relevance_score,
            }
            for r in rows
        ]

        # Garantizar al menos 2-3 globos para cualquier año/temporada >= 1960 usando nuestra propia BD
        if len(serialized) < 3:
            db_facts = build_db_trivia_for_period(year, season_up)
            existing_titles = {s['title'].lower() for s in serialized}
            for fact in db_facts:
                if fact['title'].lower() not in existing_titles and len(serialized) < 6:
                    serialized.append(fact)

        return Response({
            'year': year,
            'season': season_up,
            'items': serialized,
        })
