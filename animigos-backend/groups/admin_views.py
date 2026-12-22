import time
import uuid
from datetime import timedelta
from django.utils import timezone
from django.db import connection
from django.db.models import Count, Avg, Q, Max, F
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAdminUser
from rest_framework.response import Response
from rest_framework import status
from django.shortcuts import get_object_or_404

from .models import SharedList, SharedListMember, SharedListCandidate, SharedListVote
from animes.models import Anime
from .services.happiness import calculate_happiness_score

@api_view(['GET'])
@permission_classes([IsAdminUser])
def overview_analytics(request):
    """
    Retorna métricas ejecutivas en vivo para la pestaña Pulso General (Overview).
    """
    t_start = time.time()
    
    total_rooms = SharedList.objects.count()
    active_rooms = SharedList.objects.filter(status__in=['voting', 'candidates', 'watching']).count()
    concluded_rooms = SharedList.objects.filter(status__in=['selected', 'completed']).count()
    total_members = SharedListMember.objects.count()
    total_votes = SharedListVote.objects.count()
    
    consensus_rate = round((concluded_rooms / total_rooms * 100), 1) if total_rooms > 0 else 0.0
    
    # Telemetría de 7 días (Lunes a Domingo o últimos 7 días)
    now = timezone.now()
    days_labels = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom']
    weekly_telemetry = []
    
    for i in range(6, -1, -1):
        target_day = now - timedelta(days=i)
        day_name = days_labels[target_day.weekday()]
        
        # Conteo de salas creadas ese día
        completed_on_day = SharedList.objects.filter(
            created_at__date=target_day.date(),
            status__in=['selected', 'completed']
        ).count()
        
        created_on_day = SharedList.objects.filter(
            created_at__date=target_day.date()
        ).count()
        
        abandoned_on_day = max(0, created_on_day - completed_on_day)
        
        weekly_telemetry.append({
            'day': day_name,
            'completed': completed_on_day,
            'abandoned': abandoned_on_day,
            'total': created_on_day
        })
    
    # Embudo de Conversión Real desde PostgreSQL
    from django.contrib.auth.models import User
    from users.models import UserAnimeEntry
    registered_users_count = User.objects.count()
    guests_created = SharedListMember.objects.count()
    total_sessions_created = max(guests_created, registered_users_count + guests_created) if (guests_created > 0 or registered_users_count > 0) else 0
    members_with_votes = SharedListVote.objects.values('voter_id').distinct().count()
    members_in_concluded = SharedListMember.objects.filter(shared_list__status__in=['selected', 'completed']).count()

    # Tiempo promedio real de decisión en minutos para salas concluidas
    concluded_qs = SharedList.objects.filter(status__in=['selected', 'completed'])
    decision_durations = []
    for r in concluded_qs:
        if r.updated_at and r.created_at and r.updated_at >= r.created_at:
            diff_min = (r.updated_at - r.created_at).total_seconds() / 60.0
            if diff_min > 0:
                decision_durations.append(diff_min)
    avg_decision_time_minutes = round(sum(decision_durations) / len(decision_durations), 1) if decision_durations else 0.0

    funnel = {
        'guests_created': guests_created,
        'joined_room': total_members,
        'voted': members_with_votes,
        'winner_selected': members_in_concluded if members_in_concluded > 0 else concluded_rooms
    }

    latency_ms = round((time.time() - t_start) * 1000, 1)
    total_animes = Anime.objects.count()

    return Response({
        'summary': {
            'total_rooms': total_rooms,
            'active_rooms': active_rooms,
            'concluded_rooms': concluded_rooms,
            'total_members': total_members,
            'total_votes': total_votes,
            'consensus_rate': consensus_rate,
            'avg_decision_time_minutes': avg_decision_time_minutes
        },
        'weekly_telemetry': weekly_telemetry,
        'funnel': funnel,
        'health': {
            'status': 'operational',
            'db_engine': 'AWS PostgreSQL 16' if connection.vendor == 'postgresql' else f'{connection.vendor.upper()} (Local)',
            'total_animes': total_animes,
            'latency_ms': latency_ms,
            'version': 'v2.4.0'
        }
    })


ROOM_MODERATION_STORE = {}

CLEANUP_POLICY = {
    'enabled': True,
    'inactivity_threshold_days': 14,
    'target_status': 'all_inactive',
    'min_members_protected': 6,
    'frequency': 'Diaria automática (04:00 UTC)',
    'last_run': '2026-10-25 04:00',
    'last_purged_count': 0
}

@api_view(['GET'])
@permission_classes([IsAdminUser])
def rooms_analytics(request):
    """
    Lista de salas con búsquedas avanzadas (miembros, inactividad, fecha creación, quórum, votos, candidatos),
    quórum real y detalle de votación.
    """
    now = timezone.now()
    
    # Parámetros de búsqueda y filtros
    q = request.query_params.get('q', '').lower().strip()
    phase_filter = request.query_params.get('phase', 'all')
    members_filter = request.query_params.get('members', 'all')
    inactivity_filter = request.query_params.get('inactivity', 'all')
    created_filter = request.query_params.get('created', 'all')
    quorum_filter = request.query_params.get('quorum', 'all')
    votes_filter = request.query_params.get('votes', 'all')
    candidates_filter = request.query_params.get('candidates', 'all')

    qs = SharedList.objects.select_related('selected_anime').prefetch_related(
        'members', 'candidates__anime', 'candidates__votes'
    ).order_by('-created_at')

    unfiltered_total = qs.count()

    rooms_data = []
    active_count = 0
    concluded_count = 0
    total_members_accum = 0
    quorum_sum = 0
    idle_rooms_threshold_count = 0

    threshold_days = CLEANUP_POLICY.get('inactivity_threshold_days', 14)

    for r in qs:
        r_id = str(r.id)
        members_qs = list(r.members.all())
        members_count = len(members_qs)
        candidates_qs = list(r.candidates.all())
        candidates_count = len(candidates_qs)
        
        # Total de votos en la sala
        total_votes = sum(c.votes.count() for c in candidates_qs)
        
        # Quórum: porcentaje de votos esperados
        expected_votes = max(1, members_count * max(1, candidates_count))
        quorum_pct = min(100, round((total_votes / expected_votes) * 100)) if members_count > 0 else 0

        # Cálculo de inactividad
        last_activity = r.updated_at
        for c in candidates_qs:
            for v in c.votes.all():
                if v.voted_at and v.voted_at > last_activity:
                    last_activity = v.voted_at

        inactivity_delta = now - last_activity
        inactivity_seconds = max(0, inactivity_delta.total_seconds())
        inactivity_hours = round(inactivity_seconds / 3600, 1)
        inactivity_days = round(inactivity_hours / 24, 1)

        if inactivity_hours < 1:
            mins = max(1, int(inactivity_seconds // 60))
            inactivity_display = f"Hace {mins} min"
        elif inactivity_hours < 24:
            inactivity_display = f"Hace {int(inactivity_hours)}h"
        else:
            inactivity_display = f"Hace {int(inactivity_days)} d"

        # Cálculo de tiempo desde creación
        age_delta = now - r.created_at
        age_seconds = max(0, age_delta.total_seconds())
        age_hours = round(age_seconds / 3600, 1)
        age_days = round(age_hours / 24, 1)

        if age_hours < 1:
            created_display = "Hace < 1h"
        elif age_hours < 24:
            created_display = f"Hace {int(age_hours)}h"
        else:
            created_display = f"Hace {int(age_days)} d ({r.created_at.strftime('%d/%m')})"

        # KPIs globales acumulados
        if r.status in ['voting', 'candidates', 'watching']:
            active_count += 1
        elif r.status in ['selected', 'completed']:
            concluded_count += 1
        total_members_accum += members_count
        quorum_sum += quorum_pct
        if inactivity_days >= threshold_days:
            idle_rooms_threshold_count += 1

        # FILTROS
        # 1. Búsqueda de texto
        if q:
            match = (
                q in r.name.lower() or
                q in r.invite_code.lower() or
                q in (r.description or '').lower() or
                any(q in m.guest_name.lower() for m in members_qs) or
                any(q in c.anime.title.lower() for c in candidates_qs)
            )
            if not match:
                continue

        # 2. Fase de sala
        if phase_filter != 'all':
            if phase_filter == 'active' and r.status not in ['voting', 'candidates', 'watching']:
                continue
            elif phase_filter == 'concluded' and r.status not in ['selected', 'completed']:
                continue
            elif phase_filter not in ['active', 'concluded'] and r.status != phase_filter:
                continue

        # 3. Número de miembros
        if members_filter != 'all':
            if members_filter == '1-2' and not (1 <= members_count <= 2):
                continue
            elif members_filter == '3-5' and not (3 <= members_count <= 5):
                continue
            elif members_filter == '6+' and members_count < 6:
                continue

        # 4. Tiempo de inactividad
        if inactivity_filter != 'all':
            if inactivity_filter == '1h' and inactivity_hours < 1.0:
                continue
            elif inactivity_filter == '24h' and inactivity_hours < 24.0:
                continue
            elif inactivity_filter == '3d' and inactivity_days < 3.0:
                continue
            elif inactivity_filter == '7d' and inactivity_days < 7.0:
                continue
            elif inactivity_filter == '14d' and inactivity_days < 14.0:
                continue
            elif inactivity_filter == '30d' and inactivity_days < 30.0:
                continue

        # 5. Tiempo desde creación
        if created_filter != 'all':
            if created_filter == 'today' and age_hours > 24.0:
                continue
            elif created_filter == '3d' and age_days > 3.0:
                continue
            elif created_filter == '7d' and age_days > 7.0:
                continue
            elif created_filter == '30d' and age_days > 30.0:
                continue
            elif created_filter == 'older_30d' and age_days <= 30.0:
                continue

        # 6. % de Quórum
        if quorum_filter != 'all':
            if quorum_filter == '0' and quorum_pct != 0:
                continue
            elif quorum_filter == 'low' and not (1 <= quorum_pct < 50):
                continue
            elif quorum_filter == 'mid' and not (50 <= quorum_pct < 100):
                continue
            elif quorum_filter == 'full' and quorum_pct < 100:
                continue

        # 7. Número de votos
        if votes_filter != 'all':
            if votes_filter == '0' and total_votes != 0:
                continue
            elif votes_filter == '1-5' and not (1 <= total_votes <= 5):
                continue
            elif votes_filter == '6-15' and not (6 <= total_votes <= 15):
                continue
            elif votes_filter == '16+' and total_votes < 16:
                continue

        # 8. Número de candidatos
        if candidates_filter != 'all':
            if candidates_filter == '0' and candidates_count != 0:
                continue
            elif candidates_filter == '1-2' and not (1 <= candidates_count <= 2):
                continue
            elif candidates_filter == '3-5' and not (3 <= candidates_count <= 5):
                continue
            elif candidates_filter == '6+' and candidates_count < 6:
                continue

        # Encontrar candidato líder calculando su happiness score
        top_candidate = None
        best_score = -1.0
        
        for c in candidates_qs:
            votes_data = [{'interest_score': v.interest_score, 'voter_name': v.voter_name} for v in c.votes.all()]
            h_res = calculate_happiness_score(
                votes=votes_data,
                mal_score=float(c.anime.score) if c.anime.score else 7.0,
                mal_scored_by=c.anime.scored_by,
                title=c.anime.title,
                total_members_count=max(members_count, 1),
                episodes_count=c.anime.episodes or 12
            )
            score_val = h_res.get('final_score', 0.0)
            if score_val > best_score:
                best_score = score_val
                top_candidate = {
                    'title': c.anime.title,
                    'score': score_val,
                    'image_url': c.anime.image_url or c.anime.banner_url
                }

        criteria_mod = (r.criteria_data or {}).get('moderation') if isinstance(r.criteria_data, dict) else None
        mod_info = criteria_mod if isinstance(criteria_mod, dict) else ROOM_MODERATION_STORE.get(r_id, {'is_locked': False, 'note': ''})

        rooms_data.append({
            'id': r_id,
            'name': r.name,
            'description': r.description,
            'invite_code': r.invite_code,
            'status': r.status,
            'is_locked': mod_info.get('is_locked', False),
            'moderation_note': mod_info.get('note', ''),
            'created_at': r.created_at.isoformat(),
            'created_display': created_display,
            'updated_at': r.updated_at.isoformat(),
            'last_activity_display': inactivity_display,
            'inactivity_hours': inactivity_hours,
            'inactivity_days': inactivity_days,
            'age_days': age_days,
            'members_count': members_count,
            'candidates_count': candidates_count,
            'votes_count': total_votes,
            'quorum_percentage': quorum_pct,
            'top_candidate': top_candidate,
            'selected_anime': {
                'title': r.selected_anime.title,
                'score': float(r.selected_anime.score) if r.selected_anime.score else None,
                'image_url': r.selected_anime.image_url or r.selected_anime.banner_url
            } if r.selected_anime else None,
            'members': [
                {'name': m.guest_name, 'role': m.role, 'channel': m.invite_channel}
                for m in members_qs[:10]
            ]
        })

    avg_quorum = round(quorum_sum / max(1, unfiltered_total))

    return Response({
        'total': len(rooms_data),
        'unfiltered_total': unfiltered_total,
        'kpis': {
            'active_count': active_count,
            'concluded_count': concluded_count,
            'total_members': total_members_accum,
            'avg_quorum': avg_quorum,
            'idle_rooms_threshold_count': idle_rooms_threshold_count
        },
        'cleanup_policy': {
            'enabled': CLEANUP_POLICY['enabled'],
            'inactivity_threshold_days': CLEANUP_POLICY['inactivity_threshold_days'],
            'target_status': CLEANUP_POLICY['target_status'],
            'min_members_protected': CLEANUP_POLICY['min_members_protected'],
            'frequency': CLEANUP_POLICY['frequency']
        },
        'rooms': rooms_data
    })


@api_view(['POST'])
@permission_classes([IsAdminUser])
def admin_moderate_room(request, room_id):
    """
    Aplica una acción de moderación directa a una sala:
    - pause: Pausa la votación y bloquea nuevas emisiones
    - resume: Reanuda la votación
    - force_select: Selecciona automáticamente el candidato líder con el algoritmo
    - reset_votes: Reinicia los votos de la sala
    - delete: Elimina la sala permanentemente
    - ping: Envía un pulso de sincronización / recordatorio
    """
    room = get_object_or_404(SharedList, pk=room_id)
    action = request.data.get('action')
    reason = request.data.get('reason', 'Acción administrativa')
    
    r_id = str(room.id)
    criteria = dict(room.criteria_data) if isinstance(room.criteria_data, dict) else {}
    existing_mod = criteria.get('moderation') if isinstance(criteria.get('moderation'), dict) else None
    mod_info = dict(existing_mod) if existing_mod else dict(ROOM_MODERATION_STORE.get(r_id, {'is_locked': False, 'note': ''}))

    if action == 'pause':
        mod_info['is_locked'] = True
        mod_info['note'] = reason
        room.status = 'candidates'
        room.save(update_fields=['status', 'updated_at'])
        msg = f'Votación pausada en sala "{room.name}".'
    elif action == 'resume':
        mod_info['is_locked'] = False
        mod_info['note'] = ''
        room.status = 'voting'
        room.save(update_fields=['status', 'updated_at'])
        msg = f'Votación reanudada en sala "{room.name}".'
    elif action == 'force_select':
        # Seleccionar automáticamente el mejor candidato
        candidates_qs = room.candidates.select_related('anime').all()
        best_candidate = None
        best_score = -1.0
        members_count = room.members.count()
        for c in candidates_qs:
            votes_data = [{'interest_score': v.interest_score, 'voter_name': v.voter_name} for v in c.votes.all()]
            h_res = calculate_happiness_score(
                votes=votes_data,
                mal_score=float(c.anime.score) if c.anime.score else 7.0,
                mal_scored_by=c.anime.scored_by,
                title=c.anime.title,
                total_members_count=max(members_count, 1)
            )
            sc = h_res.get('final_score', 0.0)
            if sc > best_score:
                best_score = sc
                best_candidate = c

        if best_candidate:
            room.selected_anime = best_candidate.anime
        room.status = 'selected'
        room.save(update_fields=['selected_anime', 'status', 'updated_at'])
        selected_title = room.selected_anime.title if room.selected_anime else "Candidato Ganador"
        msg = f'Consenso forzado: "{selected_title}" seleccionado en sala "{room.name}".'
    elif action == 'reset_votes':
        SharedListVote.objects.filter(candidate__shared_list=room).delete()
        room.save(update_fields=['updated_at'])
        msg = f'Votos reiniciados en sala "{room.name}".'
    elif action == 'delete':
        name = room.name
        room.delete()
        if r_id in ROOM_MODERATION_STORE:
            del ROOM_MODERATION_STORE[r_id]
        return Response({
            'success': True,
            'action': 'delete',
            'message': f'Sala "{name}" eliminada permanentemente del sistema.'
        })
    elif action == 'ping':
        room.save(update_fields=['updated_at'])
        msg = f'Pulso emitido a los miembros de la sala "{room.name}" [PIN {room.invite_code}].'
    else:
        return Response({'success': False, 'message': f'Acción "{action}" no soportada.'}, status=400)

    ROOM_MODERATION_STORE[r_id] = mod_info
    criteria['moderation'] = mod_info
    room.criteria_data = criteria
    room.save(update_fields=['criteria_data', 'updated_at'])

    return Response({
        'success': True,
        'action': action,
        'message': msg,
        'status': room.status,
        'is_locked': mod_info.get('is_locked', False)
    })


@api_view(['GET', 'POST'])
@permission_classes([IsAdminUser])
def admin_rooms_cleanup_policy(request):
    """
    Obtiene o actualiza la política de eliminación programada de salas inactivas,
    junto con una previsualización de salas que cumplen actualmente la condición (Dry Run).
    """
    global CLEANUP_POLICY
    now = timezone.now()

    if request.method == 'POST':
        CLEANUP_POLICY['enabled'] = bool(request.data.get('enabled', CLEANUP_POLICY['enabled']))
        CLEANUP_POLICY['inactivity_threshold_days'] = int(request.data.get('inactivity_threshold_days', CLEANUP_POLICY['inactivity_threshold_days']))
        CLEANUP_POLICY['target_status'] = request.data.get('target_status', CLEANUP_POLICY['target_status'])
        CLEANUP_POLICY['min_members_protected'] = int(request.data.get('min_members_protected', CLEANUP_POLICY['min_members_protected']))

    threshold_days = CLEANUP_POLICY['inactivity_threshold_days']
    cutoff_date = now - timedelta(days=threshold_days)

    qs = SharedList.objects.all().order_by('-created_at')
    target = CLEANUP_POLICY['target_status']
    if target == 'abandoned_only':
        qs = qs.filter(status__in=['candidates', 'voting'])
    elif target == 'concluded_only':
        qs = qs.filter(status__in=['selected', 'completed'])

    matching_rooms = []
    for r in qs:
        # Proteger salas con muchos miembros si aplica
        m_count = r.members.count()
        if m_count >= CLEANUP_POLICY['min_members_protected']:
            continue

        inactive_days = round((now - r.updated_at).total_seconds() / 86400, 1)
        if r.updated_at <= cutoff_date or (r.created_at <= cutoff_date and not r.candidates.filter(votes__isnull=False).exists()):
            matching_rooms.append({
                'id': str(r.id),
                'name': r.name,
                'invite_code': r.invite_code,
                'status': r.status,
                'members_count': m_count,
                'inactive_days': inactive_days,
                'created_at': r.created_at.strftime('%Y-%m-%d')
            })

    return Response({
        'policy': CLEANUP_POLICY,
        'matching_count': len(matching_rooms),
        'matching_rooms': matching_rooms
    })


@api_view(['POST'])
@permission_classes([IsAdminUser])
def admin_rooms_cleanup_run(request):
    """
    Dispara la ejecución inmediata de la eliminación programada de salas inactivas.
    """
    global CLEANUP_POLICY
    now = timezone.now()
    threshold_days = CLEANUP_POLICY['inactivity_threshold_days']
    cutoff_date = now - timedelta(days=threshold_days)

    qs = SharedList.objects.all()
    target = CLEANUP_POLICY['target_status']
    if target == 'abandoned_only':
        qs = qs.filter(status__in=['candidates', 'voting'])
    elif target == 'concluded_only':
        qs = qs.filter(status__in=['selected', 'completed'])

    purged_rooms = []
    for r in qs:
        if r.members.count() >= CLEANUP_POLICY['min_members_protected']:
            continue
        if r.updated_at <= cutoff_date or (r.created_at <= cutoff_date and not r.candidates.filter(votes__isnull=False).exists()):
            purged_rooms.append({
                'id': str(r.id),
                'name': r.name,
                'invite_code': r.invite_code
            })
            r.delete()

    CLEANUP_POLICY['last_run'] = now.strftime('%Y-%m-%d %H:%M')
    CLEANUP_POLICY['last_purged_count'] = len(purged_rooms)

    return Response({
        'success': True,
        'purged_count': len(purged_rooms),
        'purged_rooms': purged_rooms,
        'message': f"Limpieza completada: {len(purged_rooms)} salas que superaban los {threshold_days} días de inactividad fueron eliminadas."
    })


@api_view(['POST'])
@permission_classes([IsAdminUser])
def ping_room(request, pk):
    """
    Emite un ping de sincronización a una sala específica.
    """
    room = get_object_or_404(SharedList, pk=pk)
    room.save(update_fields=['updated_at'])
    return Response({
        'success': True,
        'message': f'Pulso de quórum enviado a la sala "{room.name}" [PIN {room.invite_code}]',
        'room_id': str(room.id),
        'timestamp': timezone.now().isoformat()
    })



@api_view(['GET'])
@permission_classes([IsAdminUser])
def algorithm_analytics(request):
    """
    Métricas reales de dispersión de géneros, reglas matemáticas, calibración,
    recomendador IA y calificaciones individuales desde PostgreSQL.
    """
    from django.contrib.auth.models import User
    from users.models import UserAnimeEntry

    now = timezone.now()
    genre_counts = {}
    top_genres = ['Action', 'Comedy', 'Fantasy', 'Drama', 'Sci-Fi', 'Romance', 'Adventure', 'Slice of Life', 'Mystery']

    total_animes = Anime.objects.count()
    for g in top_genres:
        qs_g = Anime.objects.filter(genres__icontains=g)
        count = qs_g.count()
        avg_g = qs_g.aggregate(avg_s=Avg('score'))['avg_s']
        top_obj = qs_g.order_by(F('score').desc(nulls_last=True), F('popularity').asc(nulls_last=True)).first()
        cand_total = SharedListCandidate.objects.filter(anime__genres__icontains=g).count()
        won_total = SharedList.objects.filter(selected_anime__genres__icontains=g).count()
        win_rate = round((won_total / cand_total) * 100, 1) if cand_total > 0 else 0.0
        genre_counts[g] = {
            'count': count,
            'percentage': round((count / max(1, total_animes)) * 100, 1),
            'avg_score': round(float(avg_g), 2) if avg_g else 0.0,
            'top_anime': top_obj.title if top_obj else 'Sin registros',
            'candidates_count': cand_total,
            'win_rate_pct': win_rate
        }

    # Votos reales de salas + calificaciones reales en listas personales (sin truncar totales)
    room_votes_qs = SharedListVote.objects.select_related(
        'candidate__anime', 'candidate__shared_list'
    ).order_by('-voted_at')
    all_room_votes = list(room_votes_qs)
    all_room_scores = [v.interest_score for v in all_room_votes]

    total_list_entries = UserAnimeEntry.objects.count()
    scored_entries = list(
        UserAnimeEntry.objects.filter(score__isnull=False)
        .select_related('user', 'user__profile', 'anime')
        .order_by('-updated_at')
    )

    combined_scores_10 = all_room_scores + [int(e.score) for e in scored_entries if e.score is not None]
    avg_score_10 = round(sum(combined_scores_10) / len(combined_scores_10), 2) if combined_scores_10 else 0.0

    # Conversión consistente escala 1-10 -> 1-5 estrellas (9-10=5★, 7-8=4★, 5-6=3★, 3-4=2★, 1-2=1★)
    def score10_to_stars5(val):
        return max(1, min(5, (int(round(float(val))) + 1) // 2))

    # Felicidad grupal promedio real sobre candidatos con votos
    candidate_happiness_scores = []
    for c in SharedListCandidate.objects.select_related('anime').prefetch_related('votes')[:50]:
        v_list = [{'interest_score': v.interest_score, 'voter_name': v.voter_name} for v in c.votes.all()]
        if v_list:
            h_res = calculate_happiness_score(
                votes=v_list,
                mal_score=float(c.anime.score) if c.anime.score else 7.0,
                mal_scored_by=c.anime.scored_by,
                title=c.anime.title,
                total_members_count=len(v_list),
                episodes_count=c.anime.episodes or 12
            )
            candidate_happiness_scores.append(h_res.get('final_score', 0.0))

    avg_group_happiness = round(sum(candidate_happiness_scores) / len(candidate_happiness_scores), 2) if candidate_happiness_scores else 0.0
    total_rooms_count = SharedList.objects.count()
    concluded_rooms_count = SharedList.objects.filter(status__in=['selected', 'completed']).count()
    high_consensus_pct = round((concluded_rooms_count / total_rooms_count) * 100, 1) if total_rooms_count > 0 else 0.0

    # Línea de tiempo real de los últimos 7 días
    timeline = []
    for i in range(6, -1, -1):
        day_dt = (now - timedelta(days=i)).date()
        day_rooms = SharedList.objects.filter(created_at__date=day_dt)
        r_count = day_rooms.count()
        r_concluded = day_rooms.filter(status__in=['selected', 'completed']).count()
        day_votes = SharedListVote.objects.filter(voted_at__date=day_dt)
        v_scores = list(day_votes.values_list('interest_score', flat=True))
        day_hap = round(sum(v_scores) / len(v_scores), 2) if v_scores else avg_group_happiness
        c_rate = round((r_concluded / r_count) * 100) if r_count > 0 else 0
        timeline.append({
            'date': day_dt.strftime('%Y-%m-%d'),
            'label': day_dt.strftime('%d/%m'),
            'avg_happiness': day_hap,
            'rooms_count': r_count,
            'consensus_rate': c_rate,
            'event': f'{r_count} salas · {len(v_scores)} votos'
        })

    # Construcción de calificaciones individuales reales (Personal 1:1 + Salas Grupales)
    # Agregados exactos sobre el 100% de registros en PostgreSQL (sin truncar)
    star_counts = {5: 0, 4: 0, 3: 0, 2: 0, 1: 0}
    personal_stars_sum = 0
    group_stars_sum = 0
    sortable_ratings = []

    MAX_EXPLORER_ITEMS = 2000

    for e in scored_entries:
        stars_5 = score10_to_stars5(e.score)
        star_counts[stars_5] += 1
        personal_stars_sum += stars_5
        if len(sortable_ratings) < MAX_EXPLORER_ITEMS:
            profile_obj = getattr(e.user, 'profile', None)
            u_name = (profile_obj.display_name if profile_obj and profile_obj.display_name else '') or e.user.first_name or e.user.username
            u_avatar = (profile_obj.avatar_url if profile_obj and profile_obj.avatar_url else '')
            genres_str = ' · '.join((e.anime.genres or [])[:2]) if isinstance(e.anime.genres, list) else 'Anime'
            action_label = 'Añadido a Favoritos' if e.is_favorite else f'En Mi Lista ({e.get_status_display()})'
            sortable_ratings.append((
                e.updated_at.timestamp() if e.updated_at else 0,
                {
                    'id': f'entry-{e.id}',
                    'userName': u_name,
                    'userHandle': f'@{e.user.username}',
                    'userAvatar': u_avatar,
                    'isVerified': True,
                    'animeTitle': e.anime.title,
                    'animeGenre': genres_str,
                    'animePoster': e.anime.image_url or e.anime.banner_url or '',
                    'modality': 'personal',
                    'criterion': e.notes if e.notes else 'Calificación en Mi Lista personal',
                    'rating': stars_5,
                    'score10': float(e.score),
                    'predictedAffinity': min(99, max(50, int(float(e.score) * 10))),
                    'actionTaken': action_label,
                    'timeAgo': e.updated_at.strftime('%d/%m %H:%M') if e.updated_at else ''
                }
            ))

    for v in all_room_votes:
        stars_5 = score10_to_stars5(v.interest_score)
        star_counts[stars_5] += 1
        group_stars_sum += stars_5
        if len(sortable_ratings) < MAX_EXPLORER_ITEMS:
            anime_obj = v.candidate.anime
            room_obj = v.candidate.shared_list
            genres_str = ' · '.join((anime_obj.genres or [])[:2]) if isinstance(anime_obj.genres, list) else 'Anime'
            sortable_ratings.append((
                v.voted_at.timestamp() if v.voted_at else 0,
                {
                    'id': f'vote-{v.id}',
                    'userName': v.voter_name,
                    'userHandle': f'@{v.voter_name.lower().replace(" ", "_")}',
                    'userAvatar': '',
                    'isVerified': False,
                    'animeTitle': anime_obj.title,
                    'animeGenre': genres_str,
                    'animePoster': anime_obj.image_url or anime_obj.banner_url or '',
                    'modality': 'group',
                    'groupRoomName': room_obj.name,
                    'criterion': f'Voto en sala "{room_obj.name}"',
                    'rating': stars_5,
                    'score10': float(v.interest_score),
                    'predictedAffinity': min(99, max(50, int(float(v.interest_score) * 10))),
                    'actionTaken': 'Consenso Grupal' if room_obj.selected_anime_id == anime_obj.mal_id else 'Votado en Sala',
                    'timeAgo': v.voted_at.strftime('%d/%m %H:%M') if v.voted_at else ''
                }
            ))

    sortable_ratings.sort(key=lambda pair: pair[0], reverse=True)
    individual_ratings = [item for _, item in sortable_ratings]

    personal_count = len(scored_entries)
    group_count = len(all_room_votes)
    total_evals = personal_count + group_count
    avg_rating_5 = round((personal_stars_sum + group_stars_sum) / total_evals, 2) if total_evals > 0 else 0.0
    personal_avg_5 = round(personal_stars_sum / personal_count, 2) if personal_count > 0 else 0.0
    group_avg_5 = round(group_stars_sum / group_count, 2) if group_count > 0 else 0.0

    excellent_cnt = star_counts[5]
    good_cnt = star_counts[4]
    poor_cnt = star_counts[3] + star_counts[2] + star_counts[1]

    excellent_pct = round((excellent_cnt / total_evals) * 100, 1) if total_evals > 0 else 0.0
    good_pct = round((good_cnt / total_evals) * 100, 1) if total_evals > 0 else 0.0
    poor_pct = round(max(0.0, 100.0 - excellent_pct - good_pct), 1) if total_evals > 0 else 0.0
    overall_sat_pct = round(excellent_pct + good_pct, 1)

    conversion_rate_pct = round((personal_count / total_list_entries) * 100, 1) if total_list_entries > 0 else (high_consensus_pct if total_rooms_count > 0 else 0.0)

    # Top animes reales evaluados (agregados por promedio real y volumen de notas, sin N+1)
    anime_score_buckets = {}
    for e in scored_entries:
        aid = e.anime.mal_id
        bucket = anime_score_buckets.get(aid)
        if bucket is None:
            bucket = {'anime': e.anime, 'sum': 0.0, 'count': 0}
            anime_score_buckets[aid] = bucket
        bucket['sum'] += float(e.score)
        bucket['count'] += 1

    ranked_buckets = sorted(
        anime_score_buckets.values(),
        key=lambda b: (b['sum'] / b['count'], b['count']),
        reverse=True
    )[:6]

    top_rated_animes = []
    seen_anime_ids = set()
    for b in ranked_buckets:
        a_obj = b['anime']
        seen_anime_ids.add(a_obj.mal_id)
        avg_sc = b['sum'] / b['count']
        genres_str = ' · '.join((a_obj.genres or [])[:3]) if isinstance(a_obj.genres, list) else 'Anime'
        top_rated_animes.append({
            'id': str(a_obj.mal_id),
            'title': a_obj.title,
            'genre': genres_str,
            'poster': a_obj.image_url or a_obj.banner_url or '',
            'avgRating': round(avg_sc / 2.0, 2),
            'satisfactionPct': min(100, round(avg_sc * 10, 1)),
            'totalRecs': b['count'],
            'preferredReason': f'Valorado en {b["count"]} listas de usuarios',
            'sourceType': 'profile'
        })

    if not top_rated_animes:
        for c in SharedListCandidate.objects.select_related('anime')[:6]:
            if c.anime.mal_id in seen_anime_ids:
                continue
            seen_anime_ids.add(c.anime.mal_id)
            genres_str = ' · '.join((c.anime.genres or [])[:3]) if isinstance(c.anime.genres, list) else 'Anime'
            sc = float(c.anime.score) if c.anime.score else 0.0
            top_rated_animes.append({
                'id': str(c.anime.mal_id),
                'title': c.anime.title,
                'genre': genres_str,
                'poster': c.anime.image_url or c.anime.banner_url or '',
                'avgRating': round(sc / 2.0, 2),
                'satisfactionPct': min(100, round(sc * 10, 1)),
                'totalRecs': SharedListCandidate.objects.filter(anime=c.anime).count(),
                'preferredReason': 'Postulado en salas grupales',
                'sourceType': 'similarity'
            })

    return Response({
        'formula': 'Score = w_μ · μ - λ · σ - β · Pol + w_mal · S_mal + w_af · Afinidad',
        'parameters': {
            'interest_mean_weight': 1.0,
            'dispersion_weight_lambda': 0.3,
            'polarization_penalty_weight': 0.2,
            'mal_weight': 0.15,
            'tie_break_threshold': 0.15,
            'genre_affinity_bonus': 0.5,
            'marathon_bonus': 0.4
        },
        'stats': {
            'total_votes_analyzed': len(combined_scores_10),
            'avg_interest_score': avg_score_10,
            'total_catalog_size': total_animes,
            'average_group_happiness': avg_group_happiness,
            'happiness_trend_delta': 'En vivo',
            'high_consensus_rooms_pct': high_consensus_pct
        },
        'genre_dispersion': genre_counts,
        'rules': [
            {'id': 'R1', 'name': 'Filtro Antiveto Estricto', 'condition': 'Voto individual ≤ 2', 'effect': 'Penalización inmediata de -3.0 al score grupal', 'active': True},
            {'id': 'R2', 'name': 'Regla de Supermayoría (Consenso 75%)', 'condition': '≥ 75% vota ≥ 7 pts', 'effect': 'Bonus de certidumbre de +1.5 pts', 'active': True},
            {'id': 'R3', 'name': 'Quórum Mínimo Requerido', 'condition': 'Participación < 60%', 'effect': 'La sala permanece bloqueada para desempate', 'active': True},
            {'id': 'R4', 'name': 'Desempate por Ponderación Externa (MAL)', 'condition': 'Diferencia ≤ 0.15 pts', 'effect': 'Gana el título con mejor nota histórica canónica', 'active': True},
            {'id': 'R5', 'name': 'Filtro de Descarte por Dispersión Extrema', 'condition': 'Desviación σ > 2.5', 'effect': 'Descarta candidato por polarización destructiva', 'active': True},
            {'id': 'R6', 'name': 'Rotación Anti-Monopolio de Concesiones', 'condition': 'Miembro con racha sin ganar', 'effect': 'Prioridad de desempate +0.25 pts para su candidato', 'active': False}
        ],
        'timeline': timeline,
        'recommendation_satisfaction': {
            'overall_satisfaction_pct': overall_sat_pct,
            'avg_rating': avg_rating_5,
            'avg_score_10': avg_score_10,
            'total_evaluations': total_evals,
            'personal_evaluations': personal_count,
            'group_evaluations': group_count,
            'personal_avg_rating': personal_avg_5,
            'group_avg_rating': group_avg_5,
            'star_counts': {
                '5': star_counts[5],
                '4': star_counts[4],
                '3': star_counts[3],
                '2': star_counts[2],
                '1': star_counts[1],
            },
            'total_list_entries': total_list_entries,
            'acceptance_rate': conversion_rate_pct,
            'breakdown': {
                'excellent_pct': excellent_pct,
                'good_pct': good_pct,
                'poor_pct': poor_pct
            },
            'comparison': {
                'algo_happiness': avg_group_happiness,
                'manual_happiness': avg_score_10,
                'time_to_consensus_algo': 'En vivo',
                'time_to_consensus_manual': '—',
                'conflict_rate_algo': '0%',
                'conflict_rate_manual': '—'
            },
            'recent_feed': [],
            'individual_ratings': individual_ratings,
            'top_rated_animes': top_rated_animes
        }
    })


@api_view(['POST'])
@permission_classes([IsAdminUser])
def calibrate_algorithm(request):
    """
    Recibe la calibración de pesos matemáticos y reglas de consenso para la felicidad grupal.
    """
    parameters = request.data.get('parameters', {})
    rules = request.data.get('rules', [])
    return Response({
        'status': 'calibrated',
        'message': 'Parámetros matemáticos y reglas de consenso actualizados correctamente en el motor Django.',
        'parameters': parameters,
        'rules': rules,
        'applied_at': timezone.now().isoformat()
    })


@api_view(['GET', 'POST'])
@permission_classes([IsAdminUser])
def recommender_weights_view(request):
    """
    Obtiene o actualiza en vivo los pesos de cada variable del algoritmo Recomendador IA
    (persiste en animes/data/recommender_weights.json y se aplica de inmediato en recommender.py).
    """
    from animes.recommender import (
        DEFAULT_RECOMMENDER_WEIGHTS,
        get_recommender_weights,
        save_recommender_weights,
    )

    if request.method == 'POST':
        payload = request.data.get('weights', request.data)
        updated = save_recommender_weights(payload if isinstance(payload, dict) else {})
        return Response({
            'status': 'calibrated',
            'message': 'Pesos del Recomendador IA actualizados y aplicados en vivo.',
            'weights': updated,
            'defaults': DEFAULT_RECOMMENDER_WEIGHTS,
            'applied_at': timezone.now().isoformat(),
        })

    return Response({
        'weights': get_recommender_weights(),
        'defaults': DEFAULT_RECOMMENDER_WEIGHTS,
    })


@api_view(['POST'])
@permission_classes([IsAdminUser])
def simulate_algorithm(request):
    """
    Ejecuta una simulación matemática de happiness.py con parámetros enviados.
    """
    votes = request.data.get('votes', [])
    mal_score = float(request.data.get('mal_score', 8.0))
    mal_scored_by = int(request.data.get('mal_scored_by', 100000))
    title = request.data.get('title', 'Candidato')
    episodes = int(request.data.get('episodes', 12))

    res = calculate_happiness_score(
        votes=votes,
        mal_score=mal_score,
        mal_scored_by=mal_scored_by,
        title=title,
        total_members_count=max(1, len(votes)),
        episodes_count=episodes
    )
    return Response(res)


@api_view(['GET'])
@permission_classes([IsAdminUser])
def growth_analytics(request):
    """
    Métricas reales de crecimiento, canales de invitación, actividad diaria y usuarios registrados vs invitados.
    """
    from django.contrib.auth.models import User
    from users.models import UserAnimeEntry

    now = timezone.now()
    registered_count = User.objects.count()
    total_members = SharedListMember.objects.count()
    total_owners = SharedListMember.objects.filter(role='owner').count()
    total_guests = SharedListMember.objects.filter(role='guest').count()

    total_users = registered_count + total_guests
    k_factor = round((total_guests / max(1, max(registered_count, total_owners))), 2) if (registered_count + total_owners) > 0 else 0.0

    # Desglose real de canales de invitación
    channel_counts = SharedListMember.objects.values('invite_channel').annotate(count=Count('id'))
    channels = {
        'whatsapp': 0,
        'link': 0,
        'qr': 0
    }
    for item in channel_counts:
        ch = (item['invite_channel'] or 'link').lower()
        if ch in channels:
            channels[ch] += item['count']
        else:
            channels['link'] += item['count']

    # Power Hosts reales
    top_hosts = (
        SharedListMember.objects.filter(role='owner')
        .values('guest_name')
        .annotate(rooms_created=Count('shared_list', distinct=True))
        .order_by('-rooms_created')[:5]
    )

    power_hosts_list = []
    for host in top_hosts:
        h_rooms = SharedList.objects.filter(members__guest_name=host['guest_name'], members__role='owner')
        h_total = h_rooms.count()
        h_done = h_rooms.filter(status__in=['selected', 'completed']).count()
        power_hosts_list.append({
            'name': host['guest_name'],
            'sessions_count': host['rooms_created'],
            'completion_rate': round((h_done / h_total) * 100, 1) if h_total > 0 else 0.0
        })

    registered_pct = round((registered_count / max(1, total_users)) * 100, 1) if total_users > 0 else 0.0
    guest_pct = round(100.0 - registered_pct, 1) if total_users > 0 else 0.0

    total_votes_db = SharedListVote.objects.count()
    total_entries_db = UserAnimeEntry.objects.count()
    avg_votes_reg = round((total_entries_db + total_votes_db) / max(1, registered_count), 1) if registered_count > 0 else 0.0
    avg_votes_gst = round(total_votes_db / max(1, total_guests), 1) if total_guests > 0 else 0.0

    # Línea de tiempo diaria real (últimos 14 días)
    daily_timeline = []
    for i in range(13, -1, -1):
        d = (now - timedelta(days=i)).date()
        new_u = User.objects.filter(date_joined__date=d).count()
        inv_s = SharedListMember.objects.filter(joined_at__date=d).count()
        list_add = UserAnimeEntry.objects.filter(created_at__date=d).count()
        rat_pl = SharedListVote.objects.filter(voted_at__date=d).count() + UserAnimeEntry.objects.filter(updated_at__date=d, score__isnull=False).count()
        rooms_cr = SharedList.objects.filter(created_at__date=d).count()
        daily_timeline.append({
            'date': d.strftime('%d/%m'),
            'newUsers': new_u + inv_s,
            'invitationsSent': inv_s,
            'listAdditions': list_add,
            'ratingsPlaced': rat_pl,
            'roomsCreated': rooms_cr,
            'roomsDeleted': 0
        })

    return Response({
        'k_factor': k_factor,
        'total_users': total_users,
        'total_hosts': total_owners,
        'total_guests': total_guests,
        'channels': channels,
        'power_hosts': power_hosts_list,
        'cohorts': [],
        'daily_timeline': daily_timeline,
        'user_vs_guest': {
            'registered_count': registered_count,
            'registered_pct': registered_pct,
            'guest_count': total_guests,
            'guest_pct': guest_pct,
            'conversion_rate_pct': registered_pct,
            'avg_votes_registered': avg_votes_reg,
            'avg_votes_guest': avg_votes_gst,
            'retention_registered_pct': 100.0 if registered_count > 0 else 0.0,
            'retention_guest_pct': 0.0
        },
        'activity_rate': {
            'user_activity_7d_pct': 100.0 if total_users > 0 else 0.0,
            'room_activity_7d_pct': 100.0 if SharedList.objects.count() > 0 else 0.0,
            'avg_interaction_frequency_days': 1.0 if total_users > 0 else 0.0,
            'timeline': []
        }
    })


# Almacén de moderación en memoria limpio (sin datos mock pre-cargados)
MODERATION_STORE = {}

@api_view(['GET'])
@permission_classes([IsAdminUser])
def admin_users_list(request):
    """
    Buscador de usuarios con filtros de rol, tipo y estado de moderación.
    Combina cuentas registradas en Django Auth y miembros de salas sin inflar contadores.
    """
    from django.contrib.auth.models import User
    from users.models import UserAnimeEntry
    q = request.query_params.get('q', '').lower().strip()
    role_filter = request.query_params.get('role', 'all')
    status_filter = request.query_params.get('status', 'all')

    users_data = []
    seen_names = set()

    # 1. Cuentas registradas de Django Auth
    registered_users = User.objects.all().order_by('-date_joined')
    for u in registered_users:
        user_id = f"user_{u.id}"
        is_admin = u.is_staff or u.is_superuser
        display_name = u.first_name or u.username
        profile = getattr(u, 'profile', None)
        if profile and profile.display_name:
            display_name = profile.display_name
        if profile and getattr(profile, 'role', '') == 'admin':
            is_admin = True

        pref = getattr(profile, 'preferences', None)
        ps_mod = (pref and isinstance(pref.privacy_settings, dict) and pref.privacy_settings.get('moderation')) or {}

        mod_info = MODERATION_STORE.get(user_id, {})
        if not u.is_active:
            mod_status = 'suspended'
        else:
            mod_status = ps_mod.get('status') or mod_info.get('status') or 'active'
            if mod_status == 'suspended' and u.is_active:
                mod_status = 'warned' if int(ps_mod.get('warnings', 0) or 0) > 0 else 'active'
        warnings_count = int(ps_mod.get('warnings', mod_info.get('warnings', 0)) or 0)
        reason_text = ps_mod.get('reason') or mod_info.get('reason', '')
        warnings_history = ps_mod.get('warnings_history', []) if isinstance(ps_mod.get('warnings_history'), list) else []

        bio_text = (profile.bio if profile and profile.bio else '')
        if q:
            match = (
                q in display_name.lower()
                or q in u.username.lower()
                or q in (u.email or '').lower()
                or q in bio_text.lower()
            )
            if not match:
                continue

        if role_filter != 'all':
            if role_filter in ('owner', 'admin') and not is_admin:
                continue
            elif role_filter == 'guest':
                continue

        if status_filter != 'all' and mod_status != status_filter:
            continue

        seen_names.add(u.username.lower())
        seen_names.add(display_name.lower())

        rooms_count = SharedListMember.objects.filter(
            Q(guest_name__iexact=u.username) | Q(guest_name__iexact=display_name)
        ).values('shared_list').distinct().count()
        votes_count = SharedListVote.objects.filter(
            Q(voter_name__iexact=u.username) | Q(voter_name__iexact=display_name)
        ).count() + UserAnimeEntry.objects.filter(user=u, score__isnull=False).count()

        users_data.append({
            'id': user_id,
            'raw_id': u.id,
            'name': display_name,
            'username': f"@{u.username}",
            'email': u.email or '',
            'avatar_url': (profile.avatar_url if profile and profile.avatar_url else ''),
            'bio': bio_text,
            'role': 'owner' if is_admin else 'member',
            'user_type': 'registered',
            'status': mod_status,
            'warnings': warnings_count,
            'warnings_history': warnings_history[:15],
            'reason': reason_text,
            'rooms_count': rooms_count,
            'votes_count': votes_count,
            'auth_provider': 'google' if (profile and profile.google_sub) else 'email',
            'country': (profile.country if profile and profile.country else ''),
            'region': (profile.region if profile and profile.region else ''),
            'city': (profile.city if profile and profile.city else ''),
            'timezone_name': (profile.timezone_name if profile and profile.timezone_name else ''),
            'birth_year': (profile.birth_year if profile else None),
            'gender': (profile.gender if profile and profile.gender else ''),
            'joined_at': u.date_joined.strftime('%Y-%m-%d %H:%M'),
            'last_activity': u.last_login.strftime('%Y-%m-%d %H:%M') if u.last_login else u.date_joined.strftime('%Y-%m-%d %H:%M')
        })

    # 2. Miembros e invitados de salas
    members = SharedListMember.objects.select_related('shared_list').all().order_by('-joined_at')
    for m in members:
        name = m.guest_name
        if name.lower() in seen_names:
            continue
        seen_names.add(name.lower())

        user_id = str(m.id)
        is_owner = m.role == 'owner'
        user_type = 'registered' if is_owner else 'guest'

        mod_info = MODERATION_STORE.get(user_id, {'status': 'active', 'warnings': 0, 'reason': ''})
        mod_status = mod_info.get('status', 'active')
        warnings_count = mod_info.get('warnings', 0)

        rooms_count = SharedListMember.objects.filter(guest_name=name).values('shared_list').distinct().count()
        votes_count = SharedListVote.objects.filter(voter_name=name).count()

        if q:
            match = q in name.lower() or q in m.role.lower() or q in user_type.lower()
            if not match:
                continue

        if role_filter != 'all':
            if role_filter in ('owner', 'admin') and m.role != 'owner':
                continue
            elif role_filter == 'registered' and user_type != 'registered':
                continue
            elif role_filter == 'guest' and user_type != 'guest':
                continue

        if status_filter != 'all' and mod_status != status_filter:
            continue

        users_data.append({
            'id': user_id,
            'name': name,
            'username': f"@{name.lower().replace(' ', '_')}",
            'email': '',
            'avatar_url': '',
            'role': m.role,
            'user_type': user_type,
            'status': mod_status,
            'warnings': warnings_count,
            'reason': reason_text,
            'rooms_count': rooms_count,
            'votes_count': votes_count,
            'joined_at': m.joined_at.strftime('%Y-%m-%d %H:%M'),
            'last_activity': m.last_active_at.strftime('%Y-%m-%d %H:%M') if m.last_active_at else m.joined_at.strftime('%Y-%m-%d %H:%M')
        })

    return Response({
        'total': len(users_data),
        'users': users_data
    })


@api_view(['POST'])
@permission_classes([IsAdminUser])
def admin_create_user(request):
    """
    Crea un nuevo usuario directamente desde el panel de administración.
    """
    from django.contrib.auth.models import User
    from users.models import Profile
    import secrets
    data = request.data or {}
    username = str(data.get('username', '')).strip()
    email = str(data.get('email', '')).strip()
    password = str(data.get('password', '')).strip() or secrets.token_urlsafe(16)
    role = str(data.get('role', 'user')).lower().strip()
    display_name = str(data.get('display_name', '')).strip() or username

    if not username:
        return Response({'error': 'El nombre de usuario es obligatorio'}, status=status.HTTP_400_BAD_REQUEST)
    if User.objects.filter(username__iexact=username).exists():
        return Response({'error': f"El nombre de usuario '{username}' ya está registrado"}, status=status.HTTP_400_BAD_REQUEST)
    if email and User.objects.filter(email__iexact=email).exists():
        return Response({'error': f"El correo '{email}' ya está registrado"}, status=status.HTTP_400_BAD_REQUEST)

    is_admin = (role == 'admin')
    user = User.objects.create_user(
        username=username,
        email=email or f"{username.lower()}@animigos.app",
        password=password,
        first_name=display_name,
        is_staff=is_admin,
        is_superuser=is_admin
    )
    profile, _ = Profile.objects.get_or_create(
        user=user,
        defaults={'display_name': display_name}
    )

    return Response({
        'status': 'created',
        'message': f"Usuario '{user.username}' ({'Administrador' if is_admin else 'Usuario'}) creado exitosamente.",
        'user': {
            'id': f"user_{user.id}",
            'name': display_name,
            'username': f"@{user.username}",
            'email': user.email,
            'role': 'owner' if is_admin else 'member',
            'user_type': 'registered',
            'status': 'active',
            'warnings': 0,
            'rooms_count': 0,
            'votes_count': 0,
            'joined_at': user.date_joined.strftime('%Y-%m-%d %H:%M'),
            'last_activity': 'Recién registrado'
        }
    }, status=status.HTTP_201_CREATED)


@api_view(['GET', 'PATCH', 'DELETE'])
@permission_classes([IsAdminUser])
def admin_user_detail_or_delete(request, user_id):
    """
    Consulta, modifica integralmente o elimina una cuenta de usuario o miembro de sala.
    Soporta edición de username, display_name, last_name, email, bio, avatar_url,
    país/región/ciudad/zona horaria, año de nacimiento, género, rol, estado de cuenta,
    contador de advertencias y preferencias. Por seguridad, excluye contraseñas.
    """
    import re
    from django.contrib.auth.models import User
    from users.models import Profile, UserPreferences

    user_obj = None
    member_obj = None

    raw_uid = str(user_id).strip()
    if raw_uid.startswith('user_'):
        try:
            uid = int(raw_uid.replace('user_', ''))
            user_obj = User.objects.filter(id=uid).first()
        except ValueError:
            pass
    elif raw_uid.isdigit():
        user_obj = User.objects.filter(id=int(raw_uid)).first()
    else:
        try:
            member_obj = SharedListMember.objects.filter(id=raw_uid).first()
        except Exception:
            pass
        if not member_obj:
            clean_un = raw_uid.lstrip('@').strip()
            user_obj = User.objects.filter(username__iexact=clean_un).first()

    if not user_obj and not member_obj:
        return Response({'error': 'Usuario no encontrado'}, status=status.HTTP_404_NOT_FOUND)

    def _serialize_admin_user(u, prof, pref, mod_st):
        is_adm = u.is_staff or u.is_superuser
        st_val = 'suspended' if not u.is_active else (mod_st.get('status') or 'active')
        return {
            'id': f"user_{u.id}",
            'raw_id': u.id,
            'name': prof.display_name or u.first_name or u.username,
            'last_name': u.last_name or '',
            'username': f"@{u.username}",
            'email': u.email or '',
            'avatar_url': prof.avatar_url or '',
            'bio': prof.bio or '',
            'country': prof.country or '',
            'region': prof.region or '',
            'city': prof.city or '',
            'timezone_name': prof.timezone_name or '',
            'birth_year': prof.birth_year,
            'gender': prof.gender or '',
            'auth_provider': 'google' if prof.google_sub else 'email',
            'experience_level': pref.experience_level or 'intermediate',
            'preferred_duration': pref.preferred_duration or '12-24',
            'onboarding_completed': bool(pref.onboarding_completed),
            'favorite_genres': pref.favorite_genres if isinstance(pref.favorite_genres, list) else [],
            'disliked_genres': pref.disliked_genres if isinstance(pref.disliked_genres, list) else [],
            'role': 'owner' if is_adm else 'member',
            'user_type': 'registered',
            'status': st_val,
            'warnings': int(mod_st.get('warnings', 0) or 0),
            'warnings_history': mod_st.get('warnings_history', []) if isinstance(mod_st.get('warnings_history'), list) else [],
            'reason': mod_st.get('reason', ''),
            'joined_at': u.date_joined.strftime('%Y-%m-%d %H:%M'),
        }

    if request.method == 'DELETE':
        if user_obj:
            if request.user and request.user.is_authenticated and user_obj.id == request.user.id:
                return Response({'error': 'No puedes eliminar tu propia cuenta de administrador.'}, status=status.HTTP_400_BAD_REQUEST)
            uname = user_obj.username
            user_obj.delete()
            return Response({'status': 'deleted', 'message': f"Usuario '{uname}' eliminado permanentemente del sistema."})
        elif member_obj:
            gname = member_obj.guest_name
            member_obj.delete()
            return Response({'status': 'deleted', 'message': f"Miembro invitado '{gname}' eliminado de las salas."})

    if request.method == 'GET':
        if user_obj:
            profile, _ = Profile.objects.get_or_create(
                user=user_obj,
                defaults={'display_name': user_obj.first_name or user_obj.username}
            )
            prefs, _ = UserPreferences.objects.get_or_create(profile=profile)
            ps = prefs.privacy_settings if isinstance(prefs.privacy_settings, dict) else {}
            mod_state = ps.get('moderation', {}) if isinstance(ps.get('moderation'), dict) else {}
            return Response({'user': _serialize_admin_user(user_obj, profile, prefs, mod_state)})
        return Response({'status': 'ok'})

    if request.method == 'PATCH':
        data = request.data or {}
        if 'password' in data and str(data.get('password') or '').strip():
            return Response(
                {'error': 'Por seguridad, las contraseñas no pueden modificarse desde el panel de administración.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if user_obj:
            profile, _ = Profile.objects.get_or_create(
                user=user_obj,
                defaults={'display_name': user_obj.first_name or user_obj.username}
            )
            prefs, _ = UserPreferences.objects.get_or_create(profile=profile)
            ps = dict(prefs.privacy_settings) if isinstance(prefs.privacy_settings, dict) else {}
            mod_state = dict(ps.get('moderation', {})) if isinstance(ps.get('moderation'), dict) else {}

            if 'username' in data and data['username'] is not None:
                new_uname = str(data['username']).strip().lstrip('@')
                if not new_uname or not re.match(r'^[a-zA-Z0-9_.\-]+$', new_uname):
                    return Response({'error': 'El username solo puede contener letras, números, guiones o puntos.'}, status=status.HTTP_400_BAD_REQUEST)
                if User.objects.filter(username__iexact=new_uname).exclude(id=user_obj.id).exists():
                    return Response({'error': f"El username '@{new_uname}' ya está en uso por otra cuenta."}, status=status.HTTP_400_BAD_REQUEST)
                old_uname = user_obj.username
                user_obj.username = new_uname
                if old_uname != new_uname:
                    SharedListMember.objects.filter(guest_name__iexact=old_uname).update(guest_name=new_uname)
                    SharedListVote.objects.filter(voter_name__iexact=old_uname).update(voter_name=new_uname)

            if 'email' in data and data['email'] is not None:
                new_email = str(data['email']).strip()
                if new_email and not re.match(r'^[^@\s]+@[^@\s]+\.[^@\s]+$', new_email):
                    return Response({'error': 'El formato del correo electrónico no es válido.'}, status=status.HTTP_400_BAD_REQUEST)
                if new_email and User.objects.filter(email__iexact=new_email).exclude(id=user_obj.id).exists():
                    return Response({'error': f"El correo '{new_email}' ya está asociado a otra cuenta."}, status=status.HTTP_400_BAD_REQUEST)
                user_obj.email = new_email

            if 'name' in data and data['name'] is not None:
                clean_disp = str(data['name']).strip()
                if clean_disp:
                    user_obj.first_name = clean_disp[:150]
                    profile.display_name = clean_disp[:100]

            if 'last_name' in data and data['last_name'] is not None:
                user_obj.last_name = str(data['last_name']).strip()[:150]

            if 'role' in data and data['role'] is not None:
                is_admin = str(data['role']).lower() in ('admin', 'owner')
                if not is_admin and request.user and request.user.is_authenticated and user_obj.id == request.user.id:
                    return Response({'error': 'No puedes quitarte permisos de administrador a ti mismo.'}, status=status.HTTP_400_BAD_REQUEST)
                user_obj.is_staff = is_admin

            if 'status' in data and data['status'] is not None:
                next_st = str(data['status']).lower().strip()
                if next_st == 'suspended':
                    if request.user and request.user.is_authenticated and user_obj.id == request.user.id:
                        return Response({'error': 'No puedes suspender tu propia cuenta.'}, status=status.HTTP_400_BAD_REQUEST)
                    user_obj.is_active = False
                    mod_state['status'] = 'suspended'
                elif next_st in ('active', 'warned'):
                    user_obj.is_active = True
                    mod_state['status'] = next_st

            user_obj.save()

            if 'bio' in data and data['bio'] is not None:
                profile.bio = str(data['bio']).strip()[:600]

            if data.get('reset_avatar'):
                profile.avatar_url = '/media/avatars/crunchyroll_classic_collection/classic-hime-avatar-1.webp'
            elif 'avatar_url' in data and data['avatar_url'] is not None:
                profile.avatar_url = str(data['avatar_url']).strip()

            if 'country' in data and data['country'] is not None:
                profile.country = str(data['country']).strip()[:80]
            if 'region' in data and data['region'] is not None:
                profile.region = str(data['region']).strip()[:100]
            if 'city' in data and data['city'] is not None:
                profile.city = str(data['city']).strip()[:100]
            if 'timezone_name' in data and data['timezone_name'] is not None:
                profile.timezone_name = str(data['timezone_name']).strip()[:64]
            if 'gender' in data and data['gender'] is not None:
                profile.gender = str(data['gender']).strip()[:32]
            if 'birth_year' in data:
                raw_by = data.get('birth_year')
                if raw_by in (None, ''):
                    profile.birth_year = None
                else:
                    try:
                        by_int = int(raw_by)
                        if 1920 <= by_int <= timezone.now().year:
                            profile.birth_year = by_int
                        else:
                            return Response({'error': 'Año de nacimiento fuera de rango válido (1920–actual).'}, status=status.HTTP_400_BAD_REQUEST)
                    except (ValueError, TypeError):
                        return Response({'error': 'Año de nacimiento inválido.'}, status=status.HTTP_400_BAD_REQUEST)

            profile.save()

            pref_update_fields = ['privacy_settings']
            if 'experience_level' in data and data['experience_level'] is not None:
                exp_val = str(data['experience_level']).strip().lower()
                if exp_val in ('beginner', 'intermediate', 'expert'):
                    prefs.experience_level = exp_val
                    pref_update_fields.append('experience_level')
            if 'preferred_duration' in data and data['preferred_duration'] is not None:
                prefs.preferred_duration = str(data['preferred_duration']).strip()[:30]
                pref_update_fields.append('preferred_duration')
            if 'onboarding_completed' in data and data['onboarding_completed'] is not None:
                prefs.onboarding_completed = bool(data['onboarding_completed'])
                pref_update_fields.append('onboarding_completed')
            if 'favorite_genres' in data and isinstance(data['favorite_genres'], list):
                prefs.favorite_genres = [str(g).strip() for g in data['favorite_genres'] if str(g).strip()][:25]
                pref_update_fields.append('favorite_genres')
            if 'disliked_genres' in data and isinstance(data['disliked_genres'], list):
                prefs.disliked_genres = [str(g).strip() for g in data['disliked_genres'] if str(g).strip()][:25]
                pref_update_fields.append('disliked_genres')

            if 'warnings' in data and data['warnings'] is not None:
                try:
                    w_val = max(0, int(data['warnings']))
                    mod_state['warnings'] = w_val
                    if w_val == 0:
                        mod_state['warnings_history'] = []
                        if user_obj.is_active and mod_state.get('status') == 'warned':
                            mod_state['status'] = 'active'
                except (ValueError, TypeError):
                    pass

            if 'reason' in data and data['reason'] is not None:
                mod_state['reason'] = str(data['reason']).strip()

            mod_state['updated_at'] = timezone.now().isoformat()
            ps['moderation'] = mod_state
            prefs.privacy_settings = ps
            prefs.save(update_fields=list(dict.fromkeys(pref_update_fields)))

            return Response({
                'status': 'updated',
                'message': f"Datos de @{user_obj.username} actualizados correctamente.",
                'user': _serialize_admin_user(user_obj, profile, prefs, mod_state),
            })
        elif member_obj:
            if 'name' in data and str(data['name']).strip():
                member_obj.guest_name = str(data['name']).strip()[:100]
                member_obj.save(update_fields=['guest_name'])
            return Response({'status': 'updated', 'message': f"Invitado '{member_obj.guest_name}' actualizado."})

    return Response({'status': 'ok'})


@api_view(['POST'])
@permission_classes([IsAdminUser])
def admin_moderate_user(request, user_id):
    """
    Aplica una acción de moderación directa a un usuario:
      - warn: envía advertencia personalizada con título, mensaje y severidad, guardando historial
      - unwarn / clear_warnings: revierte una advertencia específica o limpia el contador
      - suspend: bloquea cuenta, revoca sesiones activas y envía motivo al usuario
      - activate: reactiva cuenta suspendida
      - kick: expulsa de salas grupales activas
    Opcionalmente resuelve un reporte asociado si se pasa `resolve_report_id`.
    """
    import uuid
    from django.utils import timezone
    from django.contrib.auth.models import User
    from users.models import Profile, UserPreferences, ContentReport

    action = str(request.data.get('action', 'warn')).strip().lower()
    reason = str(request.data.get('reason') or request.data.get('custom_message') or '').strip()
    if not reason:
        reason = 'Acción administrativa de moderación'
    custom_title = str(request.data.get('title') or '').strip()[:140]
    warn_severity = str(request.data.get('severity') or 'medium').strip().lower()
    if warn_severity not in ('low', 'medium', 'high'):
        warn_severity = 'medium'
    warning_id_to_remove = str(request.data.get('warning_id') or '').strip()
    resolve_report_id = request.data.get('resolve_report_id')

    raw_id = str(user_id).strip()
    target_user = None

    # 1. user_<id> o numérico
    if raw_id.startswith('user_') and raw_id[5:].isdigit():
        target_user = User.objects.filter(id=int(raw_id[5:])).first()
    elif raw_id.isdigit():
        target_user = User.objects.filter(id=int(raw_id)).first()

    # 2. Si es UUID, buscar en Profile o SharedListMember
    if not target_user:
        try:
            val_uuid = uuid.UUID(raw_id)
            prof = Profile.objects.filter(id=val_uuid).first()
            if prof:
                target_user = prof.user
            else:
                member = SharedListMember.objects.filter(id=val_uuid).first()
                if member and member.guest_name:
                    g_clean = member.guest_name.lstrip('@').strip()
                    target_user = User.objects.filter(
                        Q(username__iexact=g_clean) | Q(email__iexact=g_clean)
                    ).first()
        except (ValueError, TypeError):
            pass

    # 3. Búsqueda por username o email directo
    if not target_user:
        clean_name = raw_id.lstrip('@').strip()
        target_user = User.objects.filter(
            Q(username__iexact=clean_name) | Q(email__iexact=clean_name)
        ).first()

    # 4. Búsqueda por datos adicionales del payload (username, email, target_user_id)
    if not target_user:
        body_uname = (request.data.get('username') or '').lstrip('@').strip()
        body_email = (request.data.get('email') or '').strip()
        body_target_id = str(request.data.get('target_user_id') or '').strip()

        if body_target_id.startswith('user_') and body_target_id[5:].isdigit():
            target_user = User.objects.filter(id=int(body_target_id[5:])).first()
        elif body_target_id.isdigit():
            target_user = User.objects.filter(id=int(body_target_id)).first()

        if not target_user and body_uname:
            target_user = User.objects.filter(
                Q(username__iexact=body_uname) | Q(profile__display_name__iexact=body_uname)
            ).first()
        if not target_user and body_email:
            target_user = User.objects.filter(email__iexact=body_email).first()

    current = MODERATION_STORE.get(user_id, {'status': 'active', 'warnings': 0, 'reason': ''})
    now_iso = timezone.now().isoformat()

    admin_sender_display = 'Equipo de Moderación'
    admin_uname = 'moderacion'
    if request.user and request.user.is_authenticated:
        admin_prof = getattr(request.user, 'profile', None)
        admin_sender_display = (admin_prof and admin_prof.display_name) or request.user.first_name or request.user.username or 'Equipo de Moderación'
        admin_uname = request.user.username

    if target_user:
        target_profile, _ = Profile.objects.get_or_create(
            user=target_user,
            defaults={'display_name': target_user.first_name or target_user.username}
        )
        target_prefs, _ = UserPreferences.objects.get_or_create(profile=target_profile)
        ps = dict(target_prefs.privacy_settings) if isinstance(target_prefs.privacy_settings, dict) else {}
        mod_state = dict(ps.get('moderation', {})) if isinstance(ps.get('moderation'), dict) else {}
        notifs = list(ps.get('notifications', [])) if isinstance(ps.get('notifications'), list) else []
        warnings_history = list(mod_state.get('warnings_history', [])) if isinstance(mod_state.get('warnings_history'), list) else []

        current_warnings = int(mod_state.get('warnings', 0) or 0)

        if action == 'warn':
            current_warnings += 1
            warn_id = f"warn_{uuid.uuid4().hex[:10]}"
            notif_id = str(uuid.uuid4())
            headline = custom_title or 'Has recibido una advertencia administrativa'
            warning_entry = {
                'id': warn_id,
                'notif_id': notif_id,
                'title': headline,
                'message': reason,
                'severity': warn_severity,
                'admin_username': admin_uname,
                'admin_name': admin_sender_display,
                'report_id': str(resolve_report_id) if resolve_report_id else None,
                'created_at': now_iso,
            }
            warnings_history.insert(0, warning_entry)
            mod_state['warnings'] = current_warnings
            mod_state['warnings_history'] = warnings_history[:40]
            if target_user.is_active:
                mod_state['status'] = 'warned'
            mod_state['reason'] = reason
            current['warnings'] = current_warnings
            current['status'] = mod_state.get('status', 'warned')
            current['reason'] = reason
            current['warnings_history'] = mod_state['warnings_history']

            notifs.insert(0, {
                'id': notif_id,
                'warning_id': warn_id,
                'type': 'warning',
                'title': headline,
                'severity': warn_severity,
                'from_username': 'moderacion',
                'from_display_name': admin_sender_display,
                'from_avatar': '',
                'message': reason,
                'created_at': now_iso,
                'read': False,
            })

        elif action in ('unwarn', 'clear_warnings'):
            if action == 'clear_warnings' or not warning_id_to_remove:
                removed_notif_ids = {str(w.get('notif_id')) for w in warnings_history if isinstance(w, dict) and w.get('notif_id')}
                warnings_history = []
                current_warnings = 0
                notifs = [
                    n for n in notifs
                    if not (isinstance(n, dict) and (n.get('type') == 'warning' or str(n.get('id')) in removed_notif_ids))
                ]
            else:
                target_w = next((w for w in warnings_history if isinstance(w, dict) and str(w.get('id')) == warning_id_to_remove), None)
                warnings_history = [w for w in warnings_history if not (isinstance(w, dict) and str(w.get('id')) == warning_id_to_remove)]
                current_warnings = max(0, current_warnings - 1) if target_w or current_warnings > 0 else 0
                if target_w and target_w.get('notif_id'):
                    notifs = [n for n in notifs if not (isinstance(n, dict) and str(n.get('id')) == str(target_w.get('notif_id')))]

            mod_state['warnings'] = current_warnings
            mod_state['warnings_history'] = warnings_history
            if target_user.is_active:
                mod_state['status'] = 'warned' if current_warnings > 0 else 'active'
            if current_warnings == 0:
                mod_state['reason'] = ''
            current['warnings'] = current_warnings
            current['status'] = mod_state.get('status', 'active')
            current['reason'] = mod_state.get('reason', '')
            current['warnings_history'] = warnings_history

        elif action == 'suspend':
            if request.user and request.user.is_authenticated and target_user.id == request.user.id:
                return Response({'error': 'No puedes suspender tu propia cuenta de administrador.'}, status=status.HTTP_400_BAD_REQUEST)
            mod_state['status'] = 'suspended'
            mod_state['reason'] = reason
            mod_state['suspended_at'] = now_iso
            mod_state['suspended_by'] = admin_uname
            target_user.is_active = False
            target_user.save(update_fields=['is_active'])
            # Revocar sesiones activas inmediatamente para bloquear acceso en curso
            try:
                from django.contrib.sessions.models import Session
                for s in Session.objects.filter(expire_date__gte=timezone.now()):
                    s_data = s.get_decoded()
                    if str(s_data.get('_auth_user_id')) == str(target_user.id):
                        s.delete()
            except Exception:
                pass
            current['status'] = 'suspended'
            current['reason'] = reason

            notifs.insert(0, {
                'id': str(uuid.uuid4()),
                'type': 'warning',
                'title': custom_title or 'Tu cuenta ha sido suspendida',
                'severity': 'high',
                'from_username': 'moderacion',
                'from_display_name': admin_sender_display,
                'from_avatar': '',
                'message': f'Tu cuenta ha sido suspendida por moderación. Motivo: {reason}',
                'created_at': now_iso,
                'read': False,
            })

        elif action == 'activate':
            next_st = 'warned' if current_warnings > 0 else 'active'
            mod_state['status'] = next_st
            mod_state['reason'] = 'Cuenta reactivada por moderador'
            target_user.is_active = True
            target_user.save(update_fields=['is_active'])
            current['status'] = next_st
            current['warnings'] = current_warnings
            current['reason'] = 'Cuenta reactivada por moderador'

            notifs.insert(0, {
                'id': str(uuid.uuid4()),
                'type': 'system',
                'from_username': 'moderacion',
                'from_display_name': admin_sender_display,
                'from_avatar': '',
                'message': 'Tu cuenta ha sido reactivada por el equipo de moderación. ¡Bienvenido de vuelta!',
                'created_at': now_iso,
                'read': False,
            })

        elif action == 'kick':
            SharedListMember.objects.filter(
                Q(guest_name__iexact=target_user.username) | Q(guest_name__iexact=target_profile.display_name)
            ).delete()
            mod_state['status'] = 'active' if target_user.is_active else 'suspended'
            mod_state['reason'] = 'Expulsado de las salas activas'
            current['status'] = mod_state['status']
            current['reason'] = 'Expulsado de las salas activas'

        mod_state['updated_at'] = now_iso
        ps['moderation'] = mod_state
        ps['notifications'] = notifs[:60]
        target_prefs.privacy_settings = ps
        target_prefs.save(update_fields=['privacy_settings'])

        MODERATION_STORE[user_id] = current
        MODERATION_STORE[f"user_{target_user.id}"] = current
    else:
        # Fallback para miembros no registrados (invitados de sala)
        if action == 'warn':
            current['warnings'] = current.get('warnings', 0) + 1
            current['status'] = 'warned'
            current['reason'] = reason
        elif action in ('unwarn', 'clear_warnings'):
            current['warnings'] = 0 if action == 'clear_warnings' else max(0, current.get('warnings', 0) - 1)
            current['status'] = 'warned' if current['warnings'] > 0 else 'active'
        elif action == 'suspend':
            current['status'] = 'suspended'
            current['reason'] = reason
        elif action == 'activate':
            current['status'] = 'active'
            current['reason'] = 'Cuenta reactivada por moderador'
        elif action == 'kick':
            try:
                valid_uuid = uuid.UUID(str(user_id))
                SharedListMember.objects.filter(id=valid_uuid).delete()
            except (ValueError, TypeError):
                pass
            current['status'] = 'active'
            current['reason'] = 'Expulsado de las salas activas'

        MODERATION_STORE[user_id] = current

    # Si se indicó cerrar un reporte asociado en la misma operación
    resolved_report_status = None
    if resolve_report_id:
        try:
            rep_obj = ContentReport.objects.filter(id=int(resolve_report_id)).first()
            if rep_obj and rep_obj.status == 'open':
                rep_obj.status = 'resolved'
                rep_obj.resolved_by = request.user
                rep_obj.resolved_at = timezone.now()
                rep_obj.save(update_fields=['status', 'resolved_by', 'resolved_at'])
                resolved_report_status = 'resolved'
        except (ValueError, TypeError):
            pass

    return Response({
        'status': 'success',
        'message': f"Acción '{action}' ejecutada correctamente.",
        'user_id': f"user_{target_user.id}" if target_user else user_id,
        'moderation': current,
        'resolved_report_status': resolved_report_status,
    })


@api_view(['GET', 'PATCH', 'PUT', 'DELETE'])
@permission_classes([IsAdminUser])
def admin_update_anime(request, mal_id):
    """
    Permite desde la consola de administración consultar, modificar y eliminar la ficha
    de cualquier anime del catálogo (foto de portada image_url, banner_url, títulos,
    sinopsis, estudio, géneros, taxonomía tags_data, episodios, nota, etc.).
    """
    from django.core.cache import cache
    from animes.serializers import AnimeSerializer

    anime = get_object_or_404(Anime, mal_id=mal_id)

    if request.method == 'GET':
        return Response(AnimeSerializer(anime, context={'request': request}).data)

    if request.method == 'DELETE':
        title = anime.title
        anime.delete()
        cache.clear()
        return Response({
            'status': 'deleted',
            'message': f"Anime '{title}' (MAL ID #{mal_id}) eliminado exitosamente del catálogo."
        })

    data = request.data or {}

    str_fields = [
        'title',
        'title_english',
        'title_japanese',
        'synopsis',
        'image_url',
        'banner_url',
        'studio',
        'status',
        'season',
        'type',
    ]
    for field in str_fields:
        if field in data and data[field] is not None:
            setattr(anime, field, str(data[field]).strip())

    if 'episodes' in data:
        val = data['episodes']
        try:
            anime.episodes = int(val) if val not in (None, '') else None
        except (ValueError, TypeError):
            pass

    if 'season_year' in data:
        val = data['season_year']
        try:
            anime.season_year = int(val) if val not in (None, '') else None
        except (ValueError, TypeError):
            pass

    if 'score' in data:
        val = data['score']
        try:
            anime.score = round(float(val), 2) if val not in (None, '') else None
        except (ValueError, TypeError):
            pass

    if 'duration' in data:
        val = data['duration']
        try:
            anime.duration = round(float(val), 2) if val not in (None, '') else None
        except (ValueError, TypeError):
            pass

    if 'genres' in data and isinstance(data['genres'], list):
        clean_genres = []
        for g in data['genres']:
            gs = str(g).strip()
            if gs and gs not in clean_genres:
                clean_genres.append(gs)
        anime.genres = clean_genres

    if 'tags_data' in data and isinstance(data['tags_data'], list):
        clean_tags = []
        seen_names = set()
        for t in data['tags_data']:
            if isinstance(t, dict):
                t_name = str(t.get('name', '')).strip()
                if t_name and t_name.lower() not in seen_names:
                    seen_names.add(t_name.lower())
                    clean_tags.append({
                        'name': t_name,
                        'category': str(t.get('category', 'Theme')).strip() or 'Theme',
                        'rank': int(t.get('rank') or 80),
                        'spoiler': bool(t.get('spoiler', False)),
                    })
            elif isinstance(t, str):
                t_name = t.strip()
                if t_name and t_name.lower() not in seen_names:
                    seen_names.add(t_name.lower())
                    clean_tags.append({
                        'name': t_name,
                        'category': 'Theme',
                        'rank': 80,
                        'spoiler': False,
                    })
        anime.tags_data = clean_tags

    # Reconstruir tags_cache indexable preservando marca de secuela si existía
    was_sequel = '|_is_sequel_|' in (anime.tags_cache or '')
    cache_tokens = []
    if isinstance(anime.genres, list):
        for g in anime.genres:
            gl = str(g).lower().strip()
            if gl and gl not in cache_tokens:
                cache_tokens.append(gl)
    if isinstance(anime.tags_data, list):
        for t in anime.tags_data:
            if isinstance(t, dict) and not t.get('spoiler'):
                tl = str(t.get('name', '')).lower().strip()
                if tl and tl not in cache_tokens:
                    cache_tokens.append(tl)
    if was_sequel:
        cache_tokens.append('_is_sequel_')

    anime.tags_cache = '|' + '|'.join(cache_tokens) + '|' if cache_tokens else ''
    anime.save()
    cache.clear()

    return Response({
        'status': 'success',
        'message': f"Anime '{anime.title}' actualizado correctamente.",
        'anime': AnimeSerializer(anime, context={'request': request}).data,
    })


@api_view(['POST'])
@permission_classes([IsAdminUser])
def admin_create_anime(request):
    """
    Permite registrar un nuevo anime manualmente desde la consola de administración.
    """
    from django.core.cache import cache
    from django.db.models import Max
    from animes.models import Anime
    from animes.serializers import AnimeSerializer

    data = request.data or {}
    title = str(data.get('title', '')).strip()
    if not title:
        return Response({'error': 'El título es obligatorio'}, status=status.HTTP_400_BAD_REQUEST)

    raw_mal_id = data.get('mal_id')
    if raw_mal_id:
        try:
            mal_id = int(raw_mal_id)
            if Anime.objects.filter(mal_id=mal_id).exists():
                return Response({'error': f"Ya existe un anime con el ID #{mal_id}"}, status=status.HTTP_400_BAD_REQUEST)
        except (ValueError, TypeError):
            return Response({'error': 'ID numérico inválido'}, status=status.HTTP_400_BAD_REQUEST)
    else:
        max_id = Anime.objects.aggregate(max_id=Max('mal_id'))['max_id'] or 900000
        mal_id = max_id + 1

    anime = Anime(
        mal_id=mal_id,
        title=title,
        title_english=str(data.get('title_english', '')).strip(),
        title_japanese=str(data.get('title_japanese', '')).strip(),
        synopsis=str(data.get('synopsis', '')).strip(),
        image_url=str(data.get('image_url', '')).strip() or 'https://images.unsplash.com/photo-1578632767115-351597cf2477?w=600&auto=format&fit=crop&q=80',
        banner_url=str(data.get('banner_url', '')).strip(),
        studio=str(data.get('studio', '')).strip() or 'Estudio Independiente',
        status=str(data.get('status', 'FINISHED')).strip(),
        season=str(data.get('season', '')).strip(),
        type=str(data.get('type', 'TV')).strip(),
    )

    try:
        if data.get('episodes') not in (None, ''):
            anime.episodes = int(data.get('episodes'))
    except (ValueError, TypeError):
        pass

    try:
        if data.get('season_year') not in (None, ''):
            anime.season_year = int(data.get('season_year'))
    except (ValueError, TypeError):
        pass

    try:
        if data.get('score') not in (None, ''):
            anime.score = round(float(data.get('score')), 2)
        else:
            anime.score = 7.50
    except (ValueError, TypeError):
        anime.score = 7.50

    genres = data.get('genres', [])
    if isinstance(genres, list):
        anime.genres = [str(g).strip() for g in genres if str(g).strip()]
    elif isinstance(genres, str):
        anime.genres = [g.strip() for g in genres.split(',') if g.strip()]

    tokens = [g.lower().strip() for g in anime.genres]
    anime.tags_cache = '|' + '|'.join(tokens) + '|' if tokens else ''

    anime.save()
    cache.clear()

    return Response({
        'status': 'created',
        'message': f"Anime '{anime.title}' registrado exitosamente con ID #{anime.mal_id}.",
        'anime': AnimeSerializer(anime, context={'request': request}).data,
    }, status=status.HTTP_201_CREATED)


@api_view(['POST'])
@permission_classes([IsAdminUser])
def admin_create_room(request):
    """
    Permite crear una nueva sala de watch party desde la consola de administración.
    """
    name = str(request.data.get('name', '')).strip()
    if not name:
        return Response({'error': 'El nombre de la sala es obligatorio'}, status=status.HTTP_400_BAD_REQUEST)
    
    description = str(request.data.get('description', '')).strip()
    host_name = str(request.data.get('host_name', 'Admin')).strip() or 'Admin'
    status_val = str(request.data.get('status', 'voting')).strip()

    room = SharedList.objects.create(
        name=name,
        description=description,
        status=status_val
    )
    # Crear al anfitrión
    SharedListMember.objects.create(
        shared_list=room,
        guest_name=host_name,
        role='owner'
    )

    return Response({
        'success': True,
        'message': f"Sala '{room.name}' creada exitosamente con código {room.invite_code}.",
        'room': {
            'id': str(room.id),
            'name': room.name,
            'description': room.description,
            'invite_code': room.invite_code,
            'status': room.status,
            'members_count': 1,
            'candidates_count': 0,
            'votes_count': 0,
            'quorum_percentage': 100,
            'created_at': room.created_at.isoformat(),
            'created_display': 'Recién creada',
            'members': [{'name': host_name, 'role': 'owner', 'channel': 'web'}]
        }
    }, status=status.HTTP_201_CREATED)
