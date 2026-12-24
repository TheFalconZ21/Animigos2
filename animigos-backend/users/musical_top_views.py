import os
import re
import time
import uuid
from django.contrib.auth.models import User
from django.db.models import F, Q
from django.http import FileResponse, StreamingHttpResponse
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response

from animes.models import AnimeTheme
from .models import Friendship, Profile, SocialPost, UserAnimeEntry, UserMusicalTop, UserPreferences
from .musical_top_exporter import (
    delete_persistent_top_video,
    ensure_top_rendered,
    get_export_job,
    get_persistent_top_video_path,
    get_top_render_state,
    start_musical_top_export,
)


def _serialize_theme(t: AnimeTheme, user_entry_map: dict | None = None) -> dict:
    artists_list = t.artists if isinstance(t.artists, list) else []
    at_url = (
        f"https://animethemes.moe/anime/{t.animethemes_slug}/{t.slug}"
        if t.animethemes_slug and t.slug
        else (f"https://animethemes.moe/anime/{t.animethemes_slug}" if t.animethemes_slug else 'https://animethemes.moe')
    )
    u_info = (user_entry_map or {}).get(t.anime_id)
    return {
        'id': t.id,
        'animethemes_id': t.animethemes_id,
        'mal_id': t.anime_id,
        'anime_title': t.anime.title,
        'anime_title_english': t.anime.title_english or t.anime.title,
        'anime_image': t.anime.image_url or '',
        'studio': t.anime.studio or '',
        'season_year': t.anime.season_year,
        'anime_rank': t.anime.rank,
        'anime_score': float(t.anime.score) if t.anime.score is not None else None,
        'user_score': u_info.get('score') if u_info else None,
        'user_status': u_info.get('status') if u_info else None,
        'theme_type': t.theme_type,
        'sequence': t.sequence,
        'slug': t.slug or f'{t.theme_type}{t.sequence}',
        'song_title': t.song_title or f'{t.anime.title} {t.slug}',
        'song_title_native': t.song_title_native or '',
        'artists': artists_list,
        'artists_display': ', '.join(str(a) for a in artists_list if a),
        'episodes': t.episodes or '',
        'video_url': t.video_url or '',
        'audio_url': t.audio_url or '',
        'resolution': t.resolution,
        'is_creditless': t.is_creditless,
        'is_spoiler': t.is_spoiler,
        'is_nsfw': t.is_nsfw,
        'animethemes_url': at_url,
    }


def _serialize_author(user: User) -> dict:
    prof = getattr(user, 'profile', None)
    return {
        'id': user.id,
        'username': user.username,
        'display_name': (prof.display_name if prof and prof.display_name else '') or user.first_name or user.username,
        'avatar_url': (prof.avatar_url if prof and prof.avatar_url else ''),
    }


def _sanitize_top_items(raw_items) -> list[dict]:
    if not isinstance(raw_items, list):
        return []
    cleaned = []
    for raw in raw_items[:100]:
        if not isinstance(raw, dict):
            continue
        video_url = str(raw.get('video_url') or '').strip()
        if not video_url:
            continue
        try:
            start_sec = max(0.0, round(float(raw.get('start_sec') or 0.0), 1))
        except (TypeError, ValueError):
            start_sec = 0.0
        try:
            length_sec = max(5, min(90, int(round(float(raw.get('length_sec') or 15)))))
        except (TypeError, ValueError):
            length_sec = 15
        try:
            duration_sec = max(0.0, round(float(raw.get('duration_sec') or 0.0), 1))
        except (TypeError, ValueError):
            duration_sec = 0.0

        artists = raw.get('artists')
        if not isinstance(artists, list):
            artists = [str(raw.get('artists_display') or '').strip()] if raw.get('artists_display') else []

        cleaned.append({
            'theme_id': raw.get('theme_id'),
            'animethemes_id': raw.get('animethemes_id'),
            'mal_id': raw.get('mal_id'),
            'anime_title': str(raw.get('anime_title') or '').strip()[:300],
            'anime_image': str(raw.get('anime_image') or '').strip()[:500],
            'studio': str(raw.get('studio') or '').strip()[:200],
            'theme_type': 'ED' if str(raw.get('theme_type') or '').upper() == 'ED' else 'OP',
            'sequence': max(1, int(raw.get('sequence') or 1)) if str(raw.get('sequence') or '1').isdigit() else 1,
            'slug': str(raw.get('slug') or 'OP1').strip()[:24],
            'song_title': str(raw.get('song_title') or '').strip()[:300],
            'artists': [str(a).strip() for a in artists if str(a).strip()][:10],
            'artists_display': str(raw.get('artists_display') or ', '.join(str(a) for a in artists if a)).strip()[:300],
            'video_url': video_url[:600],
            'audio_url': str(raw.get('audio_url') or '').strip()[:600],
            'animethemes_url': str(raw.get('animethemes_url') or 'https://animethemes.moe').strip()[:500],
            'start_sec': start_sec,
            'length_sec': length_sec,
            'duration_sec': duration_sec,
            'note': str(raw.get('note') or '').strip()[:240],
        })
    return cleaned


def _serialize_top(top: UserMusicalTop, current_user: User | None) -> dict:
    uid_str = str(current_user.id) if (current_user and current_user.is_authenticated) else None
    likes_list = [str(x) for x in (top.likes_by or []) if x is not None]
    items = top.items if isinstance(top.items, list) else []
    render_state = get_top_render_state(str(top.id), top.title, items, top.fade_seconds)
    return {
        'id': str(top.id),
        'title': top.title,
        'description': top.description,
        'category': top.category,
        'fade_seconds': top.fade_seconds,
        'is_public': top.is_public,
        'share_slug': top.share_slug,
        'items': items,
        'items_count': len(items),
        'likes_count': len(likes_list),
        'liked_by_me': bool(uid_str and uid_str in likes_list),
        'views_count': top.views_count,
        'is_owner': bool(current_user and current_user.is_authenticated and top.user_id == current_user.id),
        'author': _serialize_author(top.user),
        'created_at': top.created_at.isoformat(),
        'updated_at': top.updated_at.isoformat(),
        **render_state,
    }


def _parse_musical_query(raw_q: str) -> tuple[str | None, int | None, list[str]]:
    """
    Detecta tokens clave como 'op 1', 'op1', 'opening 2', 'ed 1', 'ending 3', 'op', 'ed'
    y separa el resto de palabras clave (ej. 'frieren', 'nanatsu') para búsqueda precisa.
    """
    text = (raw_q or '').strip()
    detected_type: str | None = None
    detected_seq: int | None = None

    # 1. Buscar patrones con número: "op 1", "op1", "opening #2", "ed 3", "ending 1"
    m = re.search(r'\b(openings?|ops?|endings?|eds?)\s*#?\s*(\d{1,2})\b', text, re.IGNORECASE)
    if m:
        kw = m.group(1).lower()
        detected_type = 'OP' if kw.startswith('op') else 'ED'
        detected_seq = int(m.group(2))
        text = (text[:m.start()] + ' ' + text[m.end():]).strip()
    else:
        # 2. Buscar palabra clave sin número: "op", "opening", "ed", "ending"
        m2 = re.search(r'\b(openings?|ops?|endings?|eds?)\b', text, re.IGNORECASE)
        if m2:
            kw = m2.group(1).lower()
            detected_type = 'OP' if kw.startswith('op') else 'ED'
            text = (text[:m2.start()] + ' ' + text[m2.end():]).strip()

    tokens = [tok for tok in re.split(r'\s+', text) if len(tok) >= 1]
    return detected_type, detected_seq, tokens


@api_view(['GET'])
@permission_classes([AllowAny])
def search_musical_themes_view(request):
    """
    GET /api/users/musical-themes/search/?q=&type=ALL|OP|ED&source=my_list|catalog&mal_id=
    - source='my_list': muestra temas de animes en Mi Lista ordenados por la nota del usuario (desc).
    - source='catalog': muestra temas del catálogo general ordenados por ranking MAL (asc).
    - q: buscador inteligente que detecta 'op 1', 'ed 2', 'frieren', 'nanatsu', etc.
    """
    q = str(request.query_params.get('q') or '').strip()
    theme_type = str(request.query_params.get('type') or 'ALL').strip().upper()
    source = str(request.query_params.get('source') or '').strip().lower()
    only_my_list = (
        source == 'my_list'
        or str(request.query_params.get('only_my_list') or '').strip().lower() in ('1', 'true', 'yes')
    )
    mal_id_raw = str(request.query_params.get('mal_id') or '').strip()
    try:
        page = max(1, int(request.query_params.get('page') or 1))
    except (TypeError, ValueError):
        page = 1
    try:
        raw_ps = request.query_params.get('page_size') or request.query_params.get('limit') or 50
        page_size = min(50, max(10, int(raw_ps)))
    except (TypeError, ValueError):
        page_size = 50

    qs = AnimeTheme.objects.select_related('anime').exclude(video_url='')

    # Parseo inteligente de palabras clave ('op 1', 'frieren', 'nanatsu', etc.)
    parsed_type, parsed_seq, text_tokens = _parse_musical_query(q)
    effective_type = theme_type if theme_type in ('OP', 'ED') else parsed_type
    if effective_type in ('OP', 'ED'):
        qs = qs.filter(theme_type=effective_type)
    if parsed_seq is not None:
        qs = qs.filter(sequence=parsed_seq)

    if mal_id_raw.isdigit():
        qs = qs.filter(anime_id=int(mal_id_raw))

    for tok in text_tokens:
        qs = qs.filter(
            Q(anime__title__icontains=tok)
            | Q(anime__title_english__icontains=tok)
            | Q(anime__title_japanese__icontains=tok)
            | Q(song_title__icontains=tok)
            | Q(song_title_native__icontains=tok)
            | Q(slug__icontains=tok)
            | Q(anime__studio__icontains=tok)
            | Q(artists__icontains=tok)
        )

    user_entry_map: dict[int, dict] = {}
    if request.user and request.user.is_authenticated:
        for mal_id, sc, st, is_fav in UserAnimeEntry.objects.filter(user=request.user).values_list(
            'anime_id', 'score', 'status', 'is_favorite'
        ):
            user_entry_map[mal_id] = {'score': sc, 'status': st, 'is_favorite': is_fav}

    stats_payload = {
        'total_ops': AnimeTheme.objects.filter(theme_type='OP').count(),
        'total_eds': AnimeTheme.objects.filter(theme_type='ED').count(),
    }

    if only_my_list:
        if not user_entry_map:
            return Response({
                'results': [],
                'count': 0,
                'total': 0,
                'page': 1,
                'page_size': page_size,
                'total_pages': 1,
                'has_prev': False,
                'has_next': False,
                'stats': stats_payload,
            })
        qs = qs.filter(anime_id__in=list(user_entry_map.keys()))
        # Ordenar todos los temas de Mi Lista por nota del usuario (desc), favorito, y ranking MAL
        candidates = list(qs)
        candidates.sort(
            key=lambda t: (
                -(user_entry_map.get(t.anime_id, {}).get('score') or 0),
                0 if user_entry_map.get(t.anime_id, {}).get('is_favorite') else 1,
                t.anime.rank if (t.anime.rank and t.anime.rank > 0) else 999999,
                0 if t.theme_type == 'OP' else 1,
                t.sequence,
            )
        )
        total = len(candidates)
        total_pages = max(1, (total + page_size - 1) // page_size)
        page = min(page, total_pages)
        offset = (page - 1) * page_size
        results = [_serialize_theme(t, user_entry_map) for t in candidates[offset : offset + page_size]]
    else:
        # Catálogo general: ordenado por Ranking MAL ascendente (nulls last), luego score descendente
        qs = qs.order_by(
            F('anime__rank').asc(nulls_last=True),
            F('anime__score').desc(nulls_last=True),
            'theme_type',
            'sequence',
        )
        total = qs.count()
        total_pages = max(1, (total + page_size - 1) // page_size)
        page = min(page, total_pages)
        offset = (page - 1) * page_size
        results = [_serialize_theme(t, user_entry_map) for t in qs[offset : offset + page_size]]

    return Response({
        'results': results,
        'count': len(results),
        'total': total,
        'page': page,
        'page_size': page_size,
        'total_pages': total_pages,
        'has_prev': page > 1,
        'has_next': page < total_pages,
        'stats': stats_payload,
    })


@api_view(['GET'])
@permission_classes([AllowAny])
def community_musical_tops_view(request):
    """
    GET /api/users/musical-tops/community/?scope=all|friends&q=&category=ALL|OP|ED|MIX
    Endpoint público para la subsección 'Rankings Musicales' de El Tablón Social.
    """
    scope = str(request.query_params.get('scope') or 'all').strip().lower()
    q = str(request.query_params.get('q') or '').strip()
    category = str(request.query_params.get('category') or 'ALL').strip().upper()

    qs = (
        UserMusicalTop.objects.filter(is_public=True)
        .select_related('user', 'user__profile')
        .order_by('-updated_at')
    )

    if category in ('OP', 'ED', 'MIX'):
        qs = qs.filter(category=category)

    if scope == 'friends':
        if request.user and request.user.is_authenticated:
            friend_ids = list(
                Friendship.objects.filter(user=request.user).values_list('friend_id', flat=True)
            )
            qs = qs.filter(user_id__in=friend_ids)
        else:
            qs = qs.none()

    if q:
        qs = qs.filter(
            Q(title__icontains=q)
            | Q(description__icontains=q)
            | Q(user__username__icontains=q)
            | Q(user__profile__display_name__icontains=q)
        )

    tops = [
        _serialize_top(t, request.user)
        for t in qs[:60]
        if isinstance(t.items, list) and len(t.items) > 0
    ]

    return Response({
        'results': tops,
        'count': len(tops),
    })


@api_view(['GET', 'POST'])
@permission_classes([IsAuthenticated])
def user_musical_tops_view(request):
    """
    GET: Devuelve los Tops Musicales del usuario autenticado y Tops públicos de amigos/comunidad.
    POST: Crea un nuevo Top Musical (OP, ED o MIX).
    """
    if request.method == 'GET':
        my_tops = list(
            UserMusicalTop.objects.filter(user=request.user)
            .select_related('user', 'user__profile')
            .order_by('-updated_at')[:30]
        )
        friend_ids = list(
            Friendship.objects.filter(user=request.user).values_list('friend_id', flat=True)
        )
        community_qs = (
            UserMusicalTop.objects.filter(is_public=True)
            .exclude(user=request.user)
            .select_related('user', 'user__profile')
            .order_by('-updated_at')
        )
        scope = str(request.query_params.get('scope') or 'all').strip().lower()
        if scope == 'friends':
            community_qs = community_qs.filter(user_id__in=friend_ids)

        community_tops = [
            _serialize_top(t, request.user)
            for t in community_qs[:30]
            if isinstance(t.items, list) and len(t.items) > 0
        ]

        return Response({
            'my_tops': [_serialize_top(t, request.user) for t in my_tops],
            'community_tops': community_tops,
        })

    data = request.data or {}
    title = str(data.get('title') or '').strip()[:160] or 'Mi Top Musical'
    description = str(data.get('description') or '').strip()[:500]
    category = str(data.get('category') or 'OP').strip().upper()
    if category not in ('OP', 'ED', 'MIX'):
        category = 'OP'
    try:
        fade_sec = int(data.get('fade_seconds', 3))
        if fade_sec not in (0, 1, 2, 3, 5):
            fade_sec = 3
    except (TypeError, ValueError):
        fade_sec = 3
    is_public = bool(data.get('is_public', True))
    items = _sanitize_top_items(data.get('items') or [])

    top = UserMusicalTop.objects.create(
        user=request.user,
        title=title,
        description=description,
        category=category,
        fade_seconds=fade_sec,
        is_public=is_public,
        items=items,
    )
    if items:
        ensure_top_rendered(str(top.id), top.title, items, top.fade_seconds, owner_id=request.user.id)
    return Response(_serialize_top(top, request.user), status=status.HTTP_201_CREATED)


@api_view(['GET', 'PATCH', 'DELETE'])
@permission_classes([IsAuthenticated])
def user_musical_top_detail_view(request, top_id):
    top = UserMusicalTop.objects.select_related('user', 'user__profile').filter(id=top_id).first()
    if not top:
        return Response({'error': 'Top musical no encontrado.'}, status=status.HTTP_404_NOT_FOUND)

    if request.method == 'GET':
        if not top.is_public and top.user_id != request.user.id:
            return Response({'error': 'Este Top musical es privado.'}, status=status.HTTP_403_FORBIDDEN)
        return Response(_serialize_top(top, request.user))

    if top.user_id != request.user.id and not request.user.is_staff:
        return Response({'error': 'No tienes permiso para modificar este Top.'}, status=status.HTTP_403_FORBIDDEN)

    if request.method == 'DELETE':
        delete_persistent_top_video(str(top.id))
        top.delete()
        return Response({'status': 'deleted', 'message': 'Top musical eliminado correctamente.'})

    data = request.data or {}
    if 'title' in data and data['title'] is not None:
        clean_t = str(data['title']).strip()[:160]
        if clean_t:
            top.title = clean_t
    if 'description' in data and data['description'] is not None:
        top.description = str(data['description']).strip()[:500]
    if 'category' in data:
        cat = str(data['category'] or 'OP').strip().upper()
        if cat in ('OP', 'ED', 'MIX'):
            top.category = cat
    if 'fade_seconds' in data:
        try:
            fs = int(data['fade_seconds'])
            if fs in (0, 1, 2, 3, 5):
                top.fade_seconds = fs
        except (TypeError, ValueError):
            pass
    if 'is_public' in data:
        top.is_public = bool(data['is_public'])
    if 'items' in data:
        top.items = _sanitize_top_items(data['items'])

    top.save()
    if isinstance(top.items, list) and len(top.items) > 0:
        ensure_top_rendered(str(top.id), top.title, top.items, top.fade_seconds, owner_id=request.user.id)
    else:
        delete_persistent_top_video(str(top.id))
    return Response(_serialize_top(top, request.user))


@api_view(['GET'])
@permission_classes([AllowAny])
def shared_musical_top_view(request, share_slug):
    """
    GET /api/users/musical-tops/shared/<share_slug>/
    Permite visualizar y reproducir en Modo Show cualquier Top Musical público compartido.
    """
    top = UserMusicalTop.objects.select_related('user', 'user__profile').filter(share_slug=share_slug).first()
    if not top:
        return Response({'error': 'No se encontró ningún Top Musical con ese enlace.'}, status=status.HTTP_404_NOT_FOUND)

    is_owner = bool(request.user and request.user.is_authenticated and top.user_id == request.user.id)
    if not top.is_public and not is_owner:
        return Response({'error': 'El autor configuró este Top Musical como privado.'}, status=status.HTTP_403_FORBIDDEN)

    if not is_owner:
        UserMusicalTop.objects.filter(id=top.id).update(views_count=F('views_count') + 1)
        top.refresh_from_db(fields=['views_count'])

    return Response(_serialize_top(top, request.user))


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def toggle_musical_top_like_view(request, top_id):
    top = UserMusicalTop.objects.select_related('user', 'user__profile').filter(id=top_id).first()
    if not top:
        return Response({'error': 'Top musical no encontrado.'}, status=status.HTTP_404_NOT_FOUND)
    if not top.is_public and top.user_id != request.user.id:
        return Response({'error': 'No puedes interactuar con un Top privado.'}, status=status.HTTP_403_FORBIDDEN)

    uid_str = str(request.user.id)
    likes = [str(x) for x in (top.likes_by or []) if x is not None]
    if uid_str in likes:
        likes = [x for x in likes if x != uid_str]
    else:
        likes.append(uid_str)
    top.likes_by = likes
    top.save(update_fields=['likes_by'])
    return Response(_serialize_top(top, request.user))


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def share_musical_top_to_feed_view(request, top_id):
    """
    Publica el Top Musical en El Tablón Social o lo envía como notificación directa a un amigo.
    """
    top = UserMusicalTop.objects.select_related('user', 'user__profile').filter(id=top_id, user=request.user).first()
    if not top:
        return Response({'error': 'Top musical no encontrado.'}, status=status.HTTP_404_NOT_FOUND)

    if not top.is_public:
        top.is_public = True
        top.save(update_fields=['is_public'])

    data = request.data or {}
    note = str(data.get('note') or '').strip()[:280]
    recipient_username = str(data.get('recipient_username') or '').strip().lstrip('@')
    cat_label = {'OP': 'Top Openings', 'ED': 'Top Endings', 'MIX': 'Top Musical (OP/ED)'}.get(top.category, 'Top Musical')
    share_path = f'/top-musical/ver/{top.share_slug}'

    # Si se especificó un amigo, enviarle notificación directa
    if recipient_username:
        target_user = User.objects.filter(username__iexact=recipient_username).first()
        if not target_user:
            return Response({'error': f'Usuario @{recipient_username} no encontrado.'}, status=status.HTTP_404_NOT_FOUND)
        target_prof, _ = Profile.objects.get_or_create(user=target_user)
        target_prefs, _ = UserPreferences.objects.get_or_create(profile=target_prof)
        ps = dict(target_prefs.privacy_settings) if isinstance(target_prefs.privacy_settings, dict) else {}
        notifs = list(ps.get('notifications', [])) if isinstance(ps.get('notifications'), list) else []
        actor_prof = getattr(request.user, 'profile', None)
        notifs.insert(0, {
            'id': str(uuid.uuid4()),
            'type': 'system',
            'from_username': request.user.username,
            'from_display_name': (actor_prof and actor_prof.display_name) or request.user.username,
            'from_avatar': (actor_prof and actor_prof.avatar_url) or '',
            'message': f'@{request.user.username} compartió contigo su {cat_label} "{top.title}" ({len(top.items or [])} temas). Vélo en {share_path}',
            'created_at': timezone.now().isoformat(),
            'read': False,
        })
        ps['notifications'] = notifs[:60]
        target_prefs.privacy_settings = ps
        target_prefs.save(update_fields=['privacy_settings'])
        return Response({
            'status': 'shared_direct',
            'message': f'Top compartido directamente con @{target_user.username}.',
            'share_path': share_path,
        })

    # Si no hay destinatario puntual, publicar en El Tablón Social como hito compartible
    post_id = f"mtop-{int(time.time() * 1000)}-{uuid.uuid4().hex[:5]}"
    preview_titles = [f"#{idx + 1} {it.get('song_title') or it.get('anime_title')}" for idx, it in enumerate((top.items or [])[:3])]
    desc = note or f'¡Armé mi {cat_label} "{top.title}" ({len(top.items or [])} temas)! Top 3: {" · ".join(preview_titles)} — Reprodúcelo en: {share_path}'
    SocialPost.objects.create(
        id=post_id,
        author=request.user,
        post_type='hito',
        payload={
            'hito': {
                'titulo': f'🎵 {top.title}',
                'descripcion': desc,
                'share_slug': top.share_slug,
                'share_path': share_path,
                'musical_top_id': str(top.id),
            }
        },
    )
    return Response({
        'status': 'shared_feed',
        'message': '¡Tu Top Musical fue publicado en El Tablón Social!',
        'share_path': share_path,
        'post_id': post_id,
    })


@api_view(['POST'])
@permission_classes([AllowAny])
def start_musical_top_video_export_view(request, top_id):
    """
    POST /api/users/musical-tops/<uuid:top_id>/export-video/
    Inicia la generación asíncrona de un video MP4 (720p con crossfade y overlay) usando FFmpeg.
    """
    top = UserMusicalTop.objects.filter(id=top_id).first()
    if not top:
        return Response({'error': 'Top musical no encontrado.'}, status=status.HTTP_404_NOT_FOUND)

    is_owner = bool(request.user and request.user.is_authenticated and top.user_id == request.user.id)
    if not top.is_public and not is_owner:
        return Response({'error': 'No tienes permiso para exportar este Top privado.'}, status=status.HTTP_403_FORBIDDEN)

    data = request.data or {}
    # Si el dueño envía items editados recientemente en el editor, usarlos; si no, usar los guardados
    if is_owner and isinstance(data.get('items'), list) and len(data.get('items')) > 0:
        items_to_export = _sanitize_top_items(data.get('items'))
    else:
        items_to_export = top.items if isinstance(top.items, list) else []

    title = str(data.get('title') or top.title or 'Mi Top Musical').strip()[:160]
    try:
        fade_sec = int(data.get('fade_seconds', top.fade_seconds))
    except (TypeError, ValueError):
        fade_sec = top.fade_seconds
    include_overlay = bool(data.get('include_overlay', True))

    try:
        job = start_musical_top_export(
            top_id=str(top.id),
            title=title,
            items=items_to_export,
            fade_seconds=fade_sec,
            include_overlay=include_overlay,
            owner_id=request.user.id if (request.user and request.user.is_authenticated) else None,
        )
    except ValueError as exc:
        return Response({'error': str(exc)}, status=status.HTTP_400_BAD_REQUEST)

    return Response({
        'job_id': job['job_id'],
        'status': job['status'],
        'progress': job['progress'],
        'stage': job['stage'],
        'filename': job['filename'],
    }, status=status.HTTP_202_ACCEPTED)


@api_view(['GET'])
@permission_classes([AllowAny])
def musical_top_video_export_status_view(request, job_id):
    """
    GET /api/users/musical-tops/exports/<job_id>/status/
    Consulta el progreso de renderizado del video MP4.
    """
    job = get_export_job(job_id)
    if not job:
        return Response({'error': 'Trabajo de exportación no encontrado o expirado.'}, status=status.HTTP_404_NOT_FOUND)

    return Response({
        'job_id': job['job_id'],
        'status': job['status'],
        'progress': job['progress'],
        'stage': job['stage'],
        'filename': job['filename'],
        'file_size': job['file_size'],
        'error': job['error'],
    })


@api_view(['GET'])
@permission_classes([AllowAny])
def musical_top_video_export_download_view(request, job_id):
    """
    GET /api/users/musical-tops/exports/<job_id>/download/
    Descarga el archivo MP4 generado.
    """
    job = get_export_job(job_id)
    if not job:
        return Response({'error': 'Archivo de video no encontrado o expirado.'}, status=status.HTTP_404_NOT_FOUND)
    if job['status'] != 'ready' or not job.get('file_path') or not os.path.exists(job['file_path']):
        return Response({'error': 'El video todavía no está listo para descargar.'}, status=status.HTTP_409_CONFLICT)

    resp = FileResponse(
        open(job['file_path'], 'rb'),
        as_attachment=True,
        filename=job['filename'],
        content_type='video/mp4',
    )
    return resp


@api_view(['POST', 'GET'])
@permission_classes([AllowAny])
def musical_top_render_status_view(request, top_id):
    """
    GET: consulta el estado de renderizado MP4 persistente del Top.
    POST: dispara (si no existe o cambió) el renderizado automático MP4 en segundo plano.
    """
    top = UserMusicalTop.objects.filter(id=top_id).first()
    if not top:
        return Response({'error': 'Top musical no encontrado.'}, status=status.HTTP_404_NOT_FOUND)

    is_owner = bool(request.user and request.user.is_authenticated and top.user_id == request.user.id)
    if not top.is_public and not is_owner:
        return Response({'error': 'Este Top musical es privado.'}, status=status.HTTP_403_FORBIDDEN)

    items = top.items if isinstance(top.items, list) else []
    if request.method == 'POST':
        state = ensure_top_rendered(
            str(top.id),
            top.title,
            items,
            top.fade_seconds,
            owner_id=request.user.id if (request.user and request.user.is_authenticated) else None,
        )
        return Response(state)

    return Response(get_top_render_state(str(top.id), top.title, items, top.fade_seconds))


def _file_range_iterator(path: str, offset: int, length: int, chunk_size: int = 65536):
    with open(path, 'rb') as f:
        f.seek(offset)
        remaining = length
        while remaining > 0:
            chunk = f.read(min(chunk_size, remaining))
            if not chunk:
                break
            remaining -= len(chunk)
            yield chunk


@api_view(['GET'])
@permission_classes([AllowAny])
def musical_top_stream_video_view(request, top_id):
    """
    GET /api/users/musical-tops/<uuid:top_id>/video/
    Sirve el MP4 pre-renderizado con soporte completo de HTTP Range (206 Partial Content)
    para reproducción instantánea y seek fluido en el navegador.
    """
    top = UserMusicalTop.objects.filter(id=top_id).first()
    if not top:
        return Response({'error': 'Top musical no encontrado.'}, status=status.HTTP_404_NOT_FOUND)

    is_owner = bool(request.user and request.user.is_authenticated and top.user_id == request.user.id)
    if not top.is_public and not is_owner:
        return Response({'error': 'Este Top musical es privado.'}, status=status.HTTP_403_FORBIDDEN)

    mp4_path, filename = get_persistent_top_video_path(str(top.id))
    if not mp4_path:
        return Response({'error': 'El video MP4 de este Top aún no está listo.'}, status=status.HTTP_404_NOT_FOUND)

    file_size = os.path.getsize(mp4_path)
    range_header = request.META.get('HTTP_RANGE', '').strip()
    download_flag = str(request.query_params.get('download') or '').lower() in ('1', 'true', 'yes')

    if range_header.startswith('bytes='):
        m = re.match(r'bytes=(\d+)-(\d*)', range_header)
        if m:
            start = int(m.group(1))
            end = int(m.group(2)) if m.group(2) else file_size - 1
            end = min(end, file_size - 1)
            if start <= end < file_size:
                length = end - start + 1
                resp = StreamingHttpResponse(
                    _file_range_iterator(mp4_path, start, length),
                    status=206,
                    content_type='video/mp4',
                )
                resp['Content-Length'] = str(length)
                resp['Content-Range'] = f'bytes {start}-{end}/{file_size}'
                resp['Accept-Ranges'] = 'bytes'
                resp['Cache-Control'] = 'public, max-age=86400'
                return resp

    resp = FileResponse(
        open(mp4_path, 'rb'),
        as_attachment=download_flag,
        filename=filename,
        content_type='video/mp4',
    )
    resp['Content-Length'] = str(file_size)
    resp['Accept-Ranges'] = 'bytes'
    resp['Cache-Control'] = 'public, max-age=86400'
    return resp
