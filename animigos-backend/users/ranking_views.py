"""
Ranking Global y de Amigos de Animigos + Estadísticas de Distribución Normal.
Calcula las horas totales vistas con la misma fórmula exacta que AnimeTimeWatchedView
(solo estados 'visto' y 'viendo', duración real del anime o fallback 24 min).
"""
import math
import statistics

from django.contrib.auth.models import User
from django.db.models import Q
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from .models import Friendship, Profile, UserAnimeEntry, UserPreferences


def _is_prefs_opted_in_ranking(prefs_obj) -> bool:
    if not prefs_obj or not isinstance(prefs_obj.privacy_settings, dict):
        return False
    ps = prefs_obj.privacy_settings
    nested = ps.get('privacy') if isinstance(ps.get('privacy'), dict) else {}
    return bool(nested.get('participateInRanking', ps.get('participateInRanking', False)))


def _user_opted_in_ranking(user, use_cached: bool = False) -> bool:
    if use_cached:
        try:
            prefs = user.profile.preferences
        except (Profile.DoesNotExist, UserPreferences.DoesNotExist):
            return False
        return _is_prefs_opted_in_ranking(prefs)

    prefs = UserPreferences.objects.filter(profile__user_id=user.id).only('privacy_settings').first()
    return _is_prefs_opted_in_ranking(prefs)


import re

# Límites realistas (episodios emitidos aprox., duración real en minutos) para series
# longevas en emisión cuyo campo `anime.episodes` figura como NULL en catálogo.
KNOWN_ONGOING_LIMITS: dict[int, tuple[int, int]] = {
    21: (1130, 24),     # One Piece
    235: (1160, 25),    # Meitantei Conan
    966: (1260, 21),    # Crayon Shin-chan
    1199: (2550, 10),   # Nintama Rantarou (episodios reales de 10 min)
    1960: (1700, 24),   # Soreike! Anpanman
    2406: (2780, 7),    # Sazae-san (segmentos ~7 min c/u; en MAL se cuenta por segmento)
    4459: (2120, 10),   # Ojarumaru (episodios de 10 min)
    6149: (1480, 23),   # Chibi Maruko-chan (1995)
}

SINGLE_OR_SHORT_TYPES = {
    'movie', 'ova', 'ona', 'special', 'tv_special', 'tv special', 'music', 'cm', 'pv',
}

SHORT_TITLE_PATTERN = re.compile(
    r'(\bcm\b|\bcms\b|\bpv\b|\bpilot\b|\brecap\b|\bplanetarium\b|\bconcept movie\b|\bspecial\b|\bmovie\b|\bova\b|\bquiz\b|\bmanner\b|\bshoukai\b|\bcollab\b|\basmr\b)',
    re.IGNORECASE,
)


def _is_short_promo_or_single(anime_type: str | None, title: str | None) -> bool:
    t_norm = str(anime_type or '').strip().lower()
    if t_norm in SINGLE_OR_SHORT_TYPES:
        return True
    if title and SHORT_TITLE_PATTERN.search(str(title)):
        return True
    return False


def _is_promo_cm_pv(anime_type: str | None, title: str | None) -> bool:
    t_norm = str(anime_type or '').strip().lower()
    if t_norm in ('cm', 'pv', 'music'):
        return True
    if title and re.search(r'(\bcm\b|\bcms\b|\bpv\b|\bmanner\b|\bconcept movie\b|\bcollab\b|\basmr\b|\bquiz\b|\bshoukai\b)', str(title), re.IGNORECASE):
        return True
    return False


def get_max_valid_episodes(
    anime_episodes: int | None,
    anime_type: str | None = '',
    mal_id: int | None = None,
    title: str | None = '',
) -> int:
    """Retorna el tope máximo válido de episodios para un anime."""
    if anime_episodes is not None and int(anime_episodes) > 0:
        return int(anime_episodes)
    if mal_id is not None and int(mal_id) in KNOWN_ONGOING_LIMITS:
        return KNOWN_ONGOING_LIMITS[int(mal_id)][0]
    if _is_short_promo_or_single(anime_type, title):
        return 1
    # Serie de TV en emisión sin total definido: tope seguro (nunca 9999)
    return 1500


def get_effective_episode_duration(
    anime_duration: float | int | None,
    anime_type: str | None = '',
    mal_id: int | None = None,
    title: str | None = '',
) -> float:
    """Retorna la duración efectiva por episodio en minutos evitando inflar comerciales/cortos."""
    if mal_id is not None and int(mal_id) in KNOWN_ONGOING_LIMITS:
        known_dur = KNOWN_ONGOING_LIMITS[int(mal_id)][1]
        if anime_duration is None or float(anime_duration) <= 0 or float(anime_duration) > known_dur:
            return float(known_dur)
    if anime_duration is not None:
        try:
            d_val = float(anime_duration)
            if d_val > 0:
                return min(d_val, 240.0)
        except (TypeError, ValueError):
            pass
    if _is_promo_cm_pv(anime_type, title):
        return 2.0
    t_norm = str(anime_type or '').strip().lower()
    if t_norm == 'movie':
        return 90.0
    return 24.0


def _entry_minutes_and_episodes(
    entry_status: str,
    episodes_watched: int | None,
    anime_episodes: int | None,
    anime_duration: float | int | None,
    anime_type: str | None = '',
    mal_id: int | None = None,
    title: str | None = '',
) -> tuple[float, int]:
    if entry_status not in ('visto', 'viendo'):
        return 0.0, 0

    ep_duration = get_effective_episode_duration(anime_duration, anime_type, mal_id, title)
    max_eps = get_max_valid_episodes(anime_episodes, anime_type, mal_id, title)
    raw_watched = max(0, int(episodes_watched or 0))

    if entry_status == 'visto':
        if anime_episodes is not None and int(anime_episodes) > 0:
            eps = int(anime_episodes)
        elif raw_watched > 0:
            eps = min(raw_watched, max_eps)
        else:
            # En estado 'visto' sin dato de capítulos en catálogo ni progreso manual:
            eps = 1 if _is_short_promo_or_single(anime_type, title) else 12
    else:
        # Estado 'viendo'
        eps = min(raw_watched, max_eps) if raw_watched > 0 else 1

    eps = max(0, min(int(eps), max_eps))
    return eps * ep_duration, eps


def compute_user_watch_stats(user_ids: list[int] | None = None) -> dict[int, dict[str, int]]:
    """
    Calcula { total_minutes, total_hours, total_episodes, animes_completed } por user_id
    en una sola consulta ligera (sin N+1), aplicando topes realistas de episodios y duración.
    """
    qs = UserAnimeEntry.objects.filter(status__in=['visto', 'viendo'])
    if user_ids is not None:
        qs = qs.filter(user_id__in=user_ids)

    rows = qs.values_list(
        'user_id',
        'status',
        'episodes_watched',
        'anime__episodes',
        'anime__duration',
        'anime__type',
        'anime__mal_id',
        'anime__title',
    )

    agg: dict[int, dict[str, float | int]] = {}
    for uid, st, ep_w, a_eps, a_dur, a_type, a_mal_id, a_title in rows:
        mins, eps = _entry_minutes_and_episodes(
            st, ep_w, a_eps, a_dur, a_type, a_mal_id, a_title
        )
        bucket = agg.get(uid)
        if bucket is None:
            bucket = {
                'total_minutes': 0.0,
                'total_hours': 0,
                'total_episodes': 0,
                'animes_completed': 0,
            }
            agg[uid] = bucket
        bucket['total_minutes'] = float(bucket['total_minutes']) + mins
        bucket['total_episodes'] = int(bucket['total_episodes']) + eps
        if st == 'visto':
            bucket['animes_completed'] = int(bucket['animes_completed']) + 1

    final_agg: dict[int, dict[str, int]] = {}
    for uid, bucket in agg.items():
        total_mins = float(bucket['total_minutes'])
        final_agg[uid] = {
            'total_minutes': round(total_mins),
            'total_hours': round(total_mins / 60.0),
            'total_episodes': int(bucket['total_episodes']),
            'animes_completed': int(bucket['animes_completed']),
        }

    return final_agg


def compute_single_user_watch_hours(user_id: int) -> int:
    stats = compute_user_watch_stats([user_id])
    return stats.get(user_id, {}).get('total_hours', 0)


def _get_friend_ids(user) -> set[int]:
    if not user or not user.is_authenticated:
        return set()
    pairs = Friendship.objects.filter(Q(user=user) | Q(friend=user)).values_list('user_id', 'friend_id')
    ids: set[int] = set()
    for u_id, f_id in pairs:
        if u_id != user.id:
            ids.add(u_id)
        if f_id != user.id:
            ids.add(f_id)
    return ids


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def user_ranking_view(request):
    """
    GET /api/users/ranking/?scope=all|friends
    Devuelve el ranking de usuarios ordenados por horas totales vistas,
    junto con parámetros de distribución normal (media, desviación estándar,
    mediana) y la posición/percentil/Z-score del usuario autenticado.
    """
    scope = (request.GET.get('scope') or 'all').strip().lower()
    if scope not in ('all', 'friends'):
        scope = 'all'

    is_auth = bool(request.user and request.user.is_authenticated)
    if not _user_opted_in_ranking(request.user):
        return Response(
            {
                'error': 'Para ver y aparecer en el Ranking Otaku debes activar la opción en Configuración → Privacidad.',
                'code': 'ranking_opt_in_required',
            },
            status=status.HTTP_403_FORBIDDEN,
        )

    friend_ids = _get_friend_ids(request.user) if is_auth else set()

    users_qs = User.objects.filter(is_active=True).select_related('profile', 'profile__preferences')
    if scope == 'friends':
        allowed_ids = friend_ids | {request.user.id}
        users_qs = users_qs.filter(id__in=allowed_ids)

    users_list = [u for u in users_qs if _user_opted_in_ranking(u, use_cached=True)]
    user_ids = [u.id for u in users_list]
    stats_map = compute_user_watch_stats(user_ids)

    entries = []
    for u in users_list:
        try:
            prof = u.profile
        except Profile.DoesNotExist:
            prof = None

        st = stats_map.get(u.id, {})
        total_hours = int(st.get('total_hours', 0))
        total_episodes = int(st.get('total_episodes', 0))
        animes_completed = int(st.get('animes_completed', 0))

        entries.append({
            'user_id': u.id,
            'username': u.username,
            'display_name': (prof.display_name if prof and prof.display_name else u.first_name or u.username),
            'avatar_url': (prof.avatar_url if prof and prof.avatar_url else '/media/avatars/crunchyroll_classic_collection/classic-hime-avatar-1.webp'),
            'total_hours': total_hours,
            'total_episodes': total_episodes,
            'animes_completed': animes_completed,
            'is_friend': u.id in friend_ids,
            'is_current_user': is_auth and u.id == request.user.id,
        })

    # Ordenar por horas descendente, luego episodios descendente, luego username ascendente
    entries.sort(key=lambda item: (-item['total_hours'], -item['total_episodes'], item['username'].lower()))

    for idx, item in enumerate(entries, start=1):
        item['rank'] = idx

    hours_values = [item['total_hours'] for item in entries]
    total_users = len(hours_values)

    if total_users > 0:
        mean_hours = round(sum(hours_values) / total_users, 2)
        median_hours = round(float(statistics.median(hours_values)), 2)
        variance = sum((x - mean_hours) ** 2 for x in hours_values) / total_users
        std_dev_hours = round(math.sqrt(variance), 2)
        min_hours = min(hours_values)
        max_hours = max(hours_values)
    else:
        mean_hours = 0.0
        median_hours = 0.0
        std_dev_hours = 0.0
        min_hours = 0
        max_hours = 0

    current_user_summary = None
    if is_auth:
        me = next((item for item in entries if item['is_current_user']), None)
        if me is not None and total_users > 0:
            my_hours = me['total_hours']
            below_or_equal = sum(1 for h in hours_values if h <= my_hours)
            percentile = round((below_or_equal / total_users) * 100, 1)
            top_percent = round((me['rank'] / total_users) * 100, 1)
            z_score = round((my_hours - mean_hours) / std_dev_hours, 2) if std_dev_hours > 0 else 0.0
            current_user_summary = {
                'rank': me['rank'],
                'total_hours': my_hours,
                'total_episodes': me['total_episodes'],
                'animes_completed': me['animes_completed'],
                'percentile': percentile,
                'top_percent': top_percent,
                'z_score': z_score,
            }

    return Response({
        'scope': scope,
        'ranking': entries,
        'distribution': {
            'total_users': total_users,
            'mean_hours': mean_hours,
            'std_dev_hours': std_dev_hours,
            'median_hours': median_hours,
            'min_hours': min_hours,
            'max_hours': max_hours,
        },
        'current_user': current_user_summary,
    })
