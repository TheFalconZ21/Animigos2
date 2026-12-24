import re
import uuid
from django.contrib.auth.models import User
from django.db.models import Q
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated, AllowAny
from rest_framework.response import Response

from animes.models import Anime
from .models import UserWatchGuide, UserSavedGuide, Friendship, Profile, UserAnimeEntry, UserPreferences

VALID_VISIBILITIES = {'private', 'friends', 'public'}


def _normalize_visibility(raw_vis, is_public_fallback=None) -> str:
    if raw_vis is not None:
        v = str(raw_vis).strip().lower()
        if v in VALID_VISIBILITIES:
            return v
    if is_public_fallback is True:
        return 'public'
    return 'private'


def _are_friends(user_a_id: int, user_b_id: int) -> bool:
    if user_a_id == user_b_id:
        return True
    return Friendship.objects.filter(
        Q(user_id=user_a_id, friend_id=user_b_id) | Q(user_id=user_b_id, friend_id=user_a_id)
    ).exists()


def _get_friend_ids(user_id: int) -> set[int]:
    friend_ids: set[int] = set()
    for f in Friendship.objects.filter(Q(user_id=user_id) | Q(friend_id=user_id)).only('user_id', 'friend_id'):
        friend_ids.add(f.friend_id if f.user_id == user_id else f.user_id)
    return friend_ids


def _can_view_guide(guide: UserWatchGuide, user) -> bool:
    is_auth = bool(user and getattr(user, 'is_authenticated', False))
    if is_auth and user.id == guide.author_id:
        return True
    vis = guide.visibility if guide.visibility in VALID_VISIBILITIES else ('public' if guide.is_public else 'private')
    if vis == 'public':
        return True
    if not is_auth:
        return False
    shared_ids = guide.shared_with_ids if isinstance(guide.shared_with_ids, list) else []
    if user.id in shared_ids:
        return True
    if vis == 'friends' and _are_friends(user.id, guide.author_id):
        return True
    return False


def _parse_episode_range(raw_range: str, fallback_total: int) -> tuple[int, int, int]:
    """
    Analiza un rango de capítulos como '1-21', 'Caps 1–22', '22b', '23-24'.
    Devuelve (start_ep, end_ep, count_eps).
    """
    text = (raw_range or '').strip()
    if not text:
        total = max(1, int(fallback_total or 1))
        return 1, total, total

    # Buscar rangos tipo 1-21 o 1–21
    range_matches = re.findall(r'(\d+)\s*[-–—]\s*(\d+)', text)
    if range_matches:
        starts = [int(a) for a, _ in range_matches]
        ends = [int(b) for _, b in range_matches]
        total = sum(max(1, int(b) - int(a) + 1) for a, b in range_matches)
        return min(starts), max(ends), max(1, total)

    # Buscar números sueltos (ej: 'Cap 22b' -> 1 episodio, 'Cap 23, 24' -> 2 episodios)
    nums = [int(n) for n in re.findall(r'\d+', text)]
    if nums:
        return min(nums), max(nums), max(1, len(nums))

    total = max(1, int(fallback_total or 1))
    return 1, total, total


def _sanitize_guide_items(raw_items, user=None) -> list[dict]:
    if not isinstance(raw_items, list):
        return []

    score_map: dict[int, int | None] = {}
    if user and getattr(user, 'is_authenticated', False):
        for entry in UserAnimeEntry.objects.filter(user=user).select_related('anime').only('score', 'anime__mal_id'):
            if entry.anime and entry.anime.mal_id:
                score_map[int(entry.anime.mal_id)] = entry.score

    cleaned: list[dict] = []
    for raw in raw_items[:60]:
        if not isinstance(raw, dict):
            continue
        try:
            mal_id = int(raw.get('mal_id') or 0)
        except (TypeError, ValueError):
            continue
        if mal_id <= 0:
            continue

        raw_score = raw.get('user_score')
        user_score = None
        if raw_score is not None and str(raw_score).strip() != '':
            try:
                s_int = int(raw_score)
                if 1 <= s_int <= 10:
                    user_score = s_int
            except (TypeError, ValueError):
                user_score = None
        elif mal_id in score_map:
            user_score = score_map[mal_id]

        raw_year = raw.get('year')
        year_val = None
        if raw_year is not None and str(raw_year).strip() != '':
            try:
                year_val = int(raw_year)
            except (TypeError, ValueError):
                year_val = None

        step_id = str(raw.get('step_id') or '').strip()[:48] or uuid.uuid4().hex[:12]
        episodes_range = str(raw.get('episodes_range') or '').strip()[:60]

        cleaned.append({
            'step_id': step_id,
            'mal_id': mal_id,
            'title': str(raw.get('title') or f'Anime #{mal_id}').strip()[:200],
            'image_url': str(raw.get('image_url') or '').strip()[:500],
            'year': year_val,
            'type': str(raw.get('type') or 'TV').strip()[:32],
            'episodes_range': episodes_range,
            'user_score': user_score,
            'note': str(raw.get('note') or '').strip()[:280],
            'order': len(cleaned) + 1,
        })

    return cleaned


def _serialize_guide(
    guide: UserWatchGuide,
    current_user=None,
    include_analytics: bool = False,
    saved_map: dict | None = None,
) -> dict:
    author = guide.author
    profile = getattr(author, 'profile', None)
    if profile is None:
        profile = Profile.objects.filter(user=author).first()
    raw_items = guide.items if isinstance(guide.items, list) else []
    is_auth = bool(current_user and getattr(current_user, 'is_authenticated', False))
    is_owner = is_auth and current_user.id == author.id
    vis = guide.visibility if guide.visibility in VALID_VISIBILITIES else ('public' if guide.is_public else 'private')

    liked_ids = guide.liked_by_ids if isinstance(guide.liked_by_ids, list) else []
    comments_list = guide.comments if isinstance(guide.comments, list) else []
    liked_by_me = bool(is_auth and current_user.id in liked_ids)

    is_saved = False
    is_active = False
    if is_auth:
        if saved_map is not None:
            saved_entry = saved_map.get(guide.id)
        else:
            saved_entry = UserSavedGuide.objects.filter(user=current_user, guide=guide).first()
        if saved_entry:
            is_saved = True
            is_active = bool(saved_entry.is_active)

    mal_ids = list({int(it['mal_id']) for it in raw_items if isinstance(it, dict) and it.get('mal_id')})

    # Cargar metadatos reales de Anime (episodios, tipo, score MAL, duración)
    anime_map: dict[int, Anime] = {}
    if mal_ids:
        for a in Anime.objects.filter(mal_id__in=mal_ids).only('mal_id', 'episodes', 'type', 'score', 'image_url', 'duration'):
            anime_map[int(a.mal_id)] = a

    # Progreso del usuario autenticado
    viewer_entries: dict[int, UserAnimeEntry] = {}
    if is_auth and mal_ids:
        for e in UserAnimeEntry.objects.filter(user=current_user, anime__mal_id__in=mal_ids).select_related('anime').only(
            'status', 'episodes_watched', 'score', 'anime__mal_id'
        ):
            viewer_entries[int(e.anime.mal_id)] = e

    # Amigos que vieron o están viendo cada anime de la guía (solo en detalle)
    friends_by_mal: dict[int, list[dict]] = {}
    if include_analytics and is_auth and mal_ids:
        friend_ids = _get_friend_ids(current_user.id)
        if friend_ids:
            friend_entries = (
                UserAnimeEntry.objects.filter(
                    user_id__in=friend_ids,
                    anime__mal_id__in=mal_ids,
                    status__in=['visto', 'viendo'],
                )
                .select_related('user', 'user__profile', 'anime')
                .only(
                    'status', 'score', 'episodes_watched',
                    'anime__mal_id',
                    'user__id', 'user__username', 'user__first_name',
                    'user__profile__display_name', 'user__profile__avatar_url',
                )
            )
            for fe in friend_entries:
                mid = int(fe.anime.mal_id)
                fprof = getattr(fe.user, 'profile', None)
                friends_by_mal.setdefault(mid, []).append({
                    'user_id': fe.user_id,
                    'username': fe.user.username,
                    'display_name': (fprof.display_name if fprof and fprof.display_name else fe.user.first_name or fe.user.username),
                    'avatar_url': (fprof.avatar_url if fprof else '') or '',
                    'score': fe.score,
                    'status': fe.status,
                    'episodes_watched': int(fe.episodes_watched or 0),
                })
            for mid in friends_by_mal:
                friends_by_mal[mid].sort(key=lambda x: (-(x['score'] or 0), x['username'].lower()))

    enriched_items: list[dict] = []
    total_minutes = 0
    watched_minutes = 0
    total_eps_all = 0
    watched_eps_all = 0
    completed_steps = 0
    completed_mal_ids: set[int] = set()
    current_step_info = None
    scores_for_avg: list[float] = []

    for idx, it in enumerate(raw_items):
        if not isinstance(it, dict):
            continue
        mid = int(it.get('mal_id') or 0)
        anime_obj = anime_map.get(mid)
        raw_type = str(it.get('type') or (anime_obj.type if anime_obj else 'TV') or 'TV')
        is_movie = raw_type.lower() in ('movie', 'película', 'pelicula')
        min_per_ep = 110 if is_movie else 24
        anime_total_eps = int(anime_obj.episodes) if (anime_obj and anime_obj.episodes and anime_obj.episodes > 0) else (1 if is_movie else 12)
        ep_range = str(it.get('episodes_range') or '').strip()
        start_ep, end_ep, step_eps = _parse_episode_range(ep_range, anime_total_eps)
        step_minutes = step_eps * min_per_ep
        step_hours = round(step_minutes / 60.0, 1)

        mal_score = float(anime_obj.score) if (anime_obj and anime_obj.score) else None
        creator_score = it.get('user_score')
        effective_score = float(creator_score) if isinstance(creator_score, (int, float)) and creator_score else mal_score
        if effective_score is not None:
            scores_for_avg.append(effective_score)

        # Progreso del espectador en este paso
        ventry = viewer_entries.get(mid)
        v_status = ventry.status if ventry else None
        v_raw_eps = int(ventry.episodes_watched or 0) if ventry else 0
        v_score = ventry.score if ventry else None

        if v_status == 'visto':
            step_watched_eps = step_eps
            step_completed = True
        elif ep_range:
            if v_raw_eps >= end_ep:
                step_watched_eps = step_eps
                step_completed = True
            elif v_raw_eps >= start_ep:
                step_watched_eps = min(step_eps, max(0, v_raw_eps - start_ep + 1))
                step_completed = False
            else:
                step_watched_eps = 0
                step_completed = False
        else:
            step_watched_eps = min(step_eps, v_raw_eps)
            step_completed = step_watched_eps >= step_eps and step_eps > 0

        total_minutes += step_minutes
        watched_minutes += step_watched_eps * min_per_ep
        total_eps_all += step_eps
        watched_eps_all += step_watched_eps

        if step_completed:
            completed_steps += 1
            completed_mal_ids.add(mid)
        elif current_step_info is None:
            next_ep = min(end_ep, max(start_ep, v_raw_eps + 1)) if ep_range else min(anime_total_eps, v_raw_eps + 1)
            current_step_info = {
                'step_id': it.get('step_id') or str(idx + 1),
                'order': idx + 1,
                'mal_id': mid,
                'title': it.get('title') or f'Anime #{mid}',
                'image_url': it.get('image_url') or (anime_obj.image_url if anime_obj else ''),
                'episodes_range': ep_range,
                'start_ep': start_ep,
                'end_ep': end_ep,
                'anime_total_eps': anime_total_eps,
                'step_eps': step_eps,
                'watched_eps': step_watched_eps,
                'raw_watched_eps': v_raw_eps,
                'next_ep': next_ep,
                'note': it.get('note') or '',
            }

        item_payload = {
            **it,
            'step_id': it.get('step_id') or str(idx + 1),
            'order': idx + 1,
            'type': raw_type,
            'episodes_range': ep_range,
            'anime_episodes': anime_total_eps,
            'step_episodes': step_eps,
            'start_ep': start_ep,
            'end_ep': end_ep,
            'step_hours': step_hours,
            'mal_score': round(mal_score, 2) if mal_score is not None else None,
            'effective_score': round(effective_score, 2) if effective_score is not None else None,
            'viewer_status': v_status,
            'viewer_episodes_watched': step_watched_eps,
            'viewer_raw_episodes_watched': v_raw_eps,
            'viewer_completed': step_completed,
            'viewer_score': v_score,
        }
        if include_analytics:
            item_payload['friends_watched'] = friends_by_mal.get(mid, [])
        enriched_items.append(item_payload)

    avg_score = round(sum(scores_for_avg) / len(scores_for_avg), 2) if scores_for_avg else None
    hours_total = round(total_minutes / 60.0, 1)
    hours_watched = round(watched_minutes / 60.0, 1)
    hours_remaining = round(max(0.0, total_minutes - watched_minutes) / 60.0, 1)
    percent = round((watched_eps_all / total_eps_all) * 100) if total_eps_all > 0 else 0

    return {
        'id': str(guide.id),
        'title': guide.title,
        'description': guide.description or '',
        'visibility': vis,
        'is_public': vis == 'public',
        'is_ordered': bool(guide.is_ordered),
        'items': enriched_items,
        'items_count': len(enriched_items),
        'unique_animes_count': len(mal_ids),
        'avg_score': avg_score,
        'hours_total': hours_total,
        'progress': {
            'percent': percent,
            'completed_steps': completed_steps,
            'total_steps': len(enriched_items),
            'completed_animes': len(completed_mal_ids),
            'total_animes': len(mal_ids),
            'watched_episodes': watched_eps_all,
            'total_episodes': total_eps_all,
            'hours_total': hours_total,
            'hours_watched': hours_watched,
            'hours_remaining': hours_remaining,
            'current_step': current_step_info,
        },
        'is_owner': is_owner,
        'is_saved': is_saved,
        'is_active': is_active,
        'likes_count': len(liked_ids),
        'liked_by_me': liked_by_me,
        'comments_count': len(comments_list),
        'comments': comments_list if include_analytics else [],
        'author': {
            'id': author.id,
            'username': author.username,
            'display_name': (profile.display_name if profile and profile.display_name else author.first_name or author.username),
            'avatar_url': (profile.avatar_url if profile else '') or '',
        },
        'created_at': guide.created_at.isoformat(),
        'updated_at': guide.updated_at.isoformat(),
    }


@api_view(['GET', 'POST'])
@permission_classes([IsAuthenticated])
def user_watch_guides_view(request):
    if request.method == 'GET':
        scope = str(request.query_params.get('scope') or 'mine').strip().lower()
        q = str(request.query_params.get('q') or '').strip().lower()
        sort_by = str(request.query_params.get('sort') or 'recent').strip().lower()
        raw_min_score = request.query_params.get('min_score')
        raw_max_hours = request.query_params.get('max_hours')

        try:
            min_score = float(raw_min_score) if raw_min_score not in (None, '') else None
        except (TypeError, ValueError):
            min_score = None
        try:
            max_hours = float(raw_max_hours) if raw_max_hours not in (None, '') else None
        except (TypeError, ValueError):
            max_hours = None

        saved_entries = list(UserSavedGuide.objects.filter(user=request.user).only('guide_id', 'is_active'))
        saved_map = {se.guide_id: se for se in saved_entries}
        saved_ids = [se.guide_id for se in saved_entries]
        active_ids = [se.guide_id for se in saved_entries if se.is_active]

        qs = UserWatchGuide.objects.select_related('author', 'author__profile')

        if scope == 'active':
            qs = qs.filter(id__in=active_ids)
        elif scope == 'friends':
            friend_ids = _get_friend_ids(request.user.id)
            qs = qs.filter(author_id__in=friend_ids, visibility__in=['friends', 'public'])
        elif scope == 'community':
            qs = qs.filter(visibility='public')
        else:
            # 'mine': guías creadas O guardadas por el usuario
            qs = qs.filter(Q(author=request.user) | Q(id__in=saved_ids)).distinct()

        guides = [
            _serialize_guide(g, request.user, include_analytics=False, saved_map=saved_map)
            for g in qs[:120]
        ]

        # Filtrado de búsqueda por texto (título, descripción, autor o animes incluidos)
        if q:
            filtered = []
            for g in guides:
                haystack_parts = [
                    g.get('title', ''),
                    g.get('description', ''),
                    g.get('author', {}).get('username', ''),
                    g.get('author', {}).get('display_name', ''),
                ] + [str(it.get('title', '')) for it in g.get('items', [])]
                if q in ' '.join(haystack_parts).lower():
                    filtered.append(g)
            guides = filtered

        if min_score is not None:
            guides = [g for g in guides if (g.get('avg_score') or 0) >= min_score]
        if max_hours is not None:
            guides = [g for g in guides if (g.get('hours_total') or 0) <= max_hours]

        if sort_by == 'likes':
            guides.sort(key=lambda g: (-(g.get('likes_count') or 0), g.get('updated_at', '')), reverse=False)
            guides.sort(key=lambda g: (g.get('likes_count') or 0, g.get('updated_at', '')), reverse=True)
        elif sort_by == 'score':
            guides.sort(key=lambda g: (g.get('avg_score') or 0, g.get('likes_count') or 0), reverse=True)
        elif sort_by == 'short':
            guides.sort(key=lambda g: (g.get('hours_total') or 9999, -(g.get('avg_score') or 0)))
        elif scope == 'mine':
            # En Mis Guías: primero las activas en Agenda, luego por última actualización
            guides.sort(key=lambda g: (1 if g.get('is_active') else 0, g.get('updated_at', '')), reverse=True)

        return Response({'count': len(guides), 'guides': guides[:80]})

    data = request.data or {}
    title = str(data.get('title') or '').strip()[:140]
    if not title:
        return Response({'error': 'El título de la guía es obligatorio.'}, status=status.HTTP_400_BAD_REQUEST)

    description = str(data.get('description') or '').strip()[:600]
    visibility = _normalize_visibility(data.get('visibility'), data.get('is_public'))
    is_ordered = bool(data.get('is_ordered', True))
    items = _sanitize_guide_items(data.get('items'), request.user)
    if len(items) == 0:
        return Response({'error': 'Agrega al menos 1 anime de tu lista a la colección.'}, status=status.HTTP_400_BAD_REQUEST)

    guide = UserWatchGuide.objects.create(
        author=request.user,
        title=title,
        description=description,
        visibility=visibility,
        is_public=(visibility == 'public'),
        is_ordered=is_ordered,
        items=items,
    )
    return Response({'guide': _serialize_guide(guide, request.user, include_analytics=True)}, status=status.HTTP_201_CREATED)


@api_view(['GET', 'PATCH', 'DELETE'])
@permission_classes([AllowAny])
def user_watch_guide_detail_view(request, guide_id):
    guide = UserWatchGuide.objects.select_related('author', 'author__profile').filter(id=guide_id).first()
    if not guide:
        return Response({'error': 'Guía no encontrada.'}, status=status.HTTP_404_NOT_FOUND)

    is_auth = bool(request.user and request.user.is_authenticated)
    is_owner = is_auth and request.user.id == guide.author_id
    vis = guide.visibility if guide.visibility in VALID_VISIBILITIES else ('public' if guide.is_public else 'private')
    shared_ids = guide.shared_with_ids if isinstance(guide.shared_with_ids, list) else []

    if request.method == 'GET':
        can_view = (
            is_owner
            or vis == 'public'
            or (is_auth and request.user.id in shared_ids)
            or (is_auth and vis == 'friends' and _are_friends(request.user.id, guide.author_id))
        )
        if not can_view:
            return Response({'error': 'No tienes permiso para ver esta guía.'}, status=status.HTTP_403_FORBIDDEN)
        return Response({'guide': _serialize_guide(guide, request.user, include_analytics=True)})

    if not is_owner:
        return Response({'error': 'Solo el creador puede modificar o eliminar esta guía.'}, status=status.HTTP_403_FORBIDDEN)

    if request.method == 'DELETE':
        guide.delete()
        return Response({'status': 'deleted'})

    data = request.data or {}
    if 'title' in data and data['title'] is not None:
        new_title = str(data['title']).strip()[:140]
        if not new_title:
            return Response({'error': 'El título no puede quedar vacío.'}, status=status.HTTP_400_BAD_REQUEST)
        guide.title = new_title

    if 'description' in data and data['description'] is not None:
        guide.description = str(data['description']).strip()[:600]

    if 'visibility' in data or 'is_public' in data:
        vis = _normalize_visibility(data.get('visibility'), data.get('is_public'))
        guide.visibility = vis
        guide.is_public = (vis == 'public')

    if 'is_ordered' in data:
        guide.is_ordered = bool(data.get('is_ordered'))

    if 'items' in data:
        cleaned = _sanitize_guide_items(data.get('items'), request.user)
        if len(cleaned) == 0:
            return Response({'error': 'La guía debe contener al menos 1 anime.'}, status=status.HTTP_400_BAD_REQUEST)
        guide.items = cleaned

    guide.save()
    return Response({'guide': _serialize_guide(guide, request.user, include_analytics=True)})


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def user_watch_guide_recommend_view(request, guide_id):
    guide = UserWatchGuide.objects.select_related('author', 'author__profile').filter(id=guide_id).first()
    if not guide:
        return Response({'error': 'Guía no encontrada.'}, status=status.HTTP_404_NOT_FOUND)

    is_owner = request.user.id == guide.author_id
    vis = guide.visibility if guide.visibility in VALID_VISIBILITIES else ('public' if guide.is_public else 'private')
    if not is_owner and vis == 'private':
        return Response({'error': 'No puedes recomendar una guía privada que no es tuya.'}, status=status.HTTP_403_FORBIDDEN)

    data = request.data or {}
    raw_ids = data.get('recipient_ids') or []
    if not isinstance(raw_ids, list) or len(raw_ids) == 0:
        return Response({'error': 'Selecciona al menos un usuario destinatario.'}, status=status.HTTP_400_BAD_REQUEST)

    target_ids: list[int] = []
    for rid in raw_ids[:25]:
        try:
            ival = int(rid)
            if ival > 0 and ival != request.user.id and ival not in target_ids:
                target_ids.append(ival)
        except (TypeError, ValueError):
            continue

    recipients = list(User.objects.filter(id__in=target_ids, is_active=True))
    if not recipients:
        return Response({'error': 'No se encontraron usuarios válidos para recomendar.'}, status=status.HTTP_404_NOT_FOUND)

    message = str(data.get('message') or '').strip()[:260]
    sender_prof = getattr(request.user, 'profile', None)
    sender_display = (sender_prof and sender_prof.display_name) or request.user.first_name or request.user.username
    sender_avatar = (sender_prof and sender_prof.avatar_url) or ''
    first_poster = ''
    if isinstance(guide.items, list) and guide.items:
        first_poster = str(guide.items[0].get('image_url') or '')

    shared_ids = set(guide.shared_with_ids if isinstance(guide.shared_with_ids, list) else [])
    sent_to: list[str] = []

    for target_user in recipients:
        target_profile, _ = Profile.objects.get_or_create(
            user=target_user,
            defaults={'display_name': target_user.first_name or target_user.username},
        )
        target_prefs, _ = UserPreferences.objects.get_or_create(profile=target_profile)
        ps = dict(target_prefs.privacy_settings) if isinstance(target_prefs.privacy_settings, dict) else {}
        notifs = list(ps.get('notifications', [])) if isinstance(ps.get('notifications'), list) else []

        notifs.insert(0, {
            'id': str(uuid.uuid4()),
            'type': 'guide_recommendation',
            'from_username': request.user.username,
            'from_display_name': sender_display,
            'from_avatar': sender_avatar,
            'guide_id': str(guide.id),
            'guide_title': guide.title,
            'anime_title': f'Colección: {guide.title}',
            'anime_poster': first_poster,
            'url': f'/colecciones/{guide.id}',
            'message': message or f'Te recomiendo mi colección "{guide.title}" ({len(guide.items or [])} animes).',
            'created_at': timezone.now().isoformat(),
            'read': False,
        })
        ps['notifications'] = notifs[:40]
        target_prefs.privacy_settings = ps
        target_prefs.save(update_fields=['privacy_settings'])

        shared_ids.add(target_user.id)
        sent_to.append(target_user.username)

    guide.shared_with_ids = list(shared_ids)
    guide.save(update_fields=['shared_with_ids'])

    return Response({
        'success': True,
        'sent_count': len(sent_to),
        'sent_to': sent_to,
        'message': f'Colección recomendada a {len(sent_to)} {"usuario" if len(sent_to) == 1 else "usuarios"}.',
    }, status=status.HTTP_201_CREATED)


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def user_watch_guide_like_view(request, guide_id):
    guide = UserWatchGuide.objects.filter(id=guide_id).first()
    if not guide:
        return Response({'error': 'Guía no encontrada.'}, status=status.HTTP_404_NOT_FOUND)
    if not _can_view_guide(guide, request.user):
        return Response({'error': 'No tienes permiso para interactuar con esta guía.'}, status=status.HTTP_403_FORBIDDEN)

    liked_ids = list(guide.liked_by_ids) if isinstance(guide.liked_by_ids, list) else []
    if request.user.id in liked_ids:
        liked_ids = [uid for uid in liked_ids if uid != request.user.id]
        liked = False
    else:
        liked_ids.append(request.user.id)
        liked = True

    guide.liked_by_ids = liked_ids
    guide.save(update_fields=['liked_by_ids'])
    return Response({'liked': liked, 'likes_count': len(liked_ids)})


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def user_watch_guide_comments_view(request, guide_id):
    guide = UserWatchGuide.objects.filter(id=guide_id).first()
    if not guide:
        return Response({'error': 'Guía no encontrada.'}, status=status.HTTP_404_NOT_FOUND)
    if not _can_view_guide(guide, request.user):
        return Response({'error': 'No tienes permiso para comentar esta guía.'}, status=status.HTTP_403_FORBIDDEN)

    text = str((request.data or {}).get('text') or '').strip()[:500]
    if not text:
        return Response({'error': 'Escribe un comentario antes de publicar.'}, status=status.HTTP_400_BAD_REQUEST)

    prof = getattr(request.user, 'profile', None)
    if prof is None:
        prof = Profile.objects.filter(user=request.user).first()

    comment = {
        'id': uuid.uuid4().hex[:12],
        'user_id': request.user.id,
        'username': request.user.username,
        'display_name': (prof.display_name if prof and prof.display_name else request.user.first_name or request.user.username),
        'avatar_url': (prof.avatar_url if prof else '') or '',
        'text': text,
        'created_at': timezone.now().isoformat(),
    }

    comments_list = list(guide.comments) if isinstance(guide.comments, list) else []
    comments_list.insert(0, comment)
    guide.comments = comments_list[:200]
    guide.save(update_fields=['comments'])

    return Response({
        'comment': comment,
        'comments': guide.comments,
        'comments_count': len(guide.comments),
    }, status=status.HTTP_201_CREATED)


@api_view(['DELETE'])
@permission_classes([IsAuthenticated])
def user_watch_guide_comment_delete_view(request, guide_id, comment_id):
    guide = UserWatchGuide.objects.filter(id=guide_id).first()
    if not guide:
        return Response({'error': 'Guía no encontrada.'}, status=status.HTTP_404_NOT_FOUND)

    comments_list = list(guide.comments) if isinstance(guide.comments, list) else []
    target = next((c for c in comments_list if str(c.get('id')) == str(comment_id)), None)
    if not target:
        return Response({'error': 'Comentario no encontrado.'}, status=status.HTTP_404_NOT_FOUND)

    if target.get('user_id') != request.user.id and guide.author_id != request.user.id:
        return Response({'error': 'Solo puedes eliminar tus propios comentarios.'}, status=status.HTTP_403_FORBIDDEN)

    comments_list = [c for c in comments_list if str(c.get('id')) != str(comment_id)]
    guide.comments = comments_list
    guide.save(update_fields=['comments'])
    return Response({'comments': comments_list, 'comments_count': len(comments_list)})


def _add_guide_animes_to_user_list(user, guide: UserWatchGuide) -> tuple[int, int]:
    """
    Agrega a Mi Lista del usuario (en estado 'pendiente') todos los animes
    de la colección que aún no tenga guardados, sin sobrescribir los existentes.
    Retorna (added_count, already_in_list_count).
    """
    raw_items = guide.items if isinstance(guide.items, list) else []
    mal_ids: list[int] = []
    seen: set[int] = set()
    for it in raw_items:
        try:
            mid = int(it.get('mal_id'))
        except (TypeError, ValueError):
            continue
        if mid > 0 and mid not in seen:
            seen.add(mid)
            mal_ids.append(mid)

    if not mal_ids:
        return 0, 0

    existing_mal_ids = set(
        UserAnimeEntry.objects.filter(user=user, anime__mal_id__in=mal_ids)
        .values_list('anime__mal_id', flat=True)
    )
    missing_mal_ids = [mid for mid in mal_ids if mid not in existing_mal_ids]
    if not missing_mal_ids:
        return 0, len(existing_mal_ids)

    valid_mal_ids = list(
        Anime.objects.filter(mal_id__in=missing_mal_ids).values_list('mal_id', flat=True)
    )
    if not valid_mal_ids:
        return 0, len(existing_mal_ids)

    new_entries = [
        UserAnimeEntry(
            user=user,
            anime_id=mid,
            status='pendiente',
            episodes_watched=0,
        )
        for mid in valid_mal_ids
    ]
    UserAnimeEntry.objects.bulk_create(new_entries, ignore_conflicts=True)
    return len(new_entries), len(existing_mal_ids)


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def user_watch_guide_save_view(request, guide_id):
    guide = UserWatchGuide.objects.filter(id=guide_id).first()
    if not guide:
        return Response({'error': 'Guía no encontrada.'}, status=status.HTTP_404_NOT_FOUND)
    if not _can_view_guide(guide, request.user):
        return Response({'error': 'No tienes permiso para guardar esta guía.'}, status=status.HTTP_403_FORBIDDEN)

    existing = UserSavedGuide.objects.filter(user=request.user, guide=guide).first()
    if existing:
        existing.delete()
        return Response({
            'saved': False,
            'is_active': False,
            'added_to_list_count': 0,
            'already_in_list_count': 0,
        })

    UserSavedGuide.objects.create(user=request.user, guide=guide, is_active=False)
    added_count, already_count = _add_guide_animes_to_user_list(request.user, guide)
    return Response(
        {
            'saved': True,
            'is_active': False,
            'added_to_list_count': added_count,
            'already_in_list_count': already_count,
        },
        status=status.HTTP_201_CREATED,
    )


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def user_watch_guide_activate_view(request, guide_id):
    guide = UserWatchGuide.objects.filter(id=guide_id).first()
    if not guide:
        return Response({'error': 'Guía no encontrada.'}, status=status.HTTP_404_NOT_FOUND)
    if not _can_view_guide(guide, request.user):
        return Response({'error': 'No tienes permiso para activar esta guía.'}, status=status.HTTP_403_FORBIDDEN)

    entry, created = UserSavedGuide.objects.get_or_create(
        user=request.user,
        guide=guide,
        defaults={'is_active': True},
    )
    added_count = 0
    if created:
        added_count, _ = _add_guide_animes_to_user_list(request.user, guide)
    else:
        entry.is_active = not entry.is_active
        entry.save(update_fields=['is_active', 'updated_at'])

    return Response({
        'saved': True,
        'is_active': entry.is_active,
        'added_to_list_count': added_count,
    })
