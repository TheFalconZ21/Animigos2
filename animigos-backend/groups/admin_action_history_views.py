import uuid
from datetime import datetime
from django.contrib.auth.models import User
from django.db.models import Q
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAdminUser
from rest_framework.response import Response

from .models import SharedList, SharedListMember, SharedListCandidate, SharedListVote
from users.models import (
    Profile,
    UserPreferences,
    UserAnimeEntry,
    Friendship,
    FriendRequest,
    ContentReport,
    SocialPost,
    UserFavoriteCharacter,
)


def _parse_any_timestamp(val, fallback_dt=None) -> tuple[float, str, str]:
    """
    Convierte distintos formatos de fecha (datetime, ISO string o 'dd/mm/YYYY HH:MM')
    en (epoch_float, iso_string, display_string).
    """
    now = timezone.now()
    dt_obj = None

    if isinstance(val, datetime):
        dt_obj = val
    elif isinstance(val, str) and val.strip():
        s = val.strip()
        dt_obj = parse_datetime(s)
        if not dt_obj:
            for fmt in ('%d/%m/%Y %H:%M', '%Y-%m-%d %H:%M:%S', '%Y-%m-%d %H:%M', '%d/%m/%Y'):
                try:
                    parsed = datetime.strptime(s, fmt)
                    dt_obj = timezone.make_aware(parsed) if timezone.is_naive(parsed) else parsed
                    break
                except ValueError:
                    continue

    if not dt_obj:
        dt_obj = fallback_dt or now

    if timezone.is_naive(dt_obj):
        dt_obj = timezone.make_aware(dt_obj)

    local_dt = timezone.localtime(dt_obj) if timezone.is_aware(dt_obj) else dt_obj
    return dt_obj.timestamp(), dt_obj.isoformat(), local_dt.strftime('%d/%m/%Y %H:%M')


def _serialize_actor_summary(user_obj: User | None, fallback_name: str = 'Invitado') -> dict:
    if not user_obj:
        clean_guest = (fallback_name or 'Invitado').strip()
        slug = clean_guest.lower().replace(' ', '_')
        return {
            'id': f'guest_{slug}',
            'raw_id': None,
            'name': clean_guest,
            'username': f'@{slug}',
            'email': '',
            'avatar_url': '',
            'bio': '',
            'country': '',
            'city': '',
            'role': 'guest',
            'user_type': 'guest',
            'status': 'active',
            'warnings': 0,
            'reason': '',
        }

    prof = getattr(user_obj, 'profile', None)
    prefs = getattr(prof, 'preferences', None) if prof else None
    ps = prefs.privacy_settings if (prefs and isinstance(prefs.privacy_settings, dict)) else {}
    mod_state = ps.get('moderation', {}) if isinstance(ps.get('moderation'), dict) else {}
    warnings_count = int(mod_state.get('warnings', 0) or 0)

    if not user_obj.is_active:
        st = 'suspended'
    else:
        st = mod_state.get('status') or ('warned' if warnings_count > 0 else 'active')
        if st == 'suspended' and user_obj.is_active:
            st = 'warned' if warnings_count > 0 else 'active'

    is_admin = user_obj.is_staff or user_obj.is_superuser
    return {
        'id': f'user_{user_obj.id}',
        'raw_id': user_obj.id,
        'name': (prof.display_name if prof and prof.display_name else '') or user_obj.first_name or user_obj.username,
        'username': f'@{user_obj.username}',
        'email': user_obj.email or '',
        'avatar_url': (prof.avatar_url if prof and prof.avatar_url else ''),
        'bio': (prof.bio if prof and prof.bio else ''),
        'country': (prof.country if prof and prof.country else ''),
        'city': (prof.city if prof and prof.city else ''),
        'role': 'owner' if is_admin else 'member',
        'user_type': 'registered',
        'status': st,
        'warnings': warnings_count,
        'warnings_history': mod_state.get('warnings_history', []) if isinstance(mod_state.get('warnings_history'), list) else [],
        'reason': mod_state.get('reason', ''),
        'joined_at': user_obj.date_joined.strftime('%Y-%m-%d %H:%M'),
    }


def _extract_social_post_text(post_type: str, payload: dict) -> tuple[str, str]:
    """Devuelve (texto_comentario, etiqueta_objetivo) de un SocialPost."""
    if not isinstance(payload, dict):
        return '', 'Tablón Social'

    if post_type in ('recomendacion_directa', 'recomendacion_general'):
        rec = payload.get('recomendacion') or {}
        anime_info = rec.get('anime') or {}
        anime_title = anime_info.get('titulo') or anime_info.get('title') or 'Anime'
        nota = str(rec.get('nota') or '').strip()
        return nota, f'Recomendación: {anime_title}'

    if post_type == 'busco_anime':
        busq = payload.get('busqueda') or {}
        txt = ' — '.join(
            x for x in [str(busq.get('titulo') or '').strip(), str(busq.get('descripcion') or '').strip()] if x
        )
        return txt, 'Pedido de Sugerencias en Tablón'

    if post_type == 'encuesta':
        enc = payload.get('encuesta') or {}
        pregunta = str(enc.get('pregunta') or '').strip()
        opciones = [str(o.get('texto') or o.get('titulo') or '') for o in (enc.get('opciones') or []) if isinstance(o, dict)]
        opt_str = f" (Opciones: {', '.join(x for x in opciones if x)})" if opciones else ''
        return f'{pregunta}{opt_str}'.strip(), 'Encuesta en Tablón'

    if post_type == 'invitacion_sala':
        inv = payload.get('invitacion') or {}
        msg = str(inv.get('mensaje') or inv.get('descripcion') or '').strip()
        sala = str(inv.get('nombreSala') or inv.get('codigo') or 'Sala Grupal').strip()
        return msg, f'Invitación a Sala: {sala}'

    if post_type == 'hito':
        hito = payload.get('hito') or {}
        desc = str(hito.get('descripcion') or hito.get('titulo') or '').strip()
        return desc, 'Logro en Tablón'

    return '', 'Tablón Social'


@api_view(['GET'])
@permission_classes([IsAdminUser])
def admin_user_actions_list(request):
    """
    Historial global e individual de acciones de usuarios en Animigos (PostgreSQL).
    Permite buscar simultáneamente comentarios/publicaciones/reseñas y nombres/@usernames
    por palabras clave, filtrar por usuario o categoría, e inspeccionar cuentas para modificarlas
    o revertir acciones puntuales.
    """
    q_raw = str(request.query_params.get('q') or '').strip()
    q_tokens = [tok.lower() for tok in q_raw.split() if tok.strip()]
    user_filter_raw = str(request.query_params.get('user_id') or '').strip()
    category_filter = str(request.query_params.get('category') or 'all').strip().lower()
    only_text = str(request.query_params.get('only_text') or '').strip().lower() in ('1', 'true', 'yes')
    try:
        limit = min(400, max(20, int(request.query_params.get('limit') or 180)))
    except (ValueError, TypeError):
        limit = 180

    # Cargar usuarios registrados en una sola consulta SQL
    all_users = list(
        User.objects.select_related('profile', 'profile__preferences').order_by('-date_joined')
    )
    users_by_id: dict[int, User] = {}
    users_by_username: dict[str, User] = {}
    users_by_display: dict[str, User] = {}
    actor_cache: dict[int, dict] = {}

    for u in all_users:
        users_by_id[u.id] = u
        users_by_username[u.username.lower()] = u
        prof = getattr(u, 'profile', None)
        if prof and prof.display_name:
            users_by_display[prof.display_name.lower()] = u
        actor_cache[u.id] = _serialize_actor_summary(u)

    target_uid_filter: int | None = None
    target_guest_filter: str | None = None
    if user_filter_raw and user_filter_raw != 'all':
        if user_filter_raw.startswith('user_') and user_filter_raw[5:].isdigit():
            target_uid_filter = int(user_filter_raw[5:])
        elif user_filter_raw.isdigit():
            target_uid_filter = int(user_filter_raw)
        elif user_filter_raw.startswith('guest_'):
            target_guest_filter = user_filter_raw[6:].replace('_', ' ').lower()
        else:
            u_match = users_by_username.get(user_filter_raw.lstrip('@').lower())
            if u_match:
                target_uid_filter = u_match.id

    actions: list[dict] = []
    reversions_log: list[dict] = []

    def _matches_user_filter(actor_dict: dict) -> bool:
        if target_uid_filter is not None:
            return actor_dict.get('raw_id') == target_uid_filter
        if target_guest_filter is not None:
            return target_guest_filter in str(actor_dict.get('name') or '').lower()
        return True

    # ------------------------------------------------------------------
    # 1. Comentarios y respuestas en Muros de Perfil + Advertencias + Reversiones previas
    # ------------------------------------------------------------------
    for u_owner in all_users:
        prof = getattr(u_owner, 'profile', None)
        prefs = getattr(prof, 'preferences', None) if prof else None
        ps = prefs.privacy_settings if (prefs and isinstance(prefs.privacy_settings, dict)) else {}

        # Historial de reversiones ejecutadas sobre este usuario
        mod_block = ps.get('moderation', {}) if isinstance(ps.get('moderation'), dict) else {}
        for rev in (mod_block.get('reverted_actions') or []):
            if isinstance(rev, dict):
                reversions_log.append(rev)

        # Advertencias emitidas a este usuario
        if category_filter in ('all', 'moderation'):
            owner_actor = actor_cache[u_owner.id]
            if _matches_user_filter(owner_actor):
                for w in (mod_block.get('warnings_history') or []):
                    if not isinstance(w, dict):
                        continue
                    wid = str(w.get('id') or '')
                    w_msg = str(w.get('message') or '')
                    w_title = str(w.get('title') or 'Advertencia Administrativa')
                    w_admin = str(w.get('admin_name') or w.get('admin_username') or 'Moderación')
                    ts_epoch, ts_iso, ts_disp = _parse_any_timestamp(w.get('created_at'), u_owner.date_joined)
                    actions.append({
                        'id': f'modwarn_{u_owner.id}_{wid}',
                        'category': 'moderation',
                        'action_type': 'moderation_warning',
                        'action_badge': 'Advertencia Recibida',
                        'user': owner_actor,
                        'summary': f'Recibió advertencia de {w_admin}: "{w_title}"',
                        'content_text': w_msg,
                        'target_label': f'Severidad: {str(w.get("severity") or "medium").upper()}',
                        'context_meta': f'Por {w_admin}',
                        'sort_ts': ts_epoch,
                        'timestamp_iso': ts_iso,
                        'time_display': ts_disp,
                        'can_revert': True,
                        'can_edit_text': False,
                        'revert_label': 'Retirar advertencia',
                        'revert_hint': 'Elimina esta advertencia del historial del usuario, descuenta 1 advertencia y retira el aviso de su bandeja.',
                        'revert_payload': {
                            'action_type': 'moderation_warning',
                            'target_user_id': u_owner.id,
                            'warning_id': wid,
                        },
                    })

        # Comentarios en el muro de `u_owner`
        if category_filter in ('all', 'comments'):
            wall_comments = ps.get('wall_comments')
            if isinstance(wall_comments, list):
                for c in wall_comments:
                    if not isinstance(c, dict):
                        continue
                    cid = str(c.get('id') or '')
                    c_author_id = c.get('authorId')
                    c_author_uname = str(c.get('authorUsername') or '').strip().lower()
                    author_user = None
                    if c_author_id and str(c_author_id).isdigit():
                        author_user = users_by_id.get(int(c_author_id))
                    if not author_user and c_author_uname:
                        author_user = users_by_username.get(c_author_uname)

                    actor = actor_cache[author_user.id] if author_user else _serialize_actor_summary(
                        None, str(c.get('authorName') or c_author_uname or 'Usuario')
                    )
                    if _matches_user_filter(actor):
                        c_text = str(c.get('content') or '')
                        ts_epoch, ts_iso, ts_disp = _parse_any_timestamp(c.get('createdAt'), prefs.updated_at if prefs else None)
                        actions.append({
                            'id': f'wallc_{u_owner.id}_{cid}',
                            'category': 'comments',
                            'action_type': 'wall_comment',
                            'action_badge': 'Comentario en Muro',
                            'user': actor,
                            'summary': f'Comentó en el muro de @{u_owner.username}',
                            'content_text': c_text,
                            'has_spoiler': bool(c.get('hasSpoiler', False)),
                            'target_label': f'Muro de @{u_owner.username}',
                            'context_meta': f'{int(c.get("likes") or 0)} likes',
                            'sort_ts': ts_epoch,
                            'timestamp_iso': ts_iso,
                            'time_display': ts_disp,
                            'can_revert': True,
                            'can_edit_text': True,
                            'revert_label': 'Eliminar comentario',
                            'revert_hint': f'Borra permanentemente este comentario del muro de @{u_owner.username} y limpia su notificación.',
                            'revert_payload': {
                                'action_type': 'wall_comment',
                                'wall_owner_username': u_owner.username,
                                'comment_id': cid,
                            },
                        })

                    # Respuestas anidadas en ese comentario
                    for rep in (c.get('replies') or []):
                        if not isinstance(rep, dict):
                            continue
                        rid = str(rep.get('id') or '')
                        r_author_id = rep.get('authorId')
                        r_author_uname = str(rep.get('authorUsername') or '').strip().lower()
                        r_user = None
                        if r_author_id and str(r_author_id).isdigit():
                            r_user = users_by_id.get(int(r_author_id))
                        if not r_user and r_author_uname:
                            r_user = users_by_username.get(r_author_uname)

                        r_actor = actor_cache[r_user.id] if r_user else _serialize_actor_summary(
                            None, str(rep.get('authorName') or r_author_uname or 'Usuario')
                        )
                        if not _matches_user_filter(r_actor):
                            continue
                        r_text = str(rep.get('content') or '')
                        ts_epoch, ts_iso, ts_disp = _parse_any_timestamp(rep.get('createdAt'), prefs.updated_at if prefs else None)
                        actions.append({
                            'id': f'wallr_{u_owner.id}_{cid}_{rid}',
                            'category': 'comments',
                            'action_type': 'wall_reply',
                            'action_badge': 'Respuesta en Muro',
                            'user': r_actor,
                            'summary': f'Respondió un comentario en el muro de @{u_owner.username}',
                            'content_text': r_text,
                            'target_label': f'Muro de @{u_owner.username}',
                            'context_meta': f'En hilo #{cid[:8]}',
                            'sort_ts': ts_epoch,
                            'timestamp_iso': ts_iso,
                            'time_display': ts_disp,
                            'can_revert': True,
                            'can_edit_text': True,
                            'revert_label': 'Eliminar respuesta',
                            'revert_hint': f'Elimina esta respuesta del comentario en el muro de @{u_owner.username}.',
                            'revert_payload': {
                                'action_type': 'wall_reply',
                                'wall_owner_username': u_owner.username,
                                'comment_id': cid,
                                'reply_id': rid,
                            },
                        })

    # ------------------------------------------------------------------
    # 2. Publicaciones y Respuestas en El Tablón Social (SocialPost)
    # ------------------------------------------------------------------
    if category_filter in ('all', 'social_feed', 'comments'):
        posts_qs = SocialPost.objects.select_related('author', 'recipient').order_by('-created_at')[:220]
        type_labels = dict(SocialPost.POST_TYPE_CHOICES)
        for sp in posts_qs:
            actor = actor_cache.get(sp.author_id) or _serialize_actor_summary(sp.author)
            if _matches_user_filter(actor):
                txt, target_lbl = _extract_social_post_text(sp.post_type, sp.payload or {})
                recip_txt = f' para @{sp.recipient.username}' if sp.recipient else ''
                ts_epoch, ts_iso, ts_disp = _parse_any_timestamp(sp.created_at)
                actions.append({
                    'id': f'spost_{sp.id}',
                    'category': 'social_feed',
                    'action_type': 'social_post',
                    'action_badge': type_labels.get(sp.post_type, 'Tablón Social'),
                    'user': actor,
                    'summary': f'Publicó {type_labels.get(sp.post_type, "en El Tablón")}{recip_txt}',
                    'content_text': txt,
                    'target_label': target_lbl,
                    'context_meta': f'{len(sp.liked_by or [])} agradecimientos • {len(sp.replies or [])} respuestas',
                    'sort_ts': ts_epoch,
                    'timestamp_iso': ts_iso,
                    'time_display': ts_disp,
                    'can_revert': True,
                    'can_edit_text': sp.post_type in ('recomendacion_directa', 'recomendacion_general', 'busco_anime', 'encuesta', 'invitacion_sala', 'hito'),
                    'revert_label': 'Borrar publicación',
                    'revert_hint': 'Elimina esta publicación completa del Tablón Social en PostgreSQL.',
                    'revert_payload': {
                        'action_type': 'social_post',
                        'post_id': sp.id,
                    },
                })

            # Respuestas en el post del Tablón
            for rep in (sp.replies or []):
                if not isinstance(rep, dict):
                    continue
                rid = str(rep.get('id') or '')
                autor_info = rep.get('autor') if isinstance(rep.get('autor'), dict) else {}
                r_uid = autor_info.get('id')
                r_uname = str(autor_info.get('usuario') or '').strip().lower()
                r_user = None
                if r_uid and str(r_uid).isdigit():
                    r_user = users_by_id.get(int(r_uid))
                if not r_user and r_uname:
                    r_user = users_by_username.get(r_uname)
                r_actor = actor_cache[r_user.id] if r_user else _serialize_actor_summary(
                    None, str(autor_info.get('nombre') or r_uname or 'Usuario')
                )
                if not _matches_user_filter(r_actor):
                    continue
                nota_txt = str(rep.get('nota') or '').strip()
                anime_sug = rep.get('anime') if isinstance(rep.get('anime'), dict) else {}
                sug_title = anime_sug.get('titulo') or anime_sug.get('title') or ''
                ts_epoch, ts_iso, ts_disp = _parse_any_timestamp(None, sp.created_at)
                actions.append({
                    'id': f'sreply_{sp.id}_{rid}',
                    'category': 'social_feed',
                    'action_type': 'social_reply',
                    'action_badge': 'Respuesta en Tablón',
                    'user': r_actor,
                    'summary': f'Respondió en El Tablón a @{sp.author.username}' + (f' sugiriendo "{sug_title}"' if sug_title else ''),
                    'content_text': nota_txt,
                    'target_label': f'Post de @{sp.author.username}',
                    'context_meta': sug_title or 'Respuesta en hilo',
                    'sort_ts': ts_epoch,
                    'timestamp_iso': ts_iso,
                    'time_display': ts_disp,
                    'can_revert': True,
                    'can_edit_text': True,
                    'revert_label': 'Eliminar respuesta',
                    'revert_hint': 'Quita esta sugerencia/comentario del hilo en El Tablón Social.',
                    'revert_payload': {
                        'action_type': 'social_reply',
                        'post_id': sp.id,
                        'reply_id': rid,
                    },
                })

    # ------------------------------------------------------------------
    # 3. Reseñas, Notas y Entradas en Mi Lista (UserAnimeEntry)
    # ------------------------------------------------------------------
    if category_filter in ('all', 'anime_list', 'comments'):
        entries_qs = UserAnimeEntry.objects.select_related('anime', 'user').order_by('-updated_at')
        if target_uid_filter is not None:
            entries_qs = entries_qs.filter(user_id=target_uid_filter)
        if category_filter == 'comments':
            entries_qs = entries_qs.exclude(notes='')
        for entry in entries_qs[:220]:
            actor = actor_cache.get(entry.user_id) or _serialize_actor_summary(entry.user)
            if not _matches_user_filter(actor):
                continue
            has_review = bool((entry.notes or '').strip())
            tags_str = ' '.join(str(t) for t in (entry.tags or []) if t)
            content_combined = (entry.notes or '').strip()
            if tags_str and tags_str not in content_combined:
                content_combined = f'{content_combined} {tags_str}'.strip()

            score_lbl = f'★ {entry.score}/10' if entry.score else 'Sin nota'
            ts_epoch, ts_iso, ts_disp = _parse_any_timestamp(entry.updated_at or entry.created_at)
            actions.append({
                'id': f'alist_{entry.id}',
                'category': 'anime_list',
                'action_type': 'anime_review' if has_review else 'anime_list_entry',
                'action_badge': 'Reseña en Lista' if has_review else f'Lista ({entry.get_status_display()})',
                'user': actor,
                'summary': (
                    f'Escribió una reseña en "{entry.anime.title}" ({score_lbl})'
                    if has_review
                    else f'Actualizó "{entry.anime.title}" en su lista → {entry.get_status_display()} ({score_lbl})'
                ),
                'content_text': content_combined,
                'target_label': entry.anime.title,
                'context_meta': f'{entry.episodes_watched} caps vistos • {score_lbl}',
                'sort_ts': ts_epoch,
                'timestamp_iso': ts_iso,
                'time_display': ts_disp,
                'can_revert': True,
                'can_edit_text': True,
                'revert_label': 'Limpiar reseña' if has_review else 'Quitar de su lista',
                'revert_hint': (
                    f'Borra la reseña/comentario público y etiquetas de "{entry.anime.title}" (o elimina la entrada si ya no tiene reseña).'
                    if has_review
                    else f'Elimina "{entry.anime.title}" de la lista personal de @{entry.user.username}.'
                ),
                'revert_payload': {
                    'action_type': 'anime_review_clear' if has_review else 'anime_list_entry',
                    'entry_id': str(entry.id),
                },
            })

    # ------------------------------------------------------------------
    # 4. Salas Grupales: Votos, Postulaciones y Membresías / Creación
    # ------------------------------------------------------------------
    if category_filter in ('all', 'rooms_votes') and not only_text:
        votes_qs = SharedListVote.objects.select_related('candidate__anime', 'candidate__shared_list').order_by('-voted_at')[:150]
        for v in votes_qs:
            v_clean = (v.voter_name or '').strip().lstrip('@').lower()
            v_user = None
            if v.voter_id and str(v.voter_id).startswith('user_') and str(v.voter_id)[5:].isdigit():
                v_user = users_by_id.get(int(str(v.voter_id)[5:]))
            elif v.voter_id and str(v.voter_id).isdigit():
                v_user = users_by_id.get(int(v.voter_id))
            if not v_user and v_clean:
                v_user = users_by_username.get(v_clean) or users_by_display.get(v_clean)

            actor = actor_cache[v_user.id] if v_user else _serialize_actor_summary(None, v.voter_name)
            if not _matches_user_filter(actor):
                continue
            ts_epoch, ts_iso, ts_disp = _parse_any_timestamp(v.voted_at)
            room_name = v.candidate.shared_list.name
            anime_title = v.candidate.anime.title
            actions.append({
                'id': f'rvote_{v.id}',
                'category': 'rooms_votes',
                'action_type': 'room_vote',
                'action_badge': 'Voto en Sala',
                'user': actor,
                'summary': f'Votó {v.interest_score}/10 por "{anime_title}" en la sala "{room_name}"',
                'content_text': '',
                'target_label': f'Sala: {room_name}',
                'context_meta': f'Interés: {v.interest_score}/10',
                'sort_ts': ts_epoch,
                'timestamp_iso': ts_iso,
                'time_display': ts_disp,
                'can_revert': True,
                'can_edit_text': False,
                'revert_label': 'Anular voto',
                'revert_hint': f'Elimina el voto ({v.interest_score}/10) sobre "{anime_title}" en la sala "{room_name}".',
                'revert_payload': {
                    'action_type': 'room_vote',
                    'vote_id': str(v.id),
                },
            })

        cands_qs = SharedListCandidate.objects.select_related('anime', 'shared_list').order_by('-added_at')[:120]
        for c in cands_qs:
            s_clean = (c.suggested_by or '').strip().lstrip('@').lower()
            s_user = users_by_username.get(s_clean) or users_by_display.get(s_clean)
            actor = actor_cache[s_user.id] if s_user else _serialize_actor_summary(None, c.suggested_by)
            if not _matches_user_filter(actor):
                continue
            ts_epoch, ts_iso, ts_disp = _parse_any_timestamp(c.added_at)
            actions.append({
                'id': f'rcand_{c.id}',
                'category': 'rooms_votes',
                'action_type': 'room_candidate',
                'action_badge': 'Postulación en Sala',
                'user': actor,
                'summary': f'Postuló "{c.anime.title}" como candidato en la sala "{c.shared_list.name}"',
                'content_text': '',
                'target_label': f'Sala: {c.shared_list.name}',
                'context_meta': f'Código #{c.shared_list.invite_code}',
                'sort_ts': ts_epoch,
                'timestamp_iso': ts_iso,
                'time_display': ts_disp,
                'can_revert': True,
                'can_edit_text': False,
                'revert_label': 'Retirar candidato',
                'revert_hint': f'Quita "{c.anime.title}" de los candidatos de votación en "{c.shared_list.name}".',
                'revert_payload': {
                    'action_type': 'room_candidate',
                    'candidate_id': str(c.id),
                },
            })

    if category_filter in ('all', 'rooms_votes'):
        members_qs = SharedListMember.objects.select_related('shared_list').order_by('-joined_at')[:120]
        for m in members_qs:
            m_clean = (m.guest_name or '').strip().lstrip('@').lower()
            m_user = users_by_username.get(m_clean) or users_by_display.get(m_clean)
            actor = actor_cache[m_user.id] if m_user else _serialize_actor_summary(None, m.guest_name)
            if not _matches_user_filter(actor):
                continue
            room_notes = (m.shared_list.session_notes or m.shared_list.description or '').strip() if m.role == 'owner' else ''
            if only_text and not room_notes:
                continue
            ts_epoch, ts_iso, ts_disp = _parse_any_timestamp(m.joined_at)
            is_host = m.role == 'owner'
            actions.append({
                'id': f'rmem_{m.id}',
                'category': 'rooms_votes',
                'action_type': 'room_member',
                'action_badge': 'Creó Sala' if is_host else 'Unión a Sala',
                'user': actor,
                'summary': (
                    f'Creó la sala grupal "{m.shared_list.name}" (#{m.shared_list.invite_code})'
                    if is_host
                    else f'Se unió a la sala grupal "{m.shared_list.name}"'
                ),
                'content_text': room_notes,
                'target_label': f'Sala: {m.shared_list.name}',
                'context_meta': f'Rol: {m.role}',
                'sort_ts': ts_epoch,
                'timestamp_iso': ts_iso,
                'time_display': ts_disp,
                'can_revert': True,
                'can_edit_text': False,
                'revert_label': 'Eliminar sala' if is_host else 'Expulsar de sala',
                'revert_hint': (
                    f'Elimina la sala "{m.shared_list.name}" creada por este anfitrión.'
                    if is_host
                    else f'Retira a {m.guest_name} de la sala "{m.shared_list.name}".'
                ),
                'revert_payload': {
                    'action_type': 'room_member',
                    'member_id': str(m.id),
                    'delete_room': is_host,
                },
            })

    # ------------------------------------------------------------------
    # 5. Grafo Social (Amistades y Solicitudes) y Personajes Favoritos
    # ------------------------------------------------------------------
    if category_filter in ('all', 'social_graph') and not only_text:
        seen_pairs = set()
        friends_qs = Friendship.objects.select_related('user', 'friend').order_by('-created_at')[:100]
        for f in friends_qs:
            pair_key = tuple(sorted([f.user_id, f.friend_id]))
            if pair_key in seen_pairs and target_uid_filter is None:
                continue
            seen_pairs.add(pair_key)
            actor = actor_cache.get(f.user_id) or _serialize_actor_summary(f.user)
            if not _matches_user_filter(actor):
                continue
            ts_epoch, ts_iso, ts_disp = _parse_any_timestamp(f.created_at)
            actions.append({
                'id': f'frnd_{f.id}',
                'category': 'social_graph',
                'action_type': 'friendship',
                'action_badge': 'Nueva Amistad',
                'user': actor,
                'summary': f'Conectó como amigo con @{f.friend.username}',
                'content_text': '',
                'target_label': f'@{f.friend.username}',
                'context_meta': 'Amistad mutua activa',
                'sort_ts': ts_epoch,
                'timestamp_iso': ts_iso,
                'time_display': ts_disp,
                'can_revert': True,
                'can_edit_text': False,
                'revert_label': 'Deshacer amistad',
                'revert_hint': f'Elimina el vínculo de amistad bidireccional entre @{f.user.username} y @{f.friend.username}.',
                'revert_payload': {
                    'action_type': 'friendship',
                    'user_a_id': f.user_id,
                    'user_b_id': f.friend_id,
                },
            })

        reqs_qs = FriendRequest.objects.select_related('from_user', 'to_user').filter(status='pending').order_by('-created_at')[:60]
        for rq in reqs_qs:
            actor = actor_cache.get(rq.from_user_id) or _serialize_actor_summary(rq.from_user)
            if not _matches_user_filter(actor):
                continue
            ts_epoch, ts_iso, ts_disp = _parse_any_timestamp(rq.created_at)
            actions.append({
                'id': f'freq_{rq.id}',
                'category': 'social_graph',
                'action_type': 'friend_request',
                'action_badge': 'Solicitud de Amistad',
                'user': actor,
                'summary': f'Envió solicitud de amistad a @{rq.to_user.username}',
                'content_text': '',
                'target_label': f'@{rq.to_user.username}',
                'context_meta': 'Pendiente',
                'sort_ts': ts_epoch,
                'timestamp_iso': ts_iso,
                'time_display': ts_disp,
                'can_revert': True,
                'can_edit_text': False,
                'revert_label': 'Cancelar solicitud',
                'revert_hint': f'Cancela la solicitud de amistad pendiente hacia @{rq.to_user.username}.',
                'revert_payload': {
                    'action_type': 'friend_request',
                    'request_id': str(rq.id),
                },
            })

    if category_filter in ('all', 'anime_list') and not only_text:
        favs_qs = UserFavoriteCharacter.objects.select_related('user').order_by('-created_at')[:80]
        if target_uid_filter is not None:
            favs_qs = favs_qs.filter(user_id=target_uid_filter)
        for fc in favs_qs:
            actor = actor_cache.get(fc.user_id) or _serialize_actor_summary(fc.user)
            if not _matches_user_filter(actor):
                continue
            ts_epoch, ts_iso, ts_disp = _parse_any_timestamp(fc.created_at)
            actions.append({
                'id': f'favc_{fc.id}',
                'category': 'anime_list',
                'action_type': 'favorite_character',
                'action_badge': 'Personaje Favorito',
                'user': actor,
                'summary': f'Marcó como personaje favorito a {fc.character_name}' + (f' ({fc.anime_title})' if fc.anime_title else ''),
                'content_text': '',
                'target_label': fc.character_name,
                'context_meta': fc.anime_title or 'Hall of Fame',
                'sort_ts': ts_epoch,
                'timestamp_iso': ts_iso,
                'time_display': ts_disp,
                'can_revert': True,
                'can_edit_text': False,
                'revert_label': 'Quitar favorito',
                'revert_hint': f'Quita a {fc.character_name} de los personajes favoritos de @{fc.user.username}.',
                'revert_payload': {
                    'action_type': 'favorite_character',
                    'fav_id': str(fc.id),
                },
            })

    # ------------------------------------------------------------------
    # 6. Reportes de Contenido Enviados (ContentReport)
    # ------------------------------------------------------------------
    if category_filter in ('all', 'moderation'):
        reps_qs = ContentReport.objects.select_related('reporter').order_by('-created_at')[:100]
        for rep in reps_qs:
            actor = actor_cache.get(rep.reporter_id) or _serialize_actor_summary(rep.reporter)
            if not _matches_user_filter(actor):
                continue
            ts_epoch, ts_iso, ts_disp = _parse_any_timestamp(rep.created_at)
            txt = ' — '.join(x for x in [rep.reason, f'Cita: "{rep.target_excerpt}"' if rep.target_excerpt else ''] if x)
            actions.append({
                'id': f'crep_{rep.id}',
                'category': 'moderation',
                'action_type': 'report_submitted',
                'action_badge': f'Reporte ({rep.get_status_display()})',
                'user': actor,
                'summary': f'Reportó a @{rep.reported_username or "usuario"} en {rep.context_label or rep.get_content_type_display()}',
                'content_text': txt,
                'target_label': f'Reportado: @{rep.reported_username}',
                'context_meta': f'Estado: {rep.get_status_display()}',
                'sort_ts': ts_epoch,
                'timestamp_iso': ts_iso,
                'time_display': ts_disp,
                'can_revert': rep.status == 'open',
                'can_edit_text': False,
                'revert_label': 'Desestimar reporte',
                'revert_hint': f'Cierra y descarta el reporte #{rep.id} enviado por @{rep.reporter.username}.',
                'revert_payload': {
                    'action_type': 'report_submitted',
                    'report_id': rep.id,
                },
            })

    # ------------------------------------------------------------------
    # Filtrado por texto (comentarios, reseñas, obras, salas y nombres de usuarios)
    # ------------------------------------------------------------------
    filtered_actions = []
    for item in actions:
        content_txt = str(item.get('content_text') or '').strip()
        if only_text and not content_txt:
            continue
        if q_tokens:
            u_info = item['user']
            haystack = ' '.join([
                str(u_info.get('name') or ''),
                str(u_info.get('username') or ''),
                str(u_info.get('email') or ''),
                str(u_info.get('bio') or ''),
                content_txt,
                str(item.get('summary') or ''),
                str(item.get('target_label') or ''),
                str(item.get('context_meta') or ''),
                str(item.get('action_badge') or ''),
            ]).lower()
            if not all(tok in haystack for tok in q_tokens):
                continue
        filtered_actions.append(item)

    filtered_actions.sort(key=lambda x: x['sort_ts'], reverse=True)

    # Usuarios que coinciden directamente con la búsqueda por nombre/palabra o bio
    matching_users = []
    for uid, u_dict in actor_cache.items():
        if q_tokens:
            u_haystack = ' '.join([
                u_dict.get('name', ''),
                u_dict.get('username', ''),
                u_dict.get('email', ''),
                u_dict.get('bio', ''),
                u_dict.get('country', ''),
            ]).lower()
            if all(tok in u_haystack for tok in q_tokens):
                matching_users.append(u_dict)
        else:
            matching_users.append(u_dict)

    comments_count = sum(1 for a in filtered_actions if str(a.get('content_text') or '').strip())
    unique_actors = len({a['user']['id'] for a in filtered_actions})
    warned_or_susp = sum(1 for u_d in actor_cache.values() if u_d['status'] in ('warned', 'suspended') or u_d['warnings'] > 0)

    reversions_log.sort(key=lambda r: str(r.get('reverted_at') or ''), reverse=True)

    return Response({
        'kpis': {
            'total_matching_actions': len(filtered_actions),
            'comments_with_text_count': comments_count,
            'unique_actors_count': unique_actors,
            'warned_or_suspended_users': warned_or_susp,
            'reverted_count': len(reversions_log),
        },
        'matching_users': matching_users[:40],
        'recent_reversions': reversions_log[:20],
        'actions': filtered_actions[:limit],
    })


def _record_admin_reversion(target_user: User | None, admin_user: User | None, action_type: str, description: str):
    if not target_user:
        return
    try:
        prof, _ = Profile.objects.get_or_create(user=target_user)
        prefs, _ = UserPreferences.objects.get_or_create(profile=prof)
        ps = dict(prefs.privacy_settings) if isinstance(prefs.privacy_settings, dict) else {}
        mod = dict(ps.get('moderation', {})) if isinstance(ps.get('moderation'), dict) else {}
        rev_list = list(mod.get('reverted_actions', [])) if isinstance(mod.get('reverted_actions'), list) else []
        rev_list.insert(0, {
            'id': f'rev_{uuid.uuid4().hex[:8]}',
            'action_type': action_type,
            'description': description,
            'target_username': f'@{target_user.username}',
            'admin_username': f'@{admin_user.username}' if admin_user else '@admin',
            'reverted_at': timezone.localtime(timezone.now()).strftime('%d/%m/%Y %H:%M'),
        })
        mod['reverted_actions'] = rev_list[:40]
        ps['moderation'] = mod
        prefs.privacy_settings = ps
        prefs.save(update_fields=['privacy_settings'])
    except Exception:
        pass


@api_view(['POST'])
@permission_classes([IsAdminUser])
def admin_revert_user_action(request):
    """
    Revierte en PostgreSQL una acción específica realizada por un usuario
    (comentario de muro, respuesta, publicación del Tablón, reseña/entrada de lista,
    voto o postulación en sala, amistad, solicitud, personaje favorito o advertencia).
    """
    data = request.data or {}
    payload = data.get('revert_payload') if isinstance(data.get('revert_payload'), dict) else data
    action_type = str(payload.get('action_type') or '').strip()

    if not action_type:
        return Response({'error': 'Tipo de acción a revertir requerido.'}, status=status.HTTP_400_BAD_REQUEST)

    # 1. Comentario en muro de perfil
    if action_type == 'wall_comment':
        owner_uname = str(payload.get('wall_owner_username') or '').strip().lstrip('@')
        cid = str(payload.get('comment_id') or '').strip()
        owner_user = User.objects.filter(username__iexact=owner_uname).first()
        if not owner_user:
            return Response({'error': 'Dueño del muro no encontrado.'}, status=status.HTTP_404_NOT_FOUND)
        prof, _ = Profile.objects.get_or_create(user=owner_user)
        prefs, _ = UserPreferences.objects.get_or_create(profile=prof)
        ps = dict(prefs.privacy_settings) if isinstance(prefs.privacy_settings, dict) else {}
        curr = list(ps.get('wall_comments', [])) if isinstance(ps.get('wall_comments'), list) else []
        removed = next((c for c in curr if isinstance(c, dict) and str(c.get('id')) == cid), None)
        if not removed:
            return Response({'error': 'El comentario ya no existe en el muro.'}, status=status.HTTP_404_NOT_FOUND)
        ps['wall_comments'] = [c for c in curr if not (isinstance(c, dict) and str(c.get('id')) == cid)]
        notifs = list(ps.get('notifications', [])) if isinstance(ps.get('notifications'), list) else []
        ps['notifications'] = [
            n for n in notifs
            if not (isinstance(n, dict) and n.get('type') == 'profile_comment' and str(n.get('comment_id') or '') == cid)
        ]
        prefs.privacy_settings = ps
        prefs.save(update_fields=['privacy_settings'])

        author_u = User.objects.filter(username__iexact=str(removed.get('authorUsername') or '')).first()
        _record_admin_reversion(author_u or owner_user, request.user, action_type, f'Comentario eliminado del muro de @{owner_user.username}')
        return Response({'status': 'reverted', 'message': f'Comentario revertido y eliminado del muro de @{owner_user.username}.'})

    # 2. Respuesta anidada en muro de perfil
    if action_type == 'wall_reply':
        owner_uname = str(payload.get('wall_owner_username') or '').strip().lstrip('@')
        cid = str(payload.get('comment_id') or '').strip()
        rid = str(payload.get('reply_id') or '').strip()
        owner_user = User.objects.filter(username__iexact=owner_uname).first()
        if not owner_user:
            return Response({'error': 'Dueño del muro no encontrado.'}, status=status.HTTP_404_NOT_FOUND)
        prof, _ = Profile.objects.get_or_create(user=owner_user)
        prefs, _ = UserPreferences.objects.get_or_create(profile=prof)
        ps = dict(prefs.privacy_settings) if isinstance(prefs.privacy_settings, dict) else {}
        curr = list(ps.get('wall_comments', [])) if isinstance(ps.get('wall_comments'), list) else []
        found = False
        reply_author_uname = ''
        for c in curr:
            if isinstance(c, dict) and str(c.get('id')) == cid:
                reps = list(c.get('replies') or [])
                for r in reps:
                    if isinstance(r, dict) and str(r.get('id')) == rid:
                        found = True
                        reply_author_uname = str(r.get('authorUsername') or '')
                c['replies'] = [r for r in reps if not (isinstance(r, dict) and str(r.get('id')) == rid)]
                break
        if not found:
            return Response({'error': 'La respuesta ya no existe.'}, status=status.HTTP_404_NOT_FOUND)
        ps['wall_comments'] = curr
        prefs.privacy_settings = ps
        prefs.save(update_fields=['privacy_settings'])
        author_u = User.objects.filter(username__iexact=reply_author_uname).first() if reply_author_uname else owner_user
        _record_admin_reversion(author_u, request.user, action_type, f'Respuesta eliminada del muro de @{owner_user.username}')
        return Response({'status': 'reverted', 'message': 'Respuesta eliminada del muro correctamente.'})

    # 3. Publicación del Tablón Social
    if action_type == 'social_post':
        post_id = str(payload.get('post_id') or '').strip()
        sp = SocialPost.objects.select_related('author').filter(id=post_id).first()
        if not sp:
            return Response({'error': 'La publicación ya fue eliminada.'}, status=status.HTTP_404_NOT_FOUND)
        author_u = sp.author
        sp.delete()
        _record_admin_reversion(author_u, request.user, action_type, f'Publicación #{post_id[:10]} eliminada del Tablón Social')
        return Response({'status': 'reverted', 'message': 'Publicación eliminada del Tablón Social.'})

    # 4. Respuesta en publicación del Tablón Social
    if action_type == 'social_reply':
        post_id = str(payload.get('post_id') or '').strip()
        rid = str(payload.get('reply_id') or '').strip()
        sp = SocialPost.objects.filter(id=post_id).first()
        if not sp:
            return Response({'error': 'La publicación padre no existe.'}, status=status.HTTP_404_NOT_FOUND)
        reps = list(sp.replies or [])
        target_rep = next((r for r in reps if isinstance(r, dict) and str(r.get('id')) == rid), None)
        if not target_rep:
            return Response({'error': 'La respuesta ya no existe.'}, status=status.HTTP_404_NOT_FOUND)
        sp.replies = [r for r in reps if not (isinstance(r, dict) and str(r.get('id')) == rid)]
        sp.save(update_fields=['replies'])
        autor_uname = str((target_rep.get('autor') or {}).get('usuario') or '')
        author_u = User.objects.filter(username__iexact=autor_uname).first() if autor_uname else sp.author
        _record_admin_reversion(author_u, request.user, action_type, 'Respuesta eliminada del Tablón Social')
        return Response({'status': 'reverted', 'message': 'Respuesta revertida del Tablón Social.'})

    # 5. Limpiar reseña/notas o eliminar entrada de Mi Lista
    if action_type in ('anime_review_clear', 'anime_list_entry'):
        entry_id = str(payload.get('entry_id') or '').strip()
        entry = UserAnimeEntry.objects.select_related('user', 'anime').filter(id=entry_id).first()
        if not entry:
            return Response({'error': 'Entrada de lista no encontrada.'}, status=status.HTTP_404_NOT_FOUND)
        u_obj = entry.user
        anime_title = entry.anime.title
        if action_type == 'anime_review_clear' and not payload.get('delete_entry'):
            entry.notes = ''
            entry.tags = []
            entry.save(update_fields=['notes', 'tags', 'updated_at'])
            _record_admin_reversion(u_obj, request.user, action_type, f'Reseña/etiquetas limpiadas en "{anime_title}"')
            return Response({'status': 'reverted', 'message': f'Reseña de @{u_obj.username} en "{anime_title}" limpiada.'})
        else:
            entry.delete()
            _record_admin_reversion(u_obj, request.user, action_type, f'Entrada "{anime_title}" quitada de su lista')
            return Response({'status': 'reverted', 'message': f'"{anime_title}" eliminado de la lista de @{u_obj.username}.'})

    # 6. Voto en Sala Grupal
    if action_type == 'room_vote':
        vote_id = str(payload.get('vote_id') or '').strip()
        vote = SharedListVote.objects.select_related('candidate__anime', 'candidate__shared_list').filter(id=vote_id).first()
        if not vote:
            return Response({'error': 'El voto ya no existe.'}, status=status.HTTP_404_NOT_FOUND)
        voter_u = User.objects.filter(username__iexact=vote.voter_name.lstrip('@')).first()
        desc = f'Voto {vote.interest_score}/10 en "{vote.candidate.anime.title}" (sala {vote.candidate.shared_list.name}) anulado'
        vote.delete()
        _record_admin_reversion(voter_u, request.user, action_type, desc)
        return Response({'status': 'reverted', 'message': desc})

    # 7. Postulación de candidato en Sala Grupal
    if action_type == 'room_candidate':
        cand_id = str(payload.get('candidate_id') or '').strip()
        cand = SharedListCandidate.objects.select_related('anime', 'shared_list').filter(id=cand_id).first()
        if not cand:
            return Response({'error': 'El candidato ya fue retirado.'}, status=status.HTTP_404_NOT_FOUND)
        sug_u = User.objects.filter(username__iexact=cand.suggested_by.lstrip('@')).first()
        desc = f'Postulación de "{cand.anime.title}" retirada de la sala "{cand.shared_list.name}"'
        cand.delete()
        _record_admin_reversion(sug_u, request.user, action_type, desc)
        return Response({'status': 'reverted', 'message': desc})

    # 8. Miembro / Creación de Sala Grupal
    if action_type == 'room_member':
        member_id = str(payload.get('member_id') or '').strip()
        mem = SharedListMember.objects.select_related('shared_list').filter(id=member_id).first()
        if not mem:
            return Response({'error': 'El registro de sala ya no existe.'}, status=status.HTTP_404_NOT_FOUND)
        mem_u = User.objects.filter(username__iexact=mem.guest_name.lstrip('@')).first()
        room_name = mem.shared_list.name
        if payload.get('delete_room') and mem.role == 'owner':
            mem.shared_list.delete()
            _record_admin_reversion(mem_u, request.user, action_type, f'Sala "{room_name}" eliminada')
            return Response({'status': 'reverted', 'message': f'Sala "{room_name}" eliminada.'})
        mem.delete()
        _record_admin_reversion(mem_u, request.user, action_type, f'Participación retirada de sala "{room_name}"')
        return Response({'status': 'reverted', 'message': f'Usuario retirado de la sala "{room_name}".'})

    # 9. Amistad o Solicitud de Amistad
    if action_type == 'friendship':
        u_a = payload.get('user_a_id')
        u_b = payload.get('user_b_id')
        Friendship.objects.filter(
            (Q(user_id=u_a) & Q(friend_id=u_b)) | (Q(user_id=u_b) & Q(friend_id=u_a))
        ).delete()
        ua_obj = User.objects.filter(id=u_a).first()
        _record_admin_reversion(ua_obj, request.user, action_type, 'Vínculo de amistad revertido')
        return Response({'status': 'reverted', 'message': 'Vínculo de amistad deshecho correctamente.'})

    if action_type == 'friend_request':
        req_id = str(payload.get('request_id') or '').strip()
        rq = FriendRequest.objects.select_related('from_user', 'to_user').filter(id=req_id).first()
        if not rq:
            return Response({'error': 'La solicitud ya no existe.'}, status=status.HTTP_404_NOT_FOUND)
        from_u = rq.from_user
        rq.delete()
        _record_admin_reversion(from_u, request.user, action_type, 'Solicitud de amistad cancelada')
        return Response({'status': 'reverted', 'message': 'Solicitud de amistad cancelada.'})

    # 10. Personaje favorito
    if action_type == 'favorite_character':
        fav_id = str(payload.get('fav_id') or '').strip()
        fc = UserFavoriteCharacter.objects.select_related('user').filter(id=fav_id).first()
        if not fc:
            return Response({'error': 'El favorito ya no existe.'}, status=status.HTTP_404_NOT_FOUND)
        u_obj = fc.user
        cname = fc.character_name
        fc.delete()
        _record_admin_reversion(u_obj, request.user, action_type, f'Favorito "{cname}" revertido')
        return Response({'status': 'reverted', 'message': f'"{cname}" quitado de personajes favoritos.'})

    # 11. Reporte enviado
    if action_type == 'report_submitted':
        rep_id = payload.get('report_id')
        rep = ContentReport.objects.select_related('reporter').filter(id=rep_id).first()
        if not rep:
            return Response({'error': 'Reporte no encontrado.'}, status=status.HTTP_404_NOT_FOUND)
        rep.status = 'dismissed'
        rep.resolved_by = request.user
        rep.resolved_at = timezone.now()
        rep.save(update_fields=['status', 'resolved_by', 'resolved_at'])
        _record_admin_reversion(rep.reporter, request.user, action_type, f'Reporte #{rep.id} descartado')
        return Response({'status': 'reverted', 'message': f'Reporte #{rep.id} descartado.'})

    # 12. Retirar advertencia administrativa
    if action_type == 'moderation_warning':
        t_uid = payload.get('target_user_id')
        wid = str(payload.get('warning_id') or '').strip()
        t_user = User.objects.filter(id=t_uid).first()
        if not t_user:
            return Response({'error': 'Usuario no encontrado.'}, status=status.HTTP_404_NOT_FOUND)
        prof, _ = Profile.objects.get_or_create(user=t_user)
        prefs, _ = UserPreferences.objects.get_or_create(profile=prof)
        ps = dict(prefs.privacy_settings) if isinstance(prefs.privacy_settings, dict) else {}
        mod = dict(ps.get('moderation', {})) if isinstance(ps.get('moderation'), dict) else {}
        wh = list(mod.get('warnings_history', [])) if isinstance(mod.get('warnings_history'), list) else []
        target_w = next((w for w in wh if isinstance(w, dict) and str(w.get('id')) == wid), None)
        wh = [w for w in wh if not (isinstance(w, dict) and str(w.get('id')) == wid)]
        new_count = max(0, int(mod.get('warnings', 0) or 0) - 1)
        if not wh:
            new_count = 0
        mod['warnings_history'] = wh
        mod['warnings'] = new_count
        if t_user.is_active:
            mod['status'] = 'warned' if new_count > 0 else 'active'
        if target_w and target_w.get('notif_id'):
            notifs = list(ps.get('notifications', [])) if isinstance(ps.get('notifications'), list) else []
            ps['notifications'] = [n for n in notifs if not (isinstance(n, dict) and str(n.get('id')) == str(target_w.get('notif_id')))]
        ps['moderation'] = mod
        prefs.privacy_settings = ps
        prefs.save(update_fields=['privacy_settings'])
        _record_admin_reversion(t_user, request.user, action_type, 'Advertencia disciplinaria retirada')
        return Response({'status': 'reverted', 'message': f'Advertencia retirada a @{t_user.username}.'})

    return Response({'error': f'Acción "{action_type}" no soportada para reversión.'}, status=status.HTTP_400_BAD_REQUEST)


@api_view(['PATCH'])
@permission_classes([IsAdminUser])
def admin_edit_action_content(request):
    """
    Permite a un administrador editar o moderar en sitio el texto de un comentario,
    respuesta, publicación del Tablón o reseña de anime de cualquier usuario.
    """
    data = request.data or {}
    payload = data.get('revert_payload') if isinstance(data.get('revert_payload'), dict) else data
    action_type = str(payload.get('action_type') or data.get('action_type') or '').strip()
    new_text = str(data.get('content_text') if data.get('content_text') is not None else '').strip()

    if action_type == 'wall_comment':
        owner_uname = str(payload.get('wall_owner_username') or '').strip().lstrip('@')
        cid = str(payload.get('comment_id') or '').strip()
        owner_user = User.objects.filter(username__iexact=owner_uname).first()
        if not owner_user:
            return Response({'error': 'Dueño del muro no encontrado.'}, status=status.HTTP_404_NOT_FOUND)
        prof, _ = Profile.objects.get_or_create(user=owner_user)
        prefs, _ = UserPreferences.objects.get_or_create(profile=prof)
        ps = dict(prefs.privacy_settings) if isinstance(prefs.privacy_settings, dict) else {}
        curr = list(ps.get('wall_comments', [])) if isinstance(ps.get('wall_comments'), list) else []
        updated = False
        for c in curr:
            if isinstance(c, dict) and str(c.get('id')) == cid:
                c['content'] = new_text[:500]
                if 'has_spoiler' in data:
                    c['hasSpoiler'] = bool(data.get('has_spoiler'))
                updated = True
                break
        if not updated:
            return Response({'error': 'Comentario no encontrado.'}, status=status.HTTP_404_NOT_FOUND)
        ps['wall_comments'] = curr
        prefs.privacy_settings = ps
        prefs.save(update_fields=['privacy_settings'])
        return Response({'status': 'updated', 'message': 'Comentario del muro editado correctamente.'})

    if action_type == 'wall_reply':
        owner_uname = str(payload.get('wall_owner_username') or '').strip().lstrip('@')
        cid = str(payload.get('comment_id') or '').strip()
        rid = str(payload.get('reply_id') or '').strip()
        owner_user = User.objects.filter(username__iexact=owner_uname).first()
        if not owner_user:
            return Response({'error': 'Dueño del muro no encontrado.'}, status=status.HTTP_404_NOT_FOUND)
        prof, _ = Profile.objects.get_or_create(user=owner_user)
        prefs, _ = UserPreferences.objects.get_or_create(profile=prof)
        ps = dict(prefs.privacy_settings) if isinstance(prefs.privacy_settings, dict) else {}
        curr = list(ps.get('wall_comments', [])) if isinstance(ps.get('wall_comments'), list) else []
        updated = False
        for c in curr:
            if isinstance(c, dict) and str(c.get('id')) == cid:
                for r in (c.get('replies') or []):
                    if isinstance(r, dict) and str(r.get('id')) == rid:
                        r['content'] = new_text[:400]
                        updated = True
                        break
        if not updated:
            return Response({'error': 'Respuesta no encontrada.'}, status=status.HTTP_404_NOT_FOUND)
        ps['wall_comments'] = curr
        prefs.privacy_settings = ps
        prefs.save(update_fields=['privacy_settings'])
        return Response({'status': 'updated', 'message': 'Respuesta editada correctamente.'})

    if action_type == 'social_post':
        post_id = str(payload.get('post_id') or '').strip()
        sp = SocialPost.objects.filter(id=post_id).first()
        if not sp:
            return Response({'error': 'Publicación no encontrada.'}, status=status.HTTP_404_NOT_FOUND)
        pl = dict(sp.payload or {})
        if sp.post_type in ('recomendacion_directa', 'recomendacion_general'):
            rec = dict(pl.get('recomendacion') or {})
            rec['nota'] = new_text[:500]
            pl['recomendacion'] = rec
        elif sp.post_type == 'busco_anime':
            busq = dict(pl.get('busqueda') or {})
            busq['descripcion'] = new_text[:500]
            pl['busqueda'] = busq
        elif sp.post_type == 'encuesta':
            enc = dict(pl.get('encuesta') or {})
            enc['pregunta'] = new_text[:300]
            pl['encuesta'] = enc
        elif sp.post_type == 'invitacion_sala':
            inv = dict(pl.get('invitacion') or {})
            inv['mensaje'] = new_text[:400]
            pl['invitacion'] = inv
        elif sp.post_type == 'hito':
            hito = dict(pl.get('hito') or {})
            hito['descripcion'] = new_text[:400]
            pl['hito'] = hito
        sp.payload = pl
        sp.save(update_fields=['payload'])
        return Response({'status': 'updated', 'message': 'Texto de la publicación actualizado.'})

    if action_type == 'social_reply':
        post_id = str(payload.get('post_id') or '').strip()
        rid = str(payload.get('reply_id') or '').strip()
        sp = SocialPost.objects.filter(id=post_id).first()
        if not sp:
            return Response({'error': 'Publicación no encontrada.'}, status=status.HTTP_404_NOT_FOUND)
        reps = list(sp.replies or [])
        updated = False
        for r in reps:
            if isinstance(r, dict) and str(r.get('id')) == rid:
                r['nota'] = new_text[:400]
                updated = True
                break
        if not updated:
            return Response({'error': 'Respuesta no encontrada.'}, status=status.HTTP_404_NOT_FOUND)
        sp.replies = reps
        sp.save(update_fields=['replies'])
        return Response({'status': 'updated', 'message': 'Respuesta en El Tablón actualizada.'})

    if action_type in ('anime_review_clear', 'anime_review', 'anime_list_entry'):
        entry_id = str(payload.get('entry_id') or '').strip()
        entry = UserAnimeEntry.objects.filter(id=entry_id).first()
        if not entry:
            return Response({'error': 'Entrada de lista no encontrada.'}, status=status.HTTP_404_NOT_FOUND)
        entry.notes = new_text[:1000]
        if 'score' in data:
            raw_sc = data.get('score')
            if raw_sc in (None, '', 0, '0'):
                entry.score = None
            else:
                try:
                    entry.score = max(1, min(10, int(raw_sc)))
                except (ValueError, TypeError):
                    pass
        entry.save(update_fields=['notes', 'score', 'updated_at'])
        return Response({'status': 'updated', 'message': 'Reseña/nota del anime actualizada.'})

    return Response({'error': 'Este tipo de acción no admite edición de texto.'}, status=status.HTTP_400_BAD_REQUEST)
