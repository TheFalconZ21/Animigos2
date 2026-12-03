from django.contrib.auth.models import User
from django.db.models import Q
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated, IsAdminUser
from rest_framework.response import Response

from .models import ContentReport

VALID_CONTENT_TYPES = {'profile_wall', 'chat_message', 'recommendation', 'suggestion', 'poll', 'other'}
VALID_CATEGORIES = {'toxicity', 'spoilers', 'spam', 'other'}

CATEGORY_TO_SEVERITY = {
    'toxicity': 'high',
    'spoilers': 'medium',
    'spam': 'low',
    'other': 'medium',
}


def _resolve_reported_user(reported_username: str):
    cleaned = (reported_username or '').strip().lstrip('@')
    if not cleaned:
        return None
    return (
        User.objects.select_related('profile')
        .filter(Q(username__iexact=cleaned) | Q(profile__display_name__iexact=cleaned))
        .first()
    )


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def create_content_report_view(request):
    """Permite a cualquier usuario autenticado reportar contenido o conducta ofensiva."""
    data = request.data or {}
    content_type = str(data.get('content_type') or 'other').strip()
    if content_type not in VALID_CONTENT_TYPES:
        content_type = 'other'

    category = str(data.get('category') or 'toxicity').strip()
    if category not in VALID_CATEGORIES:
        category = 'toxicity'

    reason = str(data.get('reason') or '').strip()[:1000]
    reported_username = str(data.get('reported_username') or '').strip().lstrip('@')[:150]
    target_id = str(data.get('target_id') or '').strip()[:120]
    target_excerpt = str(data.get('target_excerpt') or '').strip()[:600]
    context_label = str(data.get('context_label') or '').strip()[:200]

    reported_user = _resolve_reported_user(reported_username)
    if reported_user and reported_user.id == request.user.id:
        return Response(
            {'error': 'No puedes reportarte a ti mismo.'},
            status=status.HTTP_400_BAD_REQUEST,
        )

    # Evitar duplicados abiertos del mismo reportante sobre el mismo elemento
    if target_id:
        existing = ContentReport.objects.filter(
            reporter=request.user,
            content_type=content_type,
            target_id=target_id,
            status='open',
        ).first()
        if existing:
            return Response(
                {
                    'id': existing.id,
                    'already_reported': True,
                    'message': 'Ya enviaste un reporte sobre este elemento. Nuestro equipo lo revisará.',
                },
                status=status.HTTP_200_OK,
            )

    severity = CATEGORY_TO_SEVERITY.get(category, 'medium')
    report = ContentReport.objects.create(
        reporter=request.user,
        reported_user=reported_user,
        reported_username=reported_username or (reported_user.username if reported_user else 'Desconocido'),
        content_type=content_type,
        category=category,
        severity=severity,
        reason=reason or 'Reporte de conducta o contenido ofensivo.',
        target_id=target_id,
        target_excerpt=target_excerpt,
        context_label=context_label or dict(ContentReport.CONTENT_TYPE_CHOICES).get(content_type, 'Plataforma'),
    )

    return Response(
        {
            'id': report.id,
            'already_reported': False,
            'message': 'Reporte enviado correctamente. Gracias por ayudar a mantener segura la comunidad.',
        },
        status=status.HTTP_201_CREATED,
    )


@api_view(['GET'])
@permission_classes([IsAdminUser])
def admin_list_reports_view(request):
    """Lista los reportes para el panel de Moderación del Admin Console con estado disciplinario real."""
    status_filter = request.query_params.get('status', 'open')
    q = str(request.query_params.get('q') or '').strip().lower()

    qs = ContentReport.objects.select_related(
        'reporter', 'reporter__profile',
        'reported_user', 'reported_user__profile', 'reported_user__profile__preferences',
        'resolved_by',
    )
    if status_filter and status_filter != 'all':
        qs = qs.filter(status=status_filter)

    items = []
    for r in qs[:150]:
        rep_user = r.reported_user
        if not rep_user and r.reported_username:
            rep_user = _resolve_reported_user(r.reported_username)

        rep_profile = getattr(rep_user, 'profile', None) if rep_user else None
        rep_prefs = getattr(rep_profile, 'preferences', None) if rep_profile else None
        ps_mod = (
            rep_prefs.privacy_settings.get('moderation', {})
            if (rep_prefs and isinstance(rep_prefs.privacy_settings, dict) and isinstance(rep_prefs.privacy_settings.get('moderation'), dict))
            else {}
        )

        if rep_user:
            rep_warnings = int(ps_mod.get('warnings', 0) or 0)
            if not rep_user.is_active:
                rep_status = 'suspended'
            else:
                rep_status = ps_mod.get('status') or ('warned' if rep_warnings > 0 else 'active')
                if rep_status == 'suspended' and rep_user.is_active:
                    rep_status = 'warned' if rep_warnings > 0 else 'active'
        else:
            rep_warnings = 0
            rep_status = 'active'

        reporter_profile = getattr(r.reporter, 'profile', None)
        reporter_name = (
            (reporter_profile.display_name if reporter_profile and reporter_profile.display_name else None)
            or r.reporter.username
        )
        reported_name = (
            (rep_profile.display_name if rep_profile and rep_profile.display_name else None)
            or (rep_user.username if rep_user else None)
            or r.reported_username
            or 'Usuario'
        )
        rep_username = rep_user.username if rep_user else r.reported_username

        if q:
            haystack = ' '.join([
                reported_name,
                rep_username or '',
                reporter_name,
                r.reason or '',
                r.target_excerpt or '',
                r.context_label or '',
            ]).lower()
            if q not in haystack:
                continue

        # Mapear 'other' a 'toxicity' para compatibilidad con las 3 categorías del dashboard de moderación
        ui_category = r.category if r.category in ('toxicity', 'spoilers', 'spam') else 'toxicity'
        items.append({
            'id': str(r.id),
            'category': ui_category,
            'contentType': r.content_type,
            'targetId': r.target_id or '',
            'reportedUserId': f'user_{rep_user.id}' if rep_user else (rep_username or f'ext_{r.id}'),
            'reportedUserRawId': rep_user.id if rep_user else None,
            'reportedUserName': reported_name,
            'reportedUserUsername': rep_username,
            'reportedUserEmail': rep_user.email if rep_user else '',
            'reportedUserAvatar': (rep_profile.avatar_url if rep_profile and rep_profile.avatar_url else ''),
            'reportedUserStatus': rep_status,
            'reportedUserWarnings': rep_warnings,
            'reporterName': reporter_name,
            'reporterUsername': r.reporter.username,
            'reason': r.reason,
            'context': r.context_label or r.get_content_type_display(),
            'targetComment': r.target_excerpt,
            'timestamp': r.created_at.strftime('%d/%m/%Y %H:%M'),
            'severity': r.severity,
            'status': r.status,
            'resolvedBy': r.resolved_by.username if r.resolved_by else None,
            'resolvedAt': r.resolved_at.strftime('%d/%m/%Y %H:%M') if r.resolved_at else None,
        })

    return Response({'reports': items, 'count': len(items)})


def _purge_reported_content(report: ContentReport) -> bool:
    """Elimina de PostgreSQL el comentario de muro o publicación del Tablón asociada a un reporte."""
    from .models import SocialPost, UserPreferences

    purged = False
    target_id = str(report.target_id or '').strip()
    excerpt = str(report.target_excerpt or '').strip()

    # 1. Comentario o respuesta en Muro de Perfil
    if report.content_type == 'profile_wall' or target_id.startswith(('c_', 'r_')):
        for prefs in UserPreferences.objects.exclude(privacy_settings={}).iterator():
            ps = prefs.privacy_settings if isinstance(prefs.privacy_settings, dict) else {}
            wc = ps.get('wall_comments')
            if not isinstance(wc, list) or not wc:
                continue
            changed = False
            new_wc = []
            for c in wc:
                if not isinstance(c, dict):
                    continue
                cid = str(c.get('id') or '')
                c_text = str(c.get('content') or '')
                match_comment = (target_id and cid == target_id) or (
                    not target_id and excerpt and excerpt[:60].lower() in c_text.lower()
                )
                if match_comment:
                    changed = True
                    purged = True
                    continue
                replies = c.get('replies')
                if isinstance(replies, list) and replies:
                    new_replies = []
                    for rep in replies:
                        if not isinstance(rep, dict):
                            continue
                        rid = str(rep.get('id') or '')
                        r_text = str(rep.get('content') or '')
                        match_rep = (target_id and rid == target_id) or (
                            not target_id and excerpt and excerpt[:60].lower() in r_text.lower()
                        )
                        if match_rep:
                            changed = True
                            purged = True
                            continue
                        new_replies.append(rep)
                    if len(new_replies) != len(replies):
                        c = {**c, 'replies': new_replies}
                new_wc.append(c)
            if changed:
                ps_copy = dict(ps)
                ps_copy['wall_comments'] = new_wc
                prefs.privacy_settings = ps_copy
                prefs.save(update_fields=['privacy_settings'])

    # 2. Publicación o respuesta en el Tablón Social
    if target_id:
        deleted_count, _ = SocialPost.objects.filter(id=target_id).delete()
        if deleted_count > 0:
            purged = True
        else:
            for sp in SocialPost.objects.exclude(replies=[]):
                reps = sp.replies if isinstance(sp.replies, list) else []
                filtered = [x for x in reps if not (isinstance(x, dict) and str(x.get('id') or '') == target_id)]
                if len(filtered) != len(reps):
                    sp.replies = filtered
                    sp.save(update_fields=['replies'])
                    purged = True

    return purged


@api_view(['POST'])
@permission_classes([IsAdminUser])
def admin_resolve_report_view(request, report_id):
    """Marca un reporte como resuelto/descartado y opcionalmente purga el contenido infractor en PostgreSQL."""
    try:
        report = ContentReport.objects.get(id=report_id)
    except ContentReport.DoesNotExist:
        return Response({'error': 'Reporte no encontrado.'}, status=status.HTTP_404_NOT_FOUND)

    data = request.data or {}
    action = str(data.get('action') or 'resolved').strip()
    purge_content = bool(data.get('purge_content', False))

    purged = False
    if purge_content:
        purged = _purge_reported_content(report)

    if action == 'reopen':
        report.status = 'open'
        report.resolved_by = None
        report.resolved_at = None
    else:
        report.status = 'dismissed' if action == 'dismissed' else 'resolved'
        report.resolved_by = request.user
        report.resolved_at = timezone.now()
    report.save(update_fields=['status', 'resolved_by', 'resolved_at'])

    return Response({'id': str(report.id), 'status': report.status, 'purged': purged})
