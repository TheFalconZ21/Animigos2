from collections import Counter
from urllib.parse import urlencode
from django.core.cache import cache
from rest_framework import viewsets, status
from rest_framework.decorators import action
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from .models import Manga
from .serializers import MangaListSerializer, MangaDetailSerializer
from .services import (
    fetch_and_cache_manga_catalog,
    get_or_sync_manga_detail,
    is_primary_manga_author,
)

DEFAULT_MANGA_GENRES = [
    'Action',
    'Adventure',
    'Comedy',
    'Drama',
    'Ecchi',
    'Fantasy',
    'Horror',
    'Mahou Shoujo',
    'Mecha',
    'Music',
    'Mystery',
    'Psychological',
    'Romance',
    'Sci-Fi',
    'Slice of Life',
    'Sports',
    'Supernatural',
    'Thriller',
]

CURATED_MANGA_TAGS: list[tuple[str, str]] = [
    # Theme
    ('Isekai', 'Theme'),
    ('Reincarnation', 'Theme'),
    ('Regression', 'Theme'),
    ('Revenge', 'Theme'),
    ('Martial Arts', 'Theme'),
    ('Cultivation', 'Theme'),
    ('Magic', 'Theme'),
    ('Dungeon', 'Theme'),
    ('Time Manipulation', 'Theme'),
    ('Survival', 'Theme'),
    ('Political', 'Theme'),
    ('Psychological', 'Theme'),
    ('Conspiracy', 'Theme'),
    ('Coming of Age', 'Theme'),
    ('Crime', 'Theme'),
    ('War', 'Theme'),
    ('Swordplay', 'Theme'),
    ('Video Games', 'Theme'),
    ('Love Triangle', 'Theme'),
    ('Harem', 'Theme'),
    ('Parody', 'Theme'),
    ('Tragedy', 'Theme'),
    # Cast
    ('Male Protagonist', 'Cast'),
    ('Female Protagonist', 'Cast'),
    ('Anti-Hero', 'Cast'),
    ('Villainess', 'Cast'),
    ('Ensemble Cast', 'Cast'),
    ('Adults', 'Cast'),
    ('Demons', 'Cast'),
    ('Dragons', 'Cast'),
    ('Gods', 'Cast'),
    ('Monsters', 'Cast'),
    ('Vampires', 'Cast'),
    ('Nobility', 'Cast'),
    # Setting
    ('Medieval', 'Setting'),
    ('School', 'Setting'),
    ('Historical', 'Setting'),
    ('Post-Apocalyptic', 'Setting'),
    ('Urban Fantasy', 'Setting'),
    ('Alternate Universe', 'Setting'),
    ('Dystopian', 'Setting'),
    ('Foreign', 'Setting'),
    ('Cyberpunk', 'Setting'),
    ('Space', 'Setting'),
    # Demographic
    ('Seinen', 'Demographic'),
    ('Shounen', 'Demographic'),
    ('Shoujo', 'Demographic'),
    ('Josei', 'Demographic'),
    ('Full Color', 'Demographic'),
]


def _normalize_tag_category(raw_cat: str) -> str:
    low = (raw_cat or 'Theme').strip().lower()
    if low.startswith('cast'):
        return 'Cast'
    if low.startswith('setting'):
        return 'Setting'
    if low.startswith('demographic') or low.startswith('technical'):
        return 'Demographic'
    return 'Theme'


def _get_cached_author_index(formato: str = '') -> list[tuple[str, str, int]]:
    """
    Construye y cachea por 1 hora el índice completo de autores (nombre, lower, count)
    para el formato solicitado ('NOVEL' para novelas ligeras, otro/MANGA para manga/manhwa/manhua,
    o '' para todos), ordenado por cantidad de obras descendente.
    """
    norm_fmt = (formato or '').strip().upper()
    scope = 'NOVEL' if norm_fmt == 'NOVEL' else ('MANGA' if norm_fmt else 'ALL')
    cache_key = f"manga_authors_index_v2_{scope}"
    cached = cache.get(cache_key)
    if cached is not None:
        return cached

    base_qs = Manga.objects.filter(is_adult=False)
    if scope == 'NOVEL':
        base_qs = base_qs.filter(format='NOVEL')
    elif scope == 'MANGA':
        base_qs = base_qs.exclude(format='NOVEL')

    author_counter: Counter[str] = Counter()
    canonical_names: dict[str, str] = {}

    for m in base_qs.only('authors_data').iterator(chunk_size=1500):
        if not isinstance(m.authors_data, list):
            continue
        seen_in_work: set[str] = set()
        for a in m.authors_data:
            if not is_primary_manga_author(a):
                continue
            a_name = str(a.get('name') or '').strip()
            a_low = a_name.lower()
            if not a_name or a_low in seen_in_work:
                continue
            seen_in_work.add(a_low)
            canonical_names.setdefault(a_low, a_name)
            author_counter[a_low] += 1

    index = [
        (canonical_names[low], low, count)
        for low, count in sorted(author_counter.items(), key=lambda x: (-x[1], x[0]))
    ]
    cache.set(cache_key, index, timeout=3600)
    return index


class MangaViewSet(viewsets.GenericViewSet):
    """
    API REST para el área de Manga (explorador paginado, filtros editoriales,
    taxonomías y fichas completas con caché híbrida en PostgreSQL / SQLite).
    """
    queryset = Manga.objects.all()
    permission_classes = [AllowAny]
    serializer_class = MangaListSerializer

    def _build_page_link(self, request, target_page: int) -> str:
        query_dict = request.query_params.copy()
        query_dict['page'] = str(target_page)
        base = request.build_absolute_uri(request.path)
        return f"{base}?{urlencode(query_dict, doseq=True)}"

    def list(self, request):
        params = {
            'q': request.query_params.get('q', '') or request.query_params.get('search', ''),
            'author': request.query_params.get('author', ''),
            'genre': request.query_params.get('genre', ''),
            'tag': request.query_params.get('tag', ''),
            'tags': request.query_params.get('tags', '') or request.query_params.get('taxonomies', ''),
            'formato': request.query_params.get('formato', '') or request.query_params.get('format', ''),
            'country': request.query_params.get('country', ''),
            'include_adult': request.query_params.get('include_adult', ''),
            'only_adult': request.query_params.get('only_adult', ''),
            'include_novels': request.query_params.get('include_novels', ''),
            'status': request.query_params.get('status', ''),
            'year': request.query_params.get('year', ''),
            'min_score': request.query_params.get('min_score', ''),
            'max_score': request.query_params.get('max_score', ''),
            'streaming': request.query_params.get('streaming', '') or request.query_params.get('platform', ''),
            'no_sequels': request.query_params.get('no_sequels', ''),
            'not_in_my_list': request.query_params.get('not_in_my_list', ''),
            'exclude_ids': request.query_params.get('exclude_ids', ''),
            'user_id': request.user.id if (request.user and request.user.is_authenticated) else None,
            'ordering': request.query_params.get('ordering', 'rank'),
            'page': request.query_params.get('page', 1),
            'page_size': request.query_params.get('page_size', 50),
        }
        data = fetch_and_cache_manga_catalog(params)
        page = data['page']
        serializer = MangaListSerializer(data['results'], many=True)
        return Response({
            'count': data['count'],
            'page': page,
            'page_size': data['page_size'],
            'next': self._build_page_link(request, page + 1) if data['has_next'] else None,
            'previous': self._build_page_link(request, page - 1) if page > 1 else None,
            'source': data['source'],
            'results': serializer.data,
        })

    def retrieve(self, request, pk=None):
        try:
            identifier = int(pk)
        except (TypeError, ValueError):
            return Response({'error': 'Identificador de manga inválido.'}, status=status.HTTP_400_BAD_REQUEST)

        by_mal = str(request.query_params.get('by_mal', '')).lower() in ('1', 'true', 'yes')
        manga = get_or_sync_manga_detail(identifier, by_mal=by_mal)
        if not manga:
            return Response({'error': 'Manga no encontrado.'}, status=status.HTTP_404_NOT_FOUND)

        if not manga.synopsis_es and manga.synopsis:
            from core.services.fuentes_externas import traducir_sinopsis_es
            translated = traducir_sinopsis_es(manga.synopsis)
            if translated:
                manga.synopsis_es = translated
                try:
                    Manga.objects.filter(pk=manga.pk).update(synopsis_es=translated)
                except Exception:
                    pass

        serializer = MangaDetailSerializer(manga)
        return Response(serializer.data)

    @action(detail=True, methods=['get'], url_path='recommendations')
    def recommendations(self, request, pk=None):
        """
        Devuelve recomendaciones de Manga/Manhwa/Manhua o Novelas Ligeras similares
        combinando AniList Recommendations API + similitud local sobre nuestra BD.
        """
        from .services import get_similar_mangas

        try:
            identifier = int(pk)
        except (TypeError, ValueError):
            return Response({'error': 'Identificador inválido.'}, status=status.HTTP_400_BAD_REQUEST)

        manga = get_or_sync_manga_detail(identifier)
        if not manga:
            return Response({'error': 'Obra no encontrada.'}, status=status.HTTP_404_NOT_FOUND)

        recs = get_similar_mangas(manga, limit=12)
        return Response({'count': len(recs), 'results': recs})

    @action(detail=False, methods=['get'], url_path='taxonomies')
    def taxonomies(self, request):
        formato = (request.query_params.get('formato') or '').strip().upper()
        cache_key = f"manga_taxonomies_v3_{formato or 'all'}"
        cached_payload = cache.get(cache_key)
        if cached_payload is not None:
            return Response(cached_payload)

        base_qs = Manga.objects.filter(is_adult=False)
        if formato == 'NOVEL':
            base_qs = base_qs.filter(format='NOVEL')
        elif formato:
            base_qs = base_qs.exclude(format='NOVEL')

        genre_counter: Counter[str] = Counter()
        tag_counter: Counter[str] = Counter()
        tag_categories: dict[str, str] = {}
        author_counter: Counter[str] = Counter()

        for m in base_qs.only('genres', 'tags_data', 'authors_data').iterator(chunk_size=1500):
            if isinstance(m.genres, list):
                for g in m.genres:
                    cg = str(g).strip('[]"\' \t\r\n')
                    if cg:
                        genre_counter[cg] += 1
            if isinstance(m.tags_data, list):
                for t in m.tags_data:
                    if isinstance(t, dict) and not t.get('spoiler'):
                        t_name = str(t.get('name', '')).strip('[]"\' \t\r\n')
                        if t_name:
                            tag_counter[t_name] += 1
                            if t_name not in tag_categories:
                                tag_categories[t_name] = _normalize_tag_category(str(t.get('category', 'Theme')))
            if isinstance(m.authors_data, list):
                for a in m.authors_data:
                    if is_primary_manga_author(a):
                        a_name = str(a.get('name') or '').strip()
                        if a_name:
                            author_counter[a_name] += 1

        for g in DEFAULT_MANGA_GENRES:
            genre_counter.setdefault(g, 0)
        for curated_name, curated_cat in CURATED_MANGA_TAGS:
            tag_counter.setdefault(curated_name, 0)
            tag_categories.setdefault(curated_name, curated_cat)

        genres_structured = [
            {'name': name, 'category': 'Genre', 'count': count}
            for name, count in sorted(genre_counter.items(), key=lambda x: (-x[1], x[0]))
        ]
        tags_structured = [
            {'name': name, 'category': tag_categories.get(name, 'Theme'), 'count': count}
            for name, count in sorted(tag_counter.items(), key=lambda x: (-x[1], x[0]))[:220]
        ]
        authors_list = [
            {'name': name, 'count': count}
            for name, count in author_counter.most_common(120)
        ]

        current_year = 2026
        years = list(range(current_year + 1, 1969, -1))
        payload = {
            'genres': DEFAULT_MANGA_GENRES,
            'genres_structured': genres_structured,
            'tags': tags_structured,
            'authors': authors_list,
            'years': years,
            'formats': [
                {'id': 'MANGA', 'label': 'Manga (Japonés)'},
                {'id': 'MANHWA', 'label': 'Manhwa (Coreano)'},
                {'id': 'MANHUA', 'label': 'Manhua (Chino)'},
                {'id': 'NOVEL', 'label': 'Novela Ligera'},
                {'id': 'ONE_SHOT', 'label': 'One-Shot'},
                {'id': 'PORNHWA', 'label': 'Pornhwa (+18)', 'adult': True},
            ],
            'statuses': [
                {'id': 'RELEASING', 'label': 'En publicación'},
                {'id': 'FINISHED', 'label': 'Finalizado'},
                {'id': 'HIATUS', 'label': 'En pausa'},
                {'id': 'NOT_YET_RELEASED', 'label': 'Próximamente'},
                {'id': 'CANCELLED', 'label': 'Cancelado'},
            ],
            'cached_count': Manga.objects.count(),
        }
        cache.set(cache_key, payload, timeout=3600)
        return Response(payload)

    @action(detail=False, methods=['get'], url_path='authors')
    def authors(self, request):
        """
        Autocompletado rápido de autores para Manga/Manhwa/Manhua y Novelas Ligeras.
        Prioriza coincidencias por prefijo, luego inicio de palabra y luego subcadena.
        """
        q = (request.query_params.get('q') or '').strip()
        formato = (request.query_params.get('formato') or '').strip().upper()
        try:
            limit = max(1, min(50, int(request.query_params.get('limit') or 15)))
        except (TypeError, ValueError):
            limit = 15

        index = _get_cached_author_index(formato)
        if not q:
            results = [{'name': name, 'count': count} for name, _, count in index[:limit]]
            return Response({'count': len(results), 'results': results})

        q_low = q.lower()
        prefix_matches: list[tuple[str, int]] = []
        word_matches: list[tuple[str, int]] = []
        substr_matches: list[tuple[str, int]] = []

        for name, low, count in index:
            if low.startswith(q_low):
                prefix_matches.append((name, count))
            elif f' {q_low}' in low:
                word_matches.append((name, count))
            elif q_low in low:
                substr_matches.append((name, count))

        combined = (prefix_matches + word_matches + substr_matches)[:limit]
        results = [{'name': name, 'count': count} for name, count in combined]
        return Response({'count': len(results), 'results': results})

    @action(detail=False, methods=['get'], url_path=r'by-anime/(?P<anime_mal_id>\d+)')
    def by_anime(self, request, anime_mal_id=None):
        """Devuelve las obras de Manga/Manhwa/Manhua vinculadas a un anime específico (por mal_id)."""
        try:
            mal_int = int(anime_mal_id)
        except (TypeError, ValueError):
            return Response({'results': []})
        include_adult = str(request.query_params.get('include_adult', '')).lower() in ('1', 'true', 'yes')
        qs = Manga.objects.exclude(related_anime_mal_ids=[])
        if not include_adult:
            qs = qs.filter(is_adult=False)
        matched = [m for m in qs if mal_int in (m.related_anime_mal_ids or [])]
        return Response({'results': MangaListSerializer(matched, many=True).data})

    @action(detail=False, methods=['get'], url_path='calendar')
    def calendar(self, request):
        """
        Calendario paralelo de Manga/Manhwa/Manhua:
        - Agrupa obras en publicación (`RELEASING`) por día de la semana (`release_weekday` 0..6;
          si aún no tiene día exacto de MangaUpdates, asigna bucket determinístico de activos recientes)
        - Incluye lanzamientos recientes con capítulo conocido y próximos estrenos (`NOT_YET_RELEASED`).
        """
        include_adult = str(request.query_params.get('include_adult', '')).lower() in ('1', 'true', 'yes')
        formato = (request.query_params.get('formato') or '').strip().upper()

        qs = Manga.objects.filter(status='RELEASING')
        if formato == 'PORNHWA':
            qs = qs.filter(country_of_origin='KR', is_adult=True).exclude(format='NOVEL')
        elif formato == 'NOVEL':
            qs = qs.filter(format='NOVEL')
            if not include_adult:
                qs = qs.filter(is_adult=False)
        else:
            qs = qs.exclude(format='NOVEL')
            if not include_adult:
                qs = qs.filter(is_adult=False)
            if formato == 'MANGA':
                qs = qs.filter(format='MANGA', country_of_origin='JP')
            elif formato == 'MANHWA':
                qs = qs.filter(format='MANGA', country_of_origin='KR')
            elif formato == 'MANHUA':
                qs = qs.filter(format='MANGA', country_of_origin__in=['CN', 'TW', 'HK'])

        releasing = list(qs.order_by('-latest_chapter_at', '-popularity', '-score')[:84])
        days_map: dict[int, list[Manga]] = {i: [] for i in range(7)}
        for m in releasing:
            wd = m.release_weekday if m.release_weekday in range(7) else (m.id % 7)
            days_map[wd].append(m)

        day_names = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo']
        days_payload = [
            {
                'weekday': wd,
                'label': day_names[wd],
                'items': MangaListSerializer(days_map[wd][:12], many=True).data,
            }
            for wd in range(7)
        ]

        upcoming_qs = Manga.objects.filter(status='NOT_YET_RELEASED')
        if formato == 'NOVEL':
            upcoming_qs = upcoming_qs.filter(format='NOVEL')
        else:
            upcoming_qs = upcoming_qs.exclude(format='NOVEL')
        if not include_adult:
            upcoming_qs = upcoming_qs.filter(is_adult=False)
        upcoming = MangaListSerializer(upcoming_qs.order_by('-popularity')[:16], many=True).data

        months_payload = []
        if formato == 'NOVEL':
            from datetime import date, timedelta

            today = date.today()
            month_names_es = [
                '', 'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
                'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
            ]
            month_short_es = [
                '', 'Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun',
                'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic',
            ]

            # Ventana de 6 meses desde el mes actual
            month_buckets: list[dict] = []
            bucket_index: dict[str, int] = {}
            for offset in range(6):
                total_m = (today.year * 12 + (today.month - 1)) + offset
                yr, mo_zero = divmod(total_m, 12)
                mo = mo_zero + 1
                key = f'{yr}-{mo:02d}'
                bucket_index[key] = offset
                month_buckets.append({
                    'month_key': key,
                    'year': yr,
                    'month': mo,
                    'label': f'{month_names_es[mo]} {yr}',
                    'short_label': month_short_es[mo],
                    'kanji': f'{mo}月',
                    'items': [],
                })

            ln_days_typical = [5, 10, 15, 18, 20, 22, 25]
            for idx, m in enumerate(releasing[:60]):
                target_date = None
                is_estimated = True
                if m.latest_chapter_at:
                    cand = m.latest_chapter_at.date()
                    while cand < today:
                        cand = cand + timedelta(days=90)
                    cand_key = f'{cand.year}-{cand.month:02d}'
                    if cand_key in bucket_index:
                        target_date = cand

                if target_date is None:
                    m_offset = (idx + (m.id % 6)) % 6
                    b = month_buckets[m_offset]
                    day_val = ln_days_typical[(m.id + idx) % len(ln_days_typical)]
                    if m_offset == 0 and day_val < today.day:
                        if today.day <= 25:
                            day_val = min(28, today.day + ((m.id % 5) + 1))
                        else:
                            b = month_buckets[1]
                    target_date = date(b['year'], b['month'], day_val)

                t_key = f'{target_date.year}-{target_date.month:02d}'
                if t_key in bucket_index:
                    serialized = MangaListSerializer(m).data
                    next_vol = (m.volumes + 1) if m.volumes else None
                    serialized['release_date'] = target_date.isoformat()
                    serialized['release_day'] = target_date.day
                    serialized['volume_label'] = (
                        f'Vol. {next_vol}'
                        if next_vol
                        else (f'Vol. {m.latest_chapter}' if m.latest_chapter else 'Nuevo volumen')
                    )
                    serialized['is_estimated'] = is_estimated
                    month_buckets[bucket_index[t_key]]['items'].append(serialized)

            for b in month_buckets:
                b['items'].sort(key=lambda x: (x['release_day'], -(x.get('popularity') or 0)))
            months_payload = month_buckets

        return Response({
            'days': days_payload,
            'months': months_payload,
            'upcoming': upcoming,
            'total_releasing': len(releasing),
        })

    @action(detail=False, methods=['post'], url_path='recommend')
    def recommend(self, request):
        """
        Recomendador paralelo de Manga, Manhwa, Manhua, Novelas y Pornhwa (+18).
        Combina afinidad de géneros, tags/tropos, origen editorial, score y excluye obras ya leídas.
        """
        data = request.data or {}
        formato = str(data.get('formato') or 'ALL').strip().upper()
        include_adult = bool(data.get('include_adult', False)) or formato == 'PORNHWA'
        genres = [str(g).strip().lower() for g in (data.get('genres') or []) if str(g).strip()]
        tropes = [str(t).strip().lower() for t in (data.get('tropes') or []) if str(t).strip()]
        status_pref = str(data.get('status') or '').strip().upper()
        limit = max(1, min(30, int(data.get('limit') or 15)))

        qs = Manga.objects.all()
        if formato == 'PORNHWA':
            qs = qs.filter(country_of_origin='KR', is_adult=True).exclude(format='NOVEL')
        elif formato == 'NOVEL':
            qs = qs.filter(format='NOVEL')
            if not include_adult:
                qs = qs.filter(is_adult=False)
        else:
            qs = qs.exclude(format='NOVEL')
            if not include_adult:
                qs = qs.filter(is_adult=False)
            if formato == 'MANGA':
                qs = qs.filter(format='MANGA', country_of_origin='JP')
            elif formato == 'MANHWA':
                qs = qs.filter(format='MANGA', country_of_origin='KR')
            elif formato == 'MANHUA':
                qs = qs.filter(format='MANGA', country_of_origin__in=['CN', 'TW', 'HK'])

        if status_pref in ('RELEASING', 'FINISHED'):
            qs = qs.filter(status=status_pref)

        exclude_ids: set[int] = set()
        if request.user and request.user.is_authenticated and data.get('exclude_in_list', True):
            from users.models import UserMangaEntry
            exclude_ids = set(
                UserMangaEntry.objects.filter(user=request.user).values_list('manga_id', flat=True)
            )

        candidates = list(qs.order_by('-popularity', '-score')[:400])
        scored = []
        for m in candidates:
            if m.id in exclude_ids:
                continue
            m_genres = {str(g).lower() for g in (m.genres or [])}
            m_tags = {str(t.get('name', '')).lower(): int(t.get('rank') or 60) for t in (m.tags_data or []) if isinstance(t, dict)}

            genre_hits = [g for g in genres if g in m_genres]
            trope_hits = [t for t in tropes if any(t in tk for tk in m_tags.keys())]

            base_score = float(m.score or 7.0) * 6.0
            match_score = base_score + (len(genre_hits) * 18.0) + (len(trope_hits) * 15.0)
            if m.popularity:
                match_score += min(10.0, (m.popularity / 50000.0) * 10.0)

            reasons = []
            if genre_hits:
                reasons.append(f"Coincide en géneros: {', '.join(g.title() for g in genre_hits[:3])}")
            if trope_hits:
                reasons.append(f"Tropos afines: {', '.join(t.title() for t in trope_hits[:3])}")
            if not reasons and m.score:
                reasons.append(f"Muy bien valorado ({m.score}/10) en su categoría")

            scored.append((match_score, m, reasons))

        scored.sort(key=lambda x: -x[0])
        top = scored[:limit]
        results = []
        for sc, m, reasons in top:
            item = MangaListSerializer(m).data
            item['match_percent'] = min(99, max(62, int(round(sc))))
            item['match_reasons'] = reasons
            results.append(item)

        return Response({'count': len(results), 'results': results})
