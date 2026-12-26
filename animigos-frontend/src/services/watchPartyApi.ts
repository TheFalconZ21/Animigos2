/**
 * Tipos y Contratos de Datos para Listas Compartidas, Votación por Consenso y Coordinación en Tiempo Real
 * Pilar 1.4 (Tipado Estricto) y Pilar 3 de AGENTS.md.
 */

export interface CandidateVote {
    id: string
    candidate: string
    voter_id: string
    voter_name: string
    interest_score: number
    voted_at: string
}

export interface HappinessResult {
    final_score: number
    finalScore?: number
    interest_mean: number
    interestMean?: number
    interest_dispersion: number
    interestDispersion?: number
    dispersion_penalty?: number
    mal_score_contribution?: number
    popularity_contribution?: number
    duration_contribution?: number
    criteria_contribution?: number
    criteriaContribution?: number
    criteria_details?: Array<{ label: string; delta: number; matched: boolean }>
    criteriaDetails?: Array<{ label: string; delta: number; matched: boolean }>
    quorum_percentage: number
    quorumPercentage?: number
    votes_count: number
    votesCount?: number
    total_members: number
    totalMembers?: number
    explanations: string[]
}

export interface RoomCandidate {
    id: string
    anime_id: number
    title: string
    image_url: string
    score: number | null
    episodes?: number | null
    avg_interest: number
    votes_count: number
    suggested_by: string
    votes?: CandidateVote[]
    happiness_result?: HappinessResult
}

export interface RoomSelectedAnime {
    mal_id: number
    title: string
    image_url: string
    score: number | null
    episodes: number | null
    synopsis?: string
}

export interface RoomMember {
    id: string
    guest_name: string
    guest_token: string
    avatar_url?: string | null
    username?: string | null
    user_id?: number | null
    role: 'owner' | 'member' | 'guest'
    episodes_watched: number
    episodes_behind: number
    sync_status: 'al_dia' | 'atrasado' | 'adelantado'
    last_active_at: string | null
}

export interface CatchupMember {
    id: string
    guest_name: string
    episodes_watched: number
    episodes_behind: number
}

export interface WatchingAnimeParticipation {
    id: string
    member_id: string
    guest_name: string
    guest_token: string
    episodes_watched: number
    is_participating: boolean
    sync_status: 'al_dia' | 'atrasado' | 'adelantado'
    episodes_behind: number
    joined_at?: string
}

export interface WatchingAnimeItem {
    id: string
    anime_id: number
    anime: RoomSelectedAnime
    current_episode: number
    episodes_total: number
    is_airing?: boolean
    is_active: boolean
    participants_count: number
    participations: WatchingAnimeParticipation[]
    started_at?: string
}

export interface RoomSummary {
    id: string
    name: string
    description: string
    status: 'deciding' | 'watching' | 'candidates' | 'voting' | 'selected' | 'completed'
    invite_code: string
    current_episode: number
    max_members?: number
    criteria_data?: {
        duration?: string
        min_episodes?: number | null
        max_episodes?: number | null
        genres?: string
        preferred_genres?: string[]
        years?: string
        min_year?: number | null
        max_year?: number | null
        format?: string
        min_score?: string
        [key: string]: any
    }
    next_session_date: string | null
    session_notes: string
    members_count: number
    members: RoomMember[]
    catchup_members: CatchupMember[]
    candidates: RoomCandidate[]
    selected_anime: RoomSelectedAnime | null
    selected_anime_detail?: RoomSelectedAnime | null
    watching_animes?: WatchingAnimeItem[]
}

export interface ChatMessage {
    id: string
    sender: string
    text: string
    timestamp: number
}

export interface FloatingReaction {
    id: string
    sender: string
    emoji: string
    timestamp: number
    xPos: number
}

export type ConnectionStatus = 'connecting' | 'connected' | 'reconnecting' | 'disconnected'

import { getAuthHeaders } from './authApi'

const rawApi = (import.meta.env.VITE_API_URL || '/api').trim().replace(/\/+$/, ''); const API_BASE_URL = rawApi.endsWith('/api') ? rawApi : `${rawApi}/api`
const API_BASE = `${API_BASE_URL}/groups`

export async function fetchAllRooms(token?: string): Promise<RoomSummary[]> {
    const url = new URL(`${API_BASE}/`, window.location.origin)
    if (token) url.searchParams.set('token', token)
    const res = await fetch(url.toString(), {
        headers: getAuthHeaders(),
        credentials: 'include',
    })
    if (!res.ok) throw new Error('No se pudieron cargar las salas grupales')
    const data = await res.json()
    return Array.isArray(data) ? data : data.results || []
}

export async function createRoomApi(data: {
    name: string
    description?: string
    creator_name?: string
    guest_token?: string
}): Promise<RoomSummary> {
    const res = await fetch(`${API_BASE}/`, {
        method: 'POST',
        headers: getAuthHeaders(),
        credentials: 'include',
        body: JSON.stringify(data),
    })
    if (!res.ok) throw new Error('No se pudo crear la sala grupal')
    return res.json()
}

export async function fetchRoomByCode(code: string): Promise<RoomSummary> {
    const res = await fetch(`${API_BASE}/by_code/?code=${encodeURIComponent(code)}`, {
        headers: getAuthHeaders(),
        credentials: 'include',
    })
    if (!res.ok) throw new Error('Sala no encontrada con el código ingresado')
    return res.json()
}

export async function fetchRoomById(id: string): Promise<RoomSummary> {
    const res = await fetch(`${API_BASE}/${id}/`, {
        headers: getAuthHeaders(),
        credentials: 'include',
    })
    if (!res.ok) throw new Error('No se pudo cargar la información de la sala')
    return res.json()
}

export async function joinRoomApi(roomId: string, guestName: string, guestToken: string): Promise<any> {
    const res = await fetch(`${API_BASE}/${roomId}/join/`, {
        method: 'POST',
        headers: getAuthHeaders(),
        credentials: 'include',
        body: JSON.stringify({ guest_name: guestName, guest_token: guestToken }),
    })
    if (!res.ok) throw new Error('No se pudo unir a la sala grupal')
    return res.json()
}

export async function nominateCandidateApi(roomId: string, animeId: number, suggestedBy?: string): Promise<RoomSummary> {
    const res = await fetch(`${API_BASE}/${roomId}/nominate/`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        credentials: 'include',
        body: JSON.stringify({ anime_id: animeId, suggested_by: suggestedBy }),
    })
    if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.error || 'No se pudo postular el anime')
    }
    return res.json()
}

export async function removeCandidateApi(
    roomId: string,
    candidateId: string,
    guestToken?: string,
    guestName?: string
): Promise<RoomSummary> {
    const res = await fetch(`${API_BASE}/${roomId}/remove_candidate/`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        credentials: 'include',
        body: JSON.stringify({
            candidate_id: candidateId,
            guest_token: guestToken,
            guest_name: guestName,
        }),
    })
    if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.error || 'No se pudo eliminar el candidato')
    }
    return res.json()
}

export async function voteCandidateApi(
    roomId: string,
    candidateId: string,
    score: number,
    voterId: string,
    voterName: string
): Promise<RoomSummary> {
    const res = await fetch(`${API_BASE}/${roomId}/vote/`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        credentials: 'include',
        body: JSON.stringify({
            candidate_id: candidateId,
            interest_score: Math.round(score),
            voter_id: voterId,
            voter_name: voterName,
        }),
    })
    if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.error || 'No se pudo emitir el voto')
    }
    return res.json()
}

export async function updateMyProgressApi(
    roomId: string,
    data: { guest_token?: string; guest_name?: string; episodes_watched: number }
): Promise<RoomSummary> {
    const res = await fetch(`${API_BASE}/${roomId}/update_my_progress/`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        credentials: 'include',
        body: JSON.stringify(data),
    })
    if (!res.ok) throw new Error('No se pudo actualizar el progreso individual')
    return res.json()
}

export async function setGroupEpisodeApi(roomId: string, episode: number): Promise<RoomSummary> {
    const res = await fetch(`${API_BASE}/${roomId}/set_group_episode/`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        credentials: 'include',
        body: JSON.stringify({ episode }),
    })
    if (!res.ok) throw new Error('No se pudo actualizar la meta grupal')
    return res.json()
}

export async function scheduleGroupSessionApi(
    roomId: string,
    data: { next_session_date?: string | null; session_notes?: string }
): Promise<RoomSummary> {
    const res = await fetch(`${API_BASE}/${roomId}/schedule_session/`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        credentials: 'include',
        body: JSON.stringify(data),
    })
    if (!res.ok) throw new Error('No se pudo agendar la sesión')
    return res.json()
}

export async function selectWinningAnimeApi(
    roomId: string,
    animeId: number,
    action: 'add' | 'remove' | 'toggle' = 'toggle',
    guestToken?: string
): Promise<RoomSummary> {
    const res = await fetch(`${API_BASE}/${roomId}/select_winner/`, {
        method: 'POST',
        headers: getAuthHeaders(),
        credentials: 'include',
        body: JSON.stringify({ anime_id: animeId, action, guest_token: guestToken }),
    })
    if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.error || 'No se pudo actualizar el anime para la maratón grupal')
    }
    return res.json()
}

export async function joinWatchingAnimeApi(
    roomId: string,
    data: {
        watching_anime_id?: string
        anime_id?: number
        guest_token?: string
        guest_name?: string
    }
): Promise<RoomSummary> {
    const res = await fetch(`${API_BASE}/${roomId}/join_anime/`, {
        method: 'POST',
        headers: getAuthHeaders(),
        credentials: 'include',
        body: JSON.stringify(data),
    })
    if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.error || 'No se pudo unir a la maratón de este anime')
    }
    return res.json()
}

export async function updateAnimeProgressApi(
    roomId: string,
    data: {
        watching_anime_id: string
        episodes_watched: number
        guest_token?: string
        guest_name?: string
    }
): Promise<RoomSummary> {
    const res = await fetch(`${API_BASE}/${roomId}/update_anime_progress/`, {
        method: 'POST',
        headers: getAuthHeaders(),
        credentials: 'include',
        body: JSON.stringify(data),
    })
    if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.error || 'No se pudo actualizar el progreso del anime')
    }
    return res.json()
}

export async function setAnimeTargetApi(
    roomId: string,
    data: {
        watching_anime_id: string
        episode: number
        guest_token?: string
    }
): Promise<RoomSummary> {
    const res = await fetch(`${API_BASE}/${roomId}/set_anime_target/`, {
        method: 'POST',
        headers: getAuthHeaders(),
        credentials: 'include',
        body: JSON.stringify(data),
    })
    if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.error || 'No se pudo actualizar la meta del anime')
    }
    return res.json()
}

export async function updateRoomSettingsApi(
    roomId: string,
    data: {
        max_members?: number
        criteria_data?: Record<string, any>
        name?: string
        description?: string
        guest_token?: string
    }
): Promise<RoomSummary> {
    const res = await fetch(`${API_BASE}/${roomId}/update_settings/`, {
        method: 'POST',
        headers: getAuthHeaders(),
        credentials: 'include',
        body: JSON.stringify(data),
    })
    if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.error || 'No se pudieron actualizar los ajustes de la sala')
    }
    return res.json()
}

export async function kickRoomMemberApi(
    roomId: string,
    memberId: string,
    guestToken?: string
): Promise<RoomSummary> {
    const res = await fetch(`${API_BASE}/${roomId}/kick_member/`, {
        method: 'POST',
        headers: getAuthHeaders(),
        credentials: 'include',
        body: JSON.stringify({ member_id: memberId, guest_token: guestToken }),
    })
    if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.error || 'No se pudo expulsar al integrante')
    }
    return res.json()
}

export async function inviteFriendToRoomApi(
    roomId: string,
    friend: { friend_id?: number; friend_username?: string },
    guestToken?: string
): Promise<{ message: string; already_in_room?: boolean; room: RoomSummary }> {
    const res = await fetch(`${API_BASE}/${roomId}/invite_friend/`, {
        method: 'POST',
        headers: getAuthHeaders(),
        credentials: 'include',
        body: JSON.stringify({
            ...friend,
            guest_token: guestToken,
        }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
        throw new Error(data.error || 'No se pudo invitar al amigo a la sala')
    }
    return data
}

export async function dissolveRoomApi(
    roomId: string,
    guestToken?: string
): Promise<{ success: boolean; message: string }> {
    const res = await fetch(`${API_BASE}/${roomId}/dissolve/`, {
        method: 'POST',
        headers: getAuthHeaders(),
        credentials: 'include',
        body: JSON.stringify({ guest_token: guestToken }),
    })
    if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.error || 'No se pudo disolver la sala grupal')
    }
    return res.json()
}
