from django.db.models import Q
from rest_framework import serializers
from .models import (
    SharedList,
    SharedListMember,
    SharedListCandidate,
    SharedListVote,
    SharedListWatchingAnime,
    SharedListAnimeParticipation,
)
from animes.serializers import AnimeSerializer
from users.models import Profile
from .services.happiness import calculate_happiness_score


def build_member_profile_map(members) -> dict[str, dict]:
    """Resuelve en lote avatar_url, username y user_id de cada SharedListMember desde su Profile."""
    import urllib.parse
    user_ids: set[int] = set()
    profile_uuids: set[str] = set()
    names_lower: set[str] = set()

    parsed_members = []
    for m in members:
        token = (getattr(m, 'guest_token', '') or '').strip()
        clean_name = urllib.parse.unquote_plus(getattr(m, 'guest_name', '') or '').strip()
        uid = None
        pid = None
        if token.startswith('user_'):
            suffix = token[5:]
            if suffix.isdigit():
                uid = int(suffix)
                user_ids.add(uid)
            elif len(suffix) >= 32:
                pid = suffix
                profile_uuids.add(pid)
        elif token.isdigit():
            uid = int(token)
            user_ids.add(uid)
        if clean_name:
            names_lower.add(clean_name.lower())
        parsed_members.append((m, uid, pid, clean_name.lower()))

    query = Q()
    if user_ids:
        query |= Q(user_id__in=user_ids)
    if profile_uuids:
        query |= Q(id__in=profile_uuids)
    if names_lower:
        for n in names_lower:
            query |= Q(display_name__iexact=n) | Q(user__username__iexact=n)

    by_user_id: dict[int, dict] = {}
    by_profile_id: dict[str, dict] = {}
    by_name: dict[str, dict] = {}

    if query:
        profiles = Profile.objects.select_related('user').filter(query)
        for p in profiles:
            info = {
                'avatar_url': (p.avatar_url or '').strip(),
                'username': p.user.username if p.user else '',
                'user_id': p.user_id,
            }
            by_user_id[p.user_id] = info
            by_profile_id[str(p.id)] = info
            if p.display_name:
                by_name[p.display_name.strip().lower()] = info
            if p.user and p.user.username:
                by_name[p.user.username.strip().lower()] = info

    result: dict[str, dict] = {}
    for m, uid, pid, lname in parsed_members:
        info = None
        if uid is not None and uid in by_user_id:
            info = by_user_id[uid]
        elif pid and pid in by_profile_id:
            info = by_profile_id[pid]
        elif lname and lname in by_name:
            info = by_name[lname]
        if info:
            result[str(m.id)] = info
    return result


def build_member_avatar_map(members) -> dict[str, str]:
    pmap = build_member_profile_map(members)
    return {k: v.get('avatar_url', '') for k, v in pmap.items() if v.get('avatar_url')}

class SharedListVoteSerializer(serializers.ModelSerializer):
    class Meta:
        model = SharedListVote
        fields = ['id', 'candidate', 'voter_id', 'voter_name', 'interest_score', 'voted_at']


class SharedListMemberSerializer(serializers.ModelSerializer):
    sync_status = serializers.SerializerMethodField()
    episodes_behind = serializers.SerializerMethodField()
    avatar_url = serializers.SerializerMethodField()
    username = serializers.SerializerMethodField()
    user_id = serializers.SerializerMethodField()

    class Meta:
        model = SharedListMember
        fields = [
            'id',
            'guest_name',
            'guest_token',
            'avatar_url',
            'username',
            'user_id',
            'role',
            'episodes_watched',
            'last_active_at',
            'joined_at',
            'sync_status',
            'episodes_behind',
        ]

    def _get_profile_info(self, obj):
        profile_map = self.context.get('member_profile_map')
        if profile_map is not None:
            return profile_map.get(str(obj.id), {})
        return build_member_profile_map([obj]).get(str(obj.id), {})

    def get_avatar_url(self, obj):
        return self._get_profile_info(obj).get('avatar_url', '')

    def get_username(self, obj):
        return self._get_profile_info(obj).get('username', '')

    def get_user_id(self, obj):
        return self._get_profile_info(obj).get('user_id', None)

    def get_sync_status(self, obj):
        target = obj.shared_list.current_episode
        if obj.episodes_watched > target:
            return 'adelantado'
        elif obj.episodes_watched == target:
            return 'al_dia'
        return 'atrasado'

    def get_episodes_behind(self, obj):
        target = obj.shared_list.current_episode
        return max(0, target - obj.episodes_watched)


def resolve_anime_episodes(anime) -> int | None:
    """Devuelve el número real de episodios (incluyendo emitidos en vivo si está en emisión / episodes=None)."""
    if not anime:
        return None
    base_eps = anime.episodes or 0
    st = (getattr(anime, 'status', '') or '').upper()
    is_airing = ('RELEASING' in st) or ('AIRING' in st) or (anime.episodes is None)
    if is_airing:
        aired_eps = 0
        try:
            from core.services.fuentes_externas import obtener_episodios_emitidos_anime
            live = obtener_episodios_emitidos_anime(anime.mal_id) or {}
            aired_eps = int(live.get('aired_episodes') or live.get('episodes') or 0)
        except Exception:
            aired_eps = 0
        best = max(aired_eps, base_eps)
        return best if best > 0 else None
    return base_eps if base_eps > 0 else None


class SharedListCandidateSerializer(serializers.ModelSerializer):
    anime = AnimeSerializer(read_only=True)
    anime_id = serializers.IntegerField(source='anime.mal_id', read_only=True)
    title = serializers.CharField(source='anime.title', read_only=True)
    image_url = serializers.CharField(source='anime.image_url', read_only=True)
    score = serializers.SerializerMethodField()
    episodes = serializers.SerializerMethodField()
    avg_interest = serializers.SerializerMethodField()
    votes_count = serializers.SerializerMethodField()
    votes = SharedListVoteSerializer(many=True, read_only=True)
    happiness_result = serializers.SerializerMethodField()

    class Meta:
        model = SharedListCandidate
        fields = [
            'id',
            'shared_list',
            'anime',
            'anime_id',
            'title',
            'image_url',
            'score',
            'episodes',
            'avg_interest',
            'votes_count',
            'suggested_by',
            'added_at',
            'votes',
            'happiness_result',
        ]
        read_only_fields = ['id', 'added_at']

    def get_score(self, obj):
        return float(obj.anime.score) if obj.anime and obj.anime.score is not None else None

    def get_episodes(self, obj):
        return resolve_anime_episodes(obj.anime)

    def get_avg_interest(self, obj):
        scores = [v.interest_score for v in obj.votes.all()]
        return round(sum(scores) / len(scores), 1) if scores else 0.0

    def get_votes_count(self, obj):
        return obj.votes.count()

    def get_happiness_result(self, obj):
        votes_data = [
            {
                "voter_id": v.voter_id,
                "voter_name": v.voter_name,
                "interest_score": v.interest_score,
            }
            for v in obj.votes.all()
        ]
        
        total_members = obj.shared_list.members.count()
        anime = obj.anime
        real_eps = resolve_anime_episodes(anime)

        return calculate_happiness_score(
            votes=votes_data,
            mal_score=float(anime.score) if anime.score else None,
            mal_scored_by=anime.scored_by,
            title=anime.title,
            total_members_count=total_members if total_members > 0 else 4,
            episodes_count=real_eps if real_eps is not None else 0,
            anime_genres=anime.genres if isinstance(anime.genres, list) else [],
            anime_year=anime.season_year,
            anime_format=anime.type,
            criteria_data=obj.shared_list.criteria_data,
        )


class SharedListAnimeParticipationSerializer(serializers.ModelSerializer):
    member_id = serializers.UUIDField(source='member.id', read_only=True)
    guest_token = serializers.CharField(source='member.guest_token', read_only=True)
    guest_name = serializers.SerializerMethodField()
    sync_status = serializers.SerializerMethodField()
    episodes_behind = serializers.SerializerMethodField()

    class Meta:
        model = SharedListAnimeParticipation
        fields = [
            'id',
            'member_id',
            'guest_token',
            'guest_name',
            'episodes_watched',
            'is_participating',
            'sync_status',
            'episodes_behind',
            'joined_at',
        ]

    def get_guest_name(self, obj):
        import urllib.parse
        return urllib.parse.unquote_plus(obj.member.guest_name).strip()

    def get_sync_status(self, obj):
        target = obj.watching_anime.current_episode
        if obj.episodes_watched > target:
            return 'adelantado'
        elif obj.episodes_watched == target:
            return 'al_dia'
        return 'atrasado'

    def get_episodes_behind(self, obj):
        target = obj.watching_anime.current_episode
        return max(0, target - obj.episodes_watched)


class SharedListWatchingAnimeSerializer(serializers.ModelSerializer):
    anime = AnimeSerializer(read_only=True)
    anime_id = serializers.IntegerField(source='anime.mal_id', read_only=True)
    participations = SharedListAnimeParticipationSerializer(many=True, read_only=True)
    participants_count = serializers.SerializerMethodField()
    episodes_total = serializers.SerializerMethodField()
    is_airing = serializers.SerializerMethodField()

    class Meta:
        model = SharedListWatchingAnime
        fields = [
            'id',
            'anime_id',
            'anime',
            'current_episode',
            'episodes_total',
            'is_airing',
            'is_active',
            'started_at',
            'completed_at',
            'participants_count',
            'participations',
        ]

    def get_participants_count(self, obj):
        return obj.participations.filter(is_participating=True).count()

    def get_is_airing(self, obj):
        st = (getattr(obj.anime, 'status', '') or '').upper()
        return ('RELEASING' in st) or ('AIRING' in st) or (obj.anime.episodes is None)

    def get_episodes_total(self, obj):
        base_eps = obj.anime.episodes or 0
        max_part = max((p.episodes_watched for p in obj.participations.all()), default=0)
        if self.get_is_airing(obj):
            aired_eps = 0
            try:
                from core.services.fuentes_externas import obtener_episodios_emitidos_anime
                live = obtener_episodios_emitidos_anime(obj.anime.mal_id) or {}
                aired_eps = int(live.get('aired_episodes') or live.get('episodes') or 0)
            except Exception:
                aired_eps = 0
            return max(aired_eps, base_eps, obj.current_episode or 1, max_part, 1)
        return max(base_eps or 12, obj.current_episode or 1, max_part)


class SharedListSerializer(serializers.ModelSerializer):
    members = serializers.SerializerMethodField()
    members_count = serializers.SerializerMethodField()
    candidates = SharedListCandidateSerializer(many=True, read_only=True)
    watching_animes = SharedListWatchingAnimeSerializer(many=True, read_only=True)
    selected_anime_detail = AnimeSerializer(source='selected_anime', read_only=True)
    catchup_members = serializers.SerializerMethodField()

    class Meta:
        model = SharedList
        fields = [
            'id',
            'name',
            'description',
            'status',
            'invite_code',
            'current_episode',
            'max_members',
            'criteria_data',
            'next_session_date',
            'session_notes',
            'selected_anime',
            'selected_anime_detail',
            'watching_animes',
            'created_at',
            'updated_at',
            'members_count',
            'members',
            'candidates',
            'catchup_members',
        ]
        read_only_fields = ['id', 'invite_code', 'created_at', 'updated_at']

    def to_representation(self, instance):
        data = super().to_representation(instance)
        # Estados estrictos de la sala: 'deciding' ("Decidiendo") o 'watching' ("Viendo")
        has_watching = instance.watching_animes.filter(is_active=True).exists()
        data['status'] = 'watching' if has_watching else 'deciding'
        return data

    def get_members(self, obj):
        import urllib.parse
        seen = set()
        deduped = []
        raw_members = sorted(
            obj.members.all(),
            key=lambda x: (0 if x.role == 'owner' else 1, getattr(x, 'joined_at', None))
        )
        for m in raw_members:
            clean_name = urllib.parse.unquote_plus(m.guest_name).strip()
            dedup_key = clean_name.lower()
            if dedup_key in seen:
                continue
            seen.add(dedup_key)
            deduped.append(m)
        profile_map = build_member_profile_map(deduped)
        ctx = {**self.context, 'member_profile_map': profile_map}
        return SharedListMemberSerializer(deduped, many=True, context=ctx).data

    def get_members_count(self, obj):
        return len(self.get_members(obj))

    def get_catchup_members(self, obj):
        target = obj.current_episode
        seen = set()
        result = []
        raw_members = sorted(
            obj.members.all(),
            key=lambda x: (0 if x.role == 'owner' else 1, getattr(x, 'joined_at', None))
        )
        for m in raw_members:
            import urllib.parse
            clean_name = urllib.parse.unquote_plus(m.guest_name).strip()
            dedup_key = clean_name.lower()
            if dedup_key in seen:
                continue
            seen.add(dedup_key)
            if m.episodes_watched < target:
                result.append({
                    'id': str(m.id),
                    'guest_name': clean_name,
                    'episodes_watched': m.episodes_watched,
                    'episodes_behind': max(0, target - m.episodes_watched),
                })
        return result
