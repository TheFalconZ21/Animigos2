from datetime import timedelta
import time
import uuid
from django.contrib.auth.models import User
from django.db.models import Q
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response

from animes.models import Anime
from mangas.models import Manga
from mangas.services import resolve_manga_primary_title
from .models import (
    Friendship,
    Profile,
    SocialPost,
    UserAnimeEntry,
    UserAnimeFolder,
    UserMangaEntry,
    UserMangaFolder,
    UserPreferences,
)


def _format_relative_es(dt) -> str:
    if not dt:
        return 'Ahora mismo'
    diff = max(0, int((timezone.now() - dt).total_seconds()))
    if diff < 60:
        return 'Ahora mismo'
    mins = diff // 60
    if mins < 60:
        return f'Hace {mins} min'
    hours = mins // 60
    if hours < 24:
        return f'Hace {hours} h'
    days = hours // 24
    if days == 1:
        return 'Ayer'
    if days < 30:
        return f'Hace {days} días'
    months = days // 30
    return f'Hace {months} mes' if months == 1 else f'Hace {months} meses'


def _build_author_dict(user: User) -> dict:
    profile = getattr(user, 'profile', None)
    return {
        'id': str(user.id),
        'nombre': (profile.display_name if profile and profile.display_name else '') or user.first_name or user.username,
        'usuario': user.username,
        'avatarUrl': (profile.avatar_url if profile and profile.avatar_url else ''),
    }


def _get_friend_ids(user: User) -> set[int]:
    """Devuelve los IDs de amigos del usuario considerando filas bidireccionales en Friendship."""
    if not user or not user.is_authenticated:
        return set()
    rows = Friendship.objects.filter(Q(user=user) | Q(friend=user)).values_list('user_id', 'friend_id')
    ids: set[int] = set()
    for uid, fid in rows:
        if uid != user.id:
            ids.add(uid)
        if fid != user.id:
            ids.add(fid)
    return ids


def _serialize_social_post(post: SocialPost, current_user: User | None) -> dict:
    uid_str = str(current_user.id) if (current_user and current_user.is_authenticated) else None
    liked_by = post.liked_by if isinstance(post.liked_by, list) else []
    poll_votes = post.poll_votes if isinstance(post.poll_votes, dict) else {}
    payload = dict(post.payload) if isinstance(post.payload, dict) else {}
    replies = list(post.replies) if isinstance(post.replies, list) else []

    data = {
        'id': post.id,
        'tipo': post.post_type,
        'autor': _build_author_dict(post.author),
        'creadoHace': _format_relative_es(post.created_at),
        'created_at_ts': int(post.created_at.timestamp()) if post.created_at else int(time.time()),
        'agradecimientos': len(liked_by),
        'agradecidoPorMi': bool(uid_str and uid_str in [str(x) for x in liked_by]),
        'respuestas': replies,
    }

    if post.post_type in ('recomendacion_directa', 'recomendacion_general'):
        rec = dict(payload.get('recomendacion') or {})
        rec['paraMi'] = bool(
            post.post_type == 'recomendacion_directa'
            and current_user
            and current_user.is_authenticated
            and post.recipient_id == current_user.id
        )
        data['recomendacion'] = rec
    elif post.post_type in ('busco_anime', 'busco_manga'):
        data['busqueda'] = payload.get('busqueda') or {}
    elif post.post_type == 'encuesta':
        enc = dict(payload.get('encuesta') or {})
        opciones = [dict(o) for o in (enc.get('opciones') or [])]
        # Recalcular conteo real de votos desde poll_votes + votos base si existían
        vote_counts: dict[str, int] = {}
        for _, voted_opt in poll_votes.items():
            vote_counts[str(voted_opt)] = vote_counts.get(str(voted_opt), 0) + 1
        for o in opciones:
            oid = str(o.get('id') or '')
            if poll_votes:
                o['votos'] = vote_counts.get(oid, 0)
            else:
                o['votos'] = int(o.get('votos') or 0)
        enc['opciones'] = opciones
        enc['miVoto'] = poll_votes.get(uid_str) if uid_str else None
        data['encuesta'] = enc
    elif post.post_type == 'invitacion_sala':
        data['invitacion'] = payload.get('invitacion') or {}
    elif post.post_type == 'hito':
        data['hito'] = payload.get('hito') or {}
    elif post.post_type == 'coleccion':
        col = dict(payload.get('coleccion') or {})
        importado_por = [str(x) for x in (col.get('importadoPor') or [])]
        col['importaciones'] = len(importado_por)
        col['importadoPorMi'] = bool(uid_str and uid_str in importado_por)
        data['coleccion'] = col
    elif post.post_type == 'meta_amigos':
        meta = dict(payload.get('meta') or {})
        participantes = list(meta.get('participantes') or [])
        mi_participacion = None
        if uid_str:
            for p in participantes:
                if str((p.get('usuario') or {}).get('id') or '') == uid_str:
                    mi_participacion = p
                    break
        meta['participantes'] = participantes
        meta['miProgreso'] = int(mi_participacion.get('progreso') or 0) if mi_participacion else 0
        meta['unidoPorMi'] = bool(mi_participacion)
        data['meta'] = meta

    return data


@api_view(['GET', 'POST'])
@permission_classes([AllowAny])
def social_feed_view(request):
    """
    GET: Devuelve las publicaciones del Tablón Social compartidas en BD.
         - Por defecto (`?scope=friends`), para usuarios autenticados muestra actividad
           de sus amigos y propias (más recomendaciones directas recibidas).
         - Con `?scope=all` muestra el feed comunitario público (excluyendo recomendaciones directas ajenas).
    POST: Crea una nueva publicación (o sincroniza publicaciones locales previas del usuario).
    """
    if request.method == 'GET':
        scope = (request.query_params.get('scope') or 'friends').strip().lower()
        qs = SocialPost.objects.select_related('author', 'author__profile', 'recipient')

        if request.user and request.user.is_authenticated:
            if scope == 'all':
                qs = qs.filter(
                    ~Q(post_type='recomendacion_directa')
                    | Q(author=request.user)
                    | Q(recipient=request.user)
                )
            else:
                friend_ids = _get_friend_ids(request.user)
                allowed_authors = friend_ids | {request.user.id}
                qs = qs.filter(
                    Q(author_id__in=allowed_authors) | Q(recipient=request.user)
                ).filter(
                    ~Q(post_type='recomendacion_directa')
                    | Q(author=request.user)
                    | Q(recipient=request.user)
                )
        else:
            qs = qs.exclude(post_type='recomendacion_directa')

        posts = list(qs.order_by('-created_at')[:80])
        serialized = [_serialize_social_post(p, request.user) for p in posts]
        return Response({
            'scope': 'all' if (scope == 'all' or not (request.user and request.user.is_authenticated)) else 'friends',
            'results': serialized,
        })

    # POST requiere usuario autenticado
    if not request.user or not request.user.is_authenticated:
        return Response({'error': 'Debes iniciar sesión para publicar en El Tablón.'}, status=status.HTTP_401_UNAUTHORIZED)

    body = request.data or {}
    post_type = str(body.get('tipo') or 'recomendacion_general').strip()
    valid_types = {choice[0] for choice in SocialPost.POST_TYPE_CHOICES}
    if post_type not in valid_types:
        post_type = 'recomendacion_general'

    client_id = str(body.get('id') or '').strip()[:64]
    post_id = client_id if client_id else f"act-{int(time.time() * 1000)}-{uuid.uuid4().hex[:6]}"

    # Si ya existe (por sincronización de localStorage), devolverlo sin duplicar
    existing = SocialPost.objects.filter(id=post_id).first()
    if existing:
        return Response(_serialize_social_post(existing, request.user), status=status.HTTP_200_OK)

    recipient_user = None
    destinatario_raw = str(body.get('destinatarioId') or '').strip().lstrip('@')
    if destinatario_raw:
        recipient_user = User.objects.filter(username__iexact=destinatario_raw).first()

    payload = {}
    if post_type in ('recomendacion_directa', 'recomendacion_general'):
        payload['recomendacion'] = body.get('recomendacion') or {}
    elif post_type in ('busco_anime', 'busco_manga'):
        payload['busqueda'] = body.get('busqueda') or {}
    elif post_type == 'encuesta':
        payload['encuesta'] = body.get('encuesta') or {}
    elif post_type == 'invitacion_sala':
        payload['invitacion'] = body.get('invitacion') or {}
    elif post_type == 'hito':
        payload['hito'] = body.get('hito') or {}
    elif post_type == 'coleccion':
        col = dict(body.get('coleccion') or {})
        col.setdefault('importadoPor', [])
        payload['coleccion'] = col
    elif post_type == 'meta_amigos':
        meta = dict(body.get('meta') or {})
        meta_obj = max(1, int(meta.get('meta') or 1))
        meta['meta'] = meta_obj
        inicial = max(0, min(meta_obj, int(meta.get('progresoInicial') or 0)))
        meta.pop('progresoInicial', None)
        meta['participantes'] = [
            {
                'usuario': _build_author_dict(request.user),
                'progreso': inicial,
                'meta': meta_obj,
                'completado': inicial >= meta_obj,
                'actualizadoAt': timezone.now().isoformat(),
            }
        ]
        payload['meta'] = meta

    initial_votes = {}
    if post_type == 'encuesta':
        enc = payload.get('encuesta') or {}
        if enc.get('miVoto'):
            initial_votes[str(request.user.id)] = str(enc['miVoto'])

    post = SocialPost.objects.create(
        id=post_id,
        author=request.user,
        recipient=recipient_user,
        post_type=post_type,
        payload=payload,
        liked_by=[str(request.user.id)] if body.get('agradecidoPorMi') else [],
        poll_votes=initial_votes,
        replies=body.get('respuestas') if isinstance(body.get('respuestas'), list) else [],
    )

    # Si esta recomendación responde a un post "busco_anime" o "busco_manga" (respuestaAId), anexarla al post padre
    respuesta_a_id = str(body.get('respuestaAId') or '').strip()
    if respuesta_a_id and post_type in ('recomendacion_directa', 'recomendacion_general'):
        parent = SocialPost.objects.filter(id=respuesta_a_id).first()
        if parent:
            rec_data = payload.get('recomendacion') or {}
            parent_replies = list(parent.replies) if isinstance(parent.replies, list) else []
            nueva_resp = {
                'id': f"resp-{int(time.time() * 1000)}-{uuid.uuid4().hex[:5]}",
                'autor': _build_author_dict(request.user),
                'nota': rec_data.get('nota') or '',
                'anime': rec_data.get('anime'),
                'manga': rec_data.get('manga'),
                'creadoHace': 'Ahora mismo',
            }
            parent.replies = [nueva_resp, *parent_replies]
            parent.save(update_fields=['replies'])

    # Si tiene destinatario directo, despachar también notificación a su bandeja si no se envió aún
    if recipient_user and recipient_user.id != request.user.id and post_type == 'recomendacion_directa':
        try:
            rec_data = payload.get('recomendacion') or {}
            media_obj = rec_data.get('manga') or rec_data.get('anime') or {}
            target_prof, _ = Profile.objects.get_or_create(user=recipient_user)
            target_prefs, _ = UserPreferences.objects.get_or_create(profile=target_prof)
            ps = dict(target_prefs.privacy_settings) if isinstance(target_prefs.privacy_settings, dict) else {}
            notifs = list(ps.get('notifications', [])) if isinstance(ps.get('notifications'), list) else []
            sender_info = _build_author_dict(request.user)
            notifs.insert(0, {
                'id': str(uuid.uuid4()),
                'type': 'anime_recommendation',
                'from_username': sender_info['usuario'],
                'from_display_name': sender_info['nombre'],
                'from_avatar': sender_info['avatarUrl'],
                'anime_id': media_obj.get('malId') or media_obj.get('anilistId'),
                'anime_title': media_obj.get('titulo') or 'Obra',
                'anime_poster': media_obj.get('imagenUrl') or '',
                'message': rec_data.get('nota') or '¡Te recomiendo esta obra!',
                'created_at': timezone.now().isoformat(),
                'read': False,
            })
            ps['notifications'] = notifs[:60]
            target_prefs.privacy_settings = ps
            target_prefs.save(update_fields=['privacy_settings', 'updated_at'])
        except Exception:
            pass

    return Response(_serialize_social_post(post, request.user), status=status.HTTP_201_CREATED)


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def friends_currently_active_view(request):
    """
    Devuelve qué están viendo (`status='viendo'`) y leyendo (`status='leyendo'`)
    actualmente los amigos del usuario autenticado, ordenado por última actualización.
    """
    friend_ids = _get_friend_ids(request.user)
    if not friend_ids:
        return Response({'items': [], 'friends_count': 0})

    anime_entries = (
        UserAnimeEntry.objects.filter(user_id__in=friend_ids, status='viendo')
        .select_related('user', 'user__profile', 'anime')
        .order_by('-updated_at')[:30]
    )
    manga_entries = (
        UserMangaEntry.objects.filter(user_id__in=friend_ids, status='leyendo')
        .select_related('user', 'user__profile', 'manga')
        .order_by('-updated_at')[:30]
    )

    items: list[dict] = []
    for entry in anime_entries:
        a = entry.anime
        items.append({
            'id': f'anime-{entry.id}',
            'mediaKind': 'anime',
            'mediaId': a.mal_id,
            'title': a.title,
            'imageUrl': a.image_url or '',
            'progress': entry.episodes_watched or 0,
            'total': a.episodes or None,
            'unitLabel': 'ep',
            'score': entry.score,
            'updatedAt': entry.updated_at.isoformat() if entry.updated_at else None,
            '_sort_ts': entry.updated_at.timestamp() if entry.updated_at else 0.0,
            'creadoHace': _format_relative_es(entry.updated_at),
            'user': _build_author_dict(entry.user),
        })

    for entry in manga_entries:
        m = entry.manga
        is_novel = (m.format or '').upper() == 'NOVEL'
        items.append({
            'id': f'manga-{entry.id}',
            'mediaKind': 'novel' if is_novel else 'manga',
            'mediaId': m.anilist_id or m.id,
            'internalId': m.id,
            'title': resolve_manga_primary_title(
                m.title,
                m.title_english,
                m.title_native,
                m.country_of_origin,
                m.synonyms,
            ),
            'imageUrl': m.image_url or '',
            'progress': entry.chapters_read or 0,
            'total': m.chapters or None,
            'unitLabel': 'cap',
            'score': entry.score,
            'updatedAt': entry.updated_at.isoformat() if entry.updated_at else None,
            '_sort_ts': entry.updated_at.timestamp() if entry.updated_at else 0.0,
            'creadoHace': _format_relative_es(entry.updated_at),
            'user': _build_author_dict(entry.user),
        })

    items.sort(key=lambda x: x['_sort_ts'], reverse=True)
    for item in items:
        item.pop('_sort_ts', None)

    return Response({
        'friends_count': len(friend_ids),
        'items': items[:40],
    })


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def friends_weekly_animigos_view(request):
    """
    Vista 'Animigos' del Tablón Social:
    Agrupa los animes actualizados por los amigos del usuario en los últimos 7 días,
    ordenados desde los animes que más amigos actualizaron recientemente hasta los que menos.
    """
    friend_ids = _get_friend_ids(request.user)
    if not friend_ids:
        return Response({'friends_count': 0, 'window_days': 7, 'items': []})

    since = timezone.now() - timedelta(days=7)
    entries = (
        UserAnimeEntry.objects.filter(user_id__in=friend_ids, updated_at__gte=since)
        .select_related('user', 'user__profile', 'anime')
        .order_by('-updated_at')[:400]
    )

    grouped: dict[int, dict] = {}
    for entry in entries:
        a = entry.anime
        if not a:
            continue
        mid = int(a.mal_id)
        if mid not in grouped:
            grouped[mid] = {
                'mal_id': mid,
                'title': a.title,
                'image_url': a.image_url or '',
                'synopsis': (a.synopsis_es or a.synopsis or '').strip(),
                'type': a.type or 'TV',
                'episodes': a.episodes,
                'score': float(a.score) if a.score else None,
                'season_year': a.season_year,
                'latest_ts': entry.updated_at.timestamp() if entry.updated_at else 0.0,
                'latest_relative': _format_relative_es(entry.updated_at),
                'friends': [],
                '_seen_users': set(),
            }
        bucket = grouped[mid]
        if entry.user_id in bucket['_seen_users']:
            continue
        bucket['_seen_users'].add(entry.user_id)
        author_dict = _build_author_dict(entry.user)
        bucket['friends'].append({
            'user_id': entry.user_id,
            'username': author_dict['usuario'],
            'display_name': author_dict['nombre'],
            'avatar_url': author_dict['avatarUrl'],
            'status': entry.status,
            'episodes_watched': int(entry.episodes_watched or 0),
            'score': entry.score,
            'updated_relative': _format_relative_es(entry.updated_at),
        })

    items: list[dict] = []
    for bucket in grouped.values():
        bucket.pop('_seen_users', None)
        bucket['friends_count'] = len(bucket['friends'])
        items.append(bucket)

    items.sort(key=lambda x: (x['friends_count'], x['latest_ts']), reverse=True)
    for item in items:
        item.pop('latest_ts', None)

    return Response({
        'friends_count': len(friend_ids),
        'window_days': 7,
        'items': items[:60],
    })


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def social_post_import_collection_view(request, post_id: str):
    """
    Importa una colección curada (`tipo='coleccion'`) en la Mi Lista del usuario
    como una carpeta (UserAnimeFolder o UserMangaFolder) sin degradar entradas existentes.
    """
    post = SocialPost.objects.select_related('author', 'author__profile').filter(
        id=post_id, post_type='coleccion'
    ).first()
    if not post:
        return Response({'error': 'Colección no encontrada.'}, status=status.HTTP_404_NOT_FOUND)

    payload = dict(post.payload) if isinstance(post.payload, dict) else {}
    col = dict(payload.get('coleccion') or {})
    folder_name = str(col.get('titulo') or 'Colección compartida').strip()[:120]
    media_kind = str(col.get('mediaKind') or 'anime').strip().lower()
    raw_items = col.get('items') if isinstance(col.get('items'), list) else []

    imported_count = 0
    already_count = 0

    if media_kind in ('manga', 'novel'):
        folder, _ = UserMangaFolder.objects.get_or_create(user=request.user, name=folder_name)
        for item in raw_items:
            if not isinstance(item, dict):
                continue
            mid = item.get('anilistId') or item.get('mediaId') or item.get('malId')
            if not mid:
                continue
            manga = Manga.objects.filter(anilist_id=mid).first() or Manga.objects.filter(id=mid).first()
            if not manga:
                continue
            existing = UserMangaEntry.objects.filter(user=request.user, manga=manga).first()
            if existing:
                if existing.folder_id is None:
                    existing.folder = folder
                    existing.save(update_fields=['folder', 'updated_at'])
                already_count += 1
            else:
                UserMangaEntry.objects.create(
                    user=request.user,
                    manga=manga,
                    status='pendiente',
                    folder=folder,
                )
                imported_count += 1
    else:
        folder, _ = UserAnimeFolder.objects.get_or_create(user=request.user, name=folder_name)
        for item in raw_items:
            if not isinstance(item, dict):
                continue
            mal_id = item.get('malId') or item.get('mediaId')
            if not mal_id:
                continue
            anime = Anime.objects.filter(mal_id=mal_id).first()
            if not anime:
                continue
            existing = UserAnimeEntry.objects.filter(user=request.user, anime=anime).first()
            if existing:
                if existing.folder_id is None:
                    existing.folder = folder
                    existing.save(update_fields=['folder', 'updated_at'])
                already_count += 1
            else:
                UserAnimeEntry.objects.create(
                    user=request.user,
                    anime=anime,
                    status='pendiente',
                    folder=folder,
                )
                imported_count += 1

    importado_por = [str(x) for x in (col.get('importadoPor') or [])]
    uid_str = str(request.user.id)
    if uid_str not in importado_por:
        importado_por.append(uid_str)
    col['importadoPor'] = importado_por
    payload['coleccion'] = col
    post.payload = payload
    post.save(update_fields=['payload'])

    return Response({
        'post': _serialize_social_post(post, request.user),
        'importedCount': imported_count,
        'alreadyCount': already_count,
        'folderName': folder_name,
    })


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def social_post_goal_progress_view(request, post_id: str):
    """
    Permite unirse o actualizar el progreso de un usuario en una meta grupal (`tipo='meta_amigos'`).
    """
    post = SocialPost.objects.select_related('author', 'author__profile').filter(
        id=post_id, post_type='meta_amigos'
    ).first()
    if not post:
        return Response({'error': 'Meta no encontrada.'}, status=status.HTTP_404_NOT_FOUND)

    payload = dict(post.payload) if isinstance(post.payload, dict) else {}
    meta = dict(payload.get('meta') or {})
    target = max(1, int(meta.get('meta') or 1))
    body = request.data or {}

    participantes = [dict(p) for p in (meta.get('participantes') or []) if isinstance(p, dict)]
    uid_str = str(request.user.id)
    found_idx = None
    for idx, p in enumerate(participantes):
        if str((p.get('usuario') or {}).get('id') or '') == uid_str:
            found_idx = idx
            break

    current_prog = int(participantes[found_idx].get('progreso') or 0) if found_idx is not None else 0
    if 'delta' in body and body.get('delta') is not None:
        try:
            new_prog = current_prog + int(body.get('delta'))
        except (TypeError, ValueError):
            new_prog = current_prog
    elif 'progreso' in body and body.get('progreso') is not None:
        try:
            new_prog = int(body.get('progreso'))
        except (TypeError, ValueError):
            new_prog = current_prog
    else:
        new_prog = current_prog

    new_prog = max(0, min(target, new_prog))
    updated_entry = {
        'usuario': _build_author_dict(request.user),
        'progreso': new_prog,
        'meta': target,
        'completado': new_prog >= target,
        'actualizadoAt': timezone.now().isoformat(),
    }

    if found_idx is not None:
        participantes[found_idx] = updated_entry
    else:
        participantes.append(updated_entry)

    meta['participantes'] = participantes
    payload['meta'] = meta
    post.payload = payload
    post.save(update_fields=['payload'])

    return Response(_serialize_social_post(post, request.user))


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def social_post_vote_view(request, post_id: str):
    """Registra el voto de un usuario en una encuesta del Tablón Social en PostgreSQL."""
    post = SocialPost.objects.select_related('author', 'author__profile').filter(id=post_id, post_type='encuesta').first()
    if not post:
        return Response({'error': 'Encuesta no encontrada.'}, status=status.HTTP_404_NOT_FOUND)

    opcion_id = str((request.data or {}).get('opcionId') or '').strip()
    if not opcion_id:
        return Response({'error': 'Opción requerida.'}, status=status.HTTP_400_BAD_REQUEST)

    votes = dict(post.poll_votes) if isinstance(post.poll_votes, dict) else {}
    uid_str = str(request.user.id)
    votes[uid_str] = opcion_id
    post.poll_votes = votes
    post.save(update_fields=['poll_votes'])

    return Response(_serialize_social_post(post, request.user))


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def social_post_thank_view(request, post_id: str):
    """Alterna el agradecimiento/like de un usuario sobre una publicación del Tablón Social."""
    post = SocialPost.objects.select_related('author', 'author__profile').filter(id=post_id).first()
    if not post:
        return Response({'error': 'Publicación no encontrada.'}, status=status.HTTP_404_NOT_FOUND)

    liked = [str(x) for x in (post.liked_by if isinstance(post.liked_by, list) else [])]
    uid_str = str(request.user.id)
    if uid_str in liked:
        liked = [x for x in liked if x != uid_str]
    else:
        liked.append(uid_str)
    post.liked_by = liked
    post.save(update_fields=['liked_by'])

    return Response(_serialize_social_post(post, request.user))
