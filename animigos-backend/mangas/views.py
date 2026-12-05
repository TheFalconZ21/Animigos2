from urllib.parse import urlencode
from rest_framework import viewsets, status
from rest_framework.decorators import action
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from .models import Manga
from .serializers import MangaListSerializer, MangaDetailSerializer
from .services import (
    fetch_and_cache_manga_catalog,
    get_or_sync_manga_detail,
    search_staff_hybrid,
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
            'q': request.query_params.get('q', ''),
            'genre': request.query_params.get('genre', ''),
            'tag': request.query_params.get('tag', ''),
            'formato': request.query_params.get('formato', ''),
            'status': request.query_params.get('status', ''),
            'year': request.query_params.get('year', ''),
            'min_score': request.query_params.get('min_score', ''),
            'ordering': request.query_params.get('ordering', '-popularity'),
            'page': request.query_params.get('page', 1),
            'page_size': request.query_params.get('page_size', 24),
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

        serializer = MangaDetailSerializer(manga)
        return Response(serializer.data)

    @action(detail=False, methods=['get'], url_path='taxonomies')
    def taxonomies(self, request):
        current_year = 2026
        years = list(range(current_year + 1, 1969, -1))
        return Response({
            'genres': DEFAULT_MANGA_GENRES,
            'years': years,
            'formats': [
                {'id': 'MANGA', 'label': 'Manga (Japonés)'},
                {'id': 'MANHWA', 'label': 'Manhwa (Coreano)'},
                {'id': 'MANHUA', 'label': 'Manhua (Chino)'},
                {'id': 'NOVEL', 'label': 'Novela Ligera'},
                {'id': 'ONE_SHOT', 'label': 'One-Shot'},
            ],
            'statuses': [
                {'id': 'RELEASING', 'label': 'En publicación'},
                {'id': 'FINISHED', 'label': 'Finalizado'},
                {'id': 'HIATUS', 'label': 'En pausa'},
                {'id': 'NOT_YET_RELEASED', 'label': 'Próximamente'},
                {'id': 'CANCELLED', 'label': 'Cancelado'},
            ],
            'cached_count': Manga.objects.count(),
        })

    @action(detail=False, methods=['get'], url_path='staff')
    def staff(self, request):
        q = request.query_params.get('q', '').strip()
        try:
            limit = int(request.query_params.get('limit', 5))
        except (TypeError, ValueError):
            limit = 5
        results = search_staff_hybrid(q, limit=limit)
        return Response({'results': results})
