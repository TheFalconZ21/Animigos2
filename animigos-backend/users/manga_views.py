import math
from django.contrib.auth.models import User
from django.db.models import Sum
from django.shortcuts import get_object_or_404
from rest_framework import serializers, status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from mangas.models import Manga
from mangas.serializers import MangaListSerializer
from .models import UserMangaEntry, UserMangaFolder, Friendship


class UserMangaFolderSerializer(serializers.ModelSerializer):
    entries_count = serializers.SerializerMethodField()
    covers = serializers.SerializerMethodField()

    class Meta:
        model = UserMangaFolder
        fields = ['id', 'name', 'entries_count', 'covers', 'created_at', 'updated_at']

    def get_entries_count(self, obj):
        return obj.entries.count()

    def get_covers(self, obj):
        return [e.manga.image_url for e in obj.entries.select_related('manga').all()[:4] if e.manga.image_url]


class UserMangaEntrySerializer(serializers.ModelSerializer):
    manga = MangaListSerializer(read_only=True)
    manga_id = serializers.IntegerField(source='manga.id', read_only=True)
    anilist_id = serializers.IntegerField(source='manga.anilist_id', read_only=True)
    folder_id = serializers.UUIDField(source='folder.id', read_only=True, allow_null=True)
    folder_name = serializers.CharField(source='folder.name', read_only=True, allow_null=True)

    class Meta:
        model = UserMangaEntry
        fields = [
            'id',
            'manga_id',
            'anilist_id',
            'status',
            'score',
            'chapters_read',
            'volumes_read',
            'is_favorite',
            'folder_id',
            'folder_name',
            'tags',
            'notes',
            'manga',
            'created_at',
            'updated_at',
        ]


def _resolve_manga(manga_id=None, anilist_id=None) -> Manga | None:
    if manga_id:
        m = Manga.objects.filter(id=manga_id).first() or Manga.objects.filter(anilist_id=manga_id).first()
        if m:
            return m
    if anilist_id:
        return Manga.objects.filter(anilist_id=anilist_id).first()
    return None


def _filter_entries_by_media_type(qs, media_type: str):
    mt = (media_type or '').strip().lower()
    if mt == 'novel':
        return qs.filter(manga__format='NOVEL')
    if mt == 'manga':
        return qs.exclude(manga__format='NOVEL')
    return qs


@api_view(['GET', 'POST'])
@permission_classes([IsAuthenticated])
def user_my_manga_list_view(request):
    """
    GET: Devuelve la biblioteca personal de Manga/Manhwa/Manhua o Novelas Ligeras (`?media_type=manga|novel`).
    POST: Agrega o actualiza una obra en la lista personal de lectura.
    """
    user = request.user
    if request.method == 'GET':
        media_type = (request.query_params.get('media_type') or '').strip().lower()
        entries_qs = _filter_entries_by_media_type(
            UserMangaEntry.objects.filter(user=user).select_related('manga', 'folder'),
            media_type,
        ).order_by('-updated_at')
        folders_qs = UserMangaFolder.objects.filter(user=user).prefetch_related('entries__manga')
        total_chapters = sum(e.chapters_read or 0 for e in entries_qs)
        total_volumes = sum(e.volumes_read or 0 for e in entries_qs)
        mins_per_unit = 12 if media_type == 'novel' else 6
        return Response({
            'entries': UserMangaEntrySerializer(entries_qs, many=True).data,
            'folders': UserMangaFolderSerializer(folders_qs, many=True).data,
            'stats': {
                'total_entries': entries_qs.count(),
                'total_chapters': total_chapters,
                'total_volumes': total_volumes,
                'estimated_hours': round((total_chapters * mins_per_unit) / 60.0, 1),
            },
        })

    data = request.data or {}
    manga = _resolve_manga(data.get('manga_id'), data.get('anilist_id'))
    if not manga:
        return Response({'error': 'Manga no encontrado en el catálogo.'}, status=status.HTTP_404_NOT_FOUND)

    valid_statuses = {c[0] for c in UserMangaEntry.STATUS_CHOICES}
    st = str(data.get('status') or 'pendiente').strip().lower()
    if st not in valid_statuses:
        st = 'pendiente'

    score_raw = data.get('score')
    score_val = None
    if score_raw not in (None, ''):
        try:
            score_val = max(1, min(10, int(score_raw)))
        except (TypeError, ValueError):
            score_val = None

    chapters_read = max(0, int(data.get('chapters_read') or 0))
    volumes_read = max(0, int(data.get('volumes_read') or 0))
    if st == 'leido' and chapters_read == 0 and manga.chapters:
        chapters_read = manga.chapters

    folder = None
    if data.get('folder_id'):
        folder = UserMangaFolder.objects.filter(id=data['folder_id'], user=user).first()

    entry, created = UserMangaEntry.objects.update_or_create(
        user=user,
        manga=manga,
        defaults={
            'status': st,
            'score': score_val,
            'chapters_read': chapters_read,
            'volumes_read': volumes_read,
            'is_favorite': bool(data.get('is_favorite', False)),
            'folder': folder,
            'tags': data.get('tags') if isinstance(data.get('tags'), list) else [],
            'notes': str(data.get('notes') or '')[:2000],
        },
    )
    return Response(
        UserMangaEntrySerializer(entry).data,
        status=status.HTTP_201_CREATED if created else status.HTTP_200_OK,
    )


@api_view(['PATCH', 'DELETE'])
@permission_classes([IsAuthenticated])
def user_my_manga_entry_detail_view(request, entry_id):
    entry = get_object_or_404(UserMangaEntry, id=entry_id, user=request.user)
    if request.method == 'DELETE':
        entry.delete()
        return Response({'status': 'deleted'}, status=status.HTTP_200_OK)

    data = request.data or {}
    valid_statuses = {c[0] for c in UserMangaEntry.STATUS_CHOICES}
    if 'status' in data and str(data['status']).lower() in valid_statuses:
        entry.status = str(data['status']).lower()
    if 'score' in data:
        raw = data['score']
        entry.score = None if raw in (None, '') else max(1, min(10, int(raw)))
    if 'chapters_read' in data:
        entry.chapters_read = max(0, int(data['chapters_read'] or 0))
    if 'volumes_read' in data:
        entry.volumes_read = max(0, int(data['volumes_read'] or 0))
    if 'is_favorite' in data:
        entry.is_favorite = bool(data['is_favorite'])
    if 'notes' in data:
        entry.notes = str(data['notes'] or '')[:2000]
    if 'tags' in data and isinstance(data['tags'], list):
        entry.tags = data['tags']
    if 'folder_id' in data:
        entry.folder = (
            UserMangaFolder.objects.filter(id=data['folder_id'], user=request.user).first()
            if data['folder_id']
            else None
        )
    entry.save()
    return Response(UserMangaEntrySerializer(entry).data)


@api_view(['GET', 'POST'])
@permission_classes([IsAuthenticated])
def user_my_manga_folders_view(request):
    if request.method == 'GET':
        folders = UserMangaFolder.objects.filter(user=request.user).prefetch_related('entries__manga')
        return Response(UserMangaFolderSerializer(folders, many=True).data)

    name = str((request.data or {}).get('name') or '').strip()[:120]
    if not name:
        return Response({'error': 'El nombre de la carpeta es obligatorio.'}, status=status.HTTP_400_BAD_REQUEST)
    folder, created = UserMangaFolder.objects.get_or_create(user=request.user, name=name)
    return Response(
        UserMangaFolderSerializer(folder).data,
        status=status.HTTP_201_CREATED if created else status.HTTP_200_OK,
    )


@api_view(['PATCH', 'DELETE'])
@permission_classes([IsAuthenticated])
def user_my_manga_folder_detail_view(request, folder_id):
    folder = get_object_or_404(UserMangaFolder, id=folder_id, user=request.user)
    if request.method == 'DELETE':
        folder.delete()
        return Response({'status': 'deleted'})
    name = str((request.data or {}).get('name') or '').strip()[:120]
    if name:
        folder.name = name
        folder.save(update_fields=['name', 'updated_at'])
    return Response(UserMangaFolderSerializer(folder).data)


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def user_manga_ranking_view(request):
    """
    Ranking paralelo de usuarios según consumo de Manga/Manhwa/Manhua
    (capítulos leídos, volúmenes completados y horas estimadas de lectura).
    """
    scope = (request.query_params.get('scope') or 'global').strip().lower()
    media_type = (request.query_params.get('media_type') or 'manga').strip().lower()
    current_user = request.user

    users_qs = User.objects.filter(is_active=True).select_related('profile')
    if scope == 'friends':
        friend_ids = list(Friendship.objects.filter(user=current_user).values_list('friend_id', flat=True))
        friend_ids.append(current_user.id)
        users_qs = users_qs.filter(id__in=friend_ids)

    base_entries = _filter_entries_by_media_type(
        UserMangaEntry.objects.filter(user__in=users_qs),
        media_type,
    )
    entries_agg = (
        base_entries
        .values('user_id')
        .annotate(
            total_chapters=Sum('chapters_read'),
            total_volumes=Sum('volumes_read'),
        )
    )
    agg_map = {row['user_id']: row for row in entries_agg}

    counts_by_user: dict[int, int] = {}
    for uid, in base_entries.values_list('user_id'):
        counts_by_user[uid] = counts_by_user.get(uid, 0) + 1

    ranked = []
    for u in users_qs:
        row = agg_map.get(u.id) or {}
        chapters = int(row.get('total_chapters') or 0)
        volumes = int(row.get('total_volumes') or 0)
        hours = round((chapters * 6) / 60.0, 1)
        prof = getattr(u, 'profile', None)
        avatar = getattr(prof, 'avatar_url', '') or ''
        if avatar.startswith('/media/'):
            avatar = request.build_absolute_uri(avatar)
        ranked.append({
            'user_id': u.id,
            'username': u.username,
            'display_name': (getattr(prof, 'display_name', '') or u.username),
            'avatar_url': avatar,
            'total_chapters': chapters,
            'total_volumes': volumes,
            'total_mangas': counts_by_user.get(u.id, 0),
            'estimated_hours': hours,
            'is_me': u.id == current_user.id,
        })

    ranked.sort(key=lambda x: (-x['total_chapters'], -x['total_mangas'], x['username']))
    for idx, item in enumerate(ranked, start=1):
        item['rank'] = idx

    chapter_vals = [r['total_chapters'] for r in ranked]
    mean_ch = round(sum(chapter_vals) / len(chapter_vals), 1) if chapter_vals else 0.0
    std_ch = (
        round(math.sqrt(sum((v - mean_ch) ** 2 for v in chapter_vals) / len(chapter_vals)), 1)
        if len(chapter_vals) > 1
        else 0.0
    )
    my_entry = next((r for r in ranked if r['is_me']), None)
    percentile = (
        round(((len(ranked) - my_entry['rank'] + 1) / len(ranked)) * 100.0, 1)
        if my_entry and ranked
        else 0.0
    )

    return Response({
        'scope': scope,
        'total_users': len(ranked),
        'mean_chapters': mean_ch,
        'std_chapters': std_ch,
        'my_rank': my_entry,
        'my_percentile': percentile,
        'leaderboard': ranked[:100],
    })


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def user_manga_agenda_view(request):
    """
    Agenda paralela de Manga/Manhwa/Manhua: muestra obras en lectura (`leyendo`)
    y calcula capítulos pendientes comparando `chapters_read` vs `latest_chapter_num` o `chapters`.
    """
    media_type = (request.query_params.get('media_type') or 'manga').strip().lower()
    entries = _filter_entries_by_media_type(
        UserMangaEntry.objects.filter(user=request.user, status__in=['leyendo', 'esperando'])
        .select_related('manga'),
        media_type,
    ).order_by('-updated_at')

    is_novel_mode = (media_type == 'novel')
    items = []
    total_pending = 0
    total_pending_volumes = 0
    for e in entries:
        m = e.manga
        known_total = None
        if m.latest_chapter_num is not None:
            known_total = int(math.floor(m.latest_chapter_num))
        elif m.chapters:
            known_total = int(m.chapters)

        known_total_vols = int(m.volumes) if m.volumes and m.volumes > 0 else None
        vols_read = int(e.volumes_read or 0)
        pending_vols = max(0, known_total_vols - vols_read) if known_total_vols is not None else 0

        pending = max(0, known_total - (e.chapters_read or 0)) if known_total is not None else 0
        total_pending += pending
        total_pending_volumes += pending_vols

        if is_novel_mode:
            est_h_min = round(pending_vols * 3.5, 1)
            est_h_max = round(pending_vols * 5.0, 1)
            est_min = int(round(pending_vols * 240))
        else:
            est_h_min = round((pending * 6) / 60.0, 1)
            est_h_max = est_h_min
            est_min = pending * 6

        items.append({
            'entry_id': str(e.id),
            'manga_id': m.id,
            'anilist_id': m.anilist_id,
            'title': m.title,
            'image_url': m.image_url,
            'subtype': m.media_subtype,
            'is_pornhwa': m.is_pornhwa,
            'status': e.status,
            'manga_status': m.status,
            'chapters_read': e.chapters_read or 0,
            'latest_chapter': m.latest_chapter or (str(known_total) if known_total else ''),
            'known_total_chapters': known_total,
            'pending_chapters': pending,
            'volumes_read': vols_read,
            'known_total_volumes': known_total_vols,
            'pending_volumes': pending_vols,
            'estimated_hours_min': est_h_min,
            'estimated_hours_max': est_h_max,
            'estimated_minutes': est_min,
            'latest_chapter_at': m.latest_chapter_at.isoformat() if m.latest_chapter_at else None,
            'release_weekday': m.release_weekday,
        })

    if is_novel_mode:
        items.sort(key=lambda x: (-x['pending_volumes'], x['title']))
        total_h_min = round(total_pending_volumes * 3.5, 1)
        total_h_max = round(total_pending_volumes * 5.0, 1)
        total_est_minutes = int(round(total_pending_volumes * 240))
    else:
        items.sort(key=lambda x: (-x['pending_chapters'], x['title']))
        total_h_min = round((total_pending * 6) / 60.0, 1)
        total_h_max = total_h_min
        total_est_minutes = total_pending * 6

    return Response({
        'total_following': len(items),
        'total_pending_chapters': total_pending,
        'total_pending_volumes': total_pending_volumes,
        'estimated_hours_min': total_h_min,
        'estimated_hours_max': total_h_max,
        'estimated_catchup_minutes': total_est_minutes,
        'items': items,
    })


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def user_sync_manga_anilist_view(request):
    """
    Sincroniza la lista de Manga/Manhwa/Manhua/Novelas desde AniList (ideal para usuarios de Mihon).
    """
    from .sync_services import pull_anilist_manga_list

    username = (request.data or {}).get('username')
    try:
        result = pull_anilist_manga_list(request.user, public_username=username)
        return Response(result, status=status.HTTP_200_OK)
    except ValueError as exc:
        return Response({'error': str(exc)}, status=status.HTTP_400_BAD_REQUEST)
    except Exception as exc:
        return Response(
            {'error': f'Error sincronizando lecturas con AniList: {exc}'},
            status=status.HTTP_502_BAD_GATEWAY,
        )


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def user_import_yomi_manga_view(request):
    """
    Importa biblioteca desde un backup .tachibk / .proto.gz / .json (Mihon, Komikku, Tachiyomi)
    o un lote JSON proveniente de Suwayomi-Server hacia UserMangaEntry / UserMangaFolder.
    """
    from .tachibk_importer import (
        decode_tachibk_bytes,
        import_yomi_items_for_user,
        normalize_yomi_json,
    )

    uploaded = request.FILES.get('file')
    allow_remote_raw = (request.data or {}).get('allow_remote_lookup', True)
    allow_remote = str(allow_remote_raw).lower() not in ('0', 'false', 'no')

    try:
        if uploaded:
            if uploaded.size > 15 * 1024 * 1024:
                return Response(
                    {'error': 'El archivo supera el límite máximo permitido de 15 MB.'},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            raw_bytes = uploaded.read()
            items = decode_tachibk_bytes(raw_bytes)
        else:
            body = request.data or {}
            items = normalize_yomi_json(body.get('items', body))
    except ValueError as exc:
        return Response({'error': str(exc)}, status=status.HTTP_400_BAD_REQUEST)

    if not items:
        return Response(
            {'error': 'No se encontraron mangas o entradas válidas para importar.'},
            status=status.HTTP_400_BAD_REQUEST,
        )

    result = import_yomi_items_for_user(
        request.user,
        items,
        allow_remote_lookup=allow_remote,
    )
    return Response(result, status=status.HTTP_200_OK)
