import { API_BASE_URL } from './apiConfig'
import { getAuthHeaders } from './authApi'

export type WatchGuideVisibility = 'private' | 'friends' | 'public'

export interface WatchGuideFriendEntry {
    user_id: number
    username: string
    display_name: string
    avatar_url: string
    score: number | null
    status: string
    episodes_watched: number
}

export interface WatchGuideStepItem {
    step_id: string
    mal_id: number
    title: string
    image_url: string
    year?: number | null
    type?: string
    episodes_range?: string
    anime_episodes?: number
    step_episodes?: number
    start_ep?: number
    end_ep?: number
    step_hours?: number
    mal_score?: number | null
    effective_score?: number | null
    user_score?: number | null
    note: string
    order: number
    viewer_status?: string | null
    viewer_episodes_watched?: number
    viewer_raw_episodes_watched?: number
    viewer_completed?: boolean
    viewer_score?: number | null
    friends_watched?: WatchGuideFriendEntry[]
}

export interface WatchGuideCurrentStep {
    step_id: string
    order: number
    mal_id: number
    title: string
    image_url: string
    episodes_range?: string
    start_ep: number
    end_ep: number
    anime_total_eps: number
    step_eps: number
    watched_eps: number
    raw_watched_eps: number
    next_ep: number
    note?: string
}

export interface WatchGuideProgress {
    percent: number
    completed_steps: number
    total_steps: number
    completed_animes: number
    total_animes: number
    watched_episodes: number
    total_episodes: number
    hours_total: number
    hours_watched: number
    hours_remaining: number
    current_step: WatchGuideCurrentStep | null
}

export interface WatchGuideAuthor {
    id: number
    username: string
    display_name: string
    avatar_url: string
}

export interface WatchGuideComment {
    id: string
    user_id: number
    username: string
    display_name: string
    avatar_url: string
    text: string
    created_at: string
}

export interface WatchGuide {
    id: string
    title: string
    description: string
    visibility: WatchGuideVisibility
    is_public: boolean
    is_ordered?: boolean
    items: WatchGuideStepItem[]
    items_count: number
    unique_animes_count?: number
    avg_score: number | null
    hours_total?: number
    progress?: WatchGuideProgress
    is_owner: boolean
    is_saved?: boolean
    is_active?: boolean
    likes_count?: number
    liked_by_me?: boolean
    comments_count?: number
    comments?: WatchGuideComment[]
    author: WatchGuideAuthor
    created_at: string
    updated_at: string
}

export type WatchGuideScope = 'mine' | 'friends' | 'community' | 'active'
export type WatchGuideSort = 'recent' | 'likes' | 'score' | 'short'

export interface WatchGuideFilters {
    q?: string
    sort?: WatchGuideSort
    minScore?: number | null
    maxHours?: number | null
}

export interface WatchGuidePayload {
    title: string
    description?: string
    visibility?: WatchGuideVisibility
    is_ordered?: boolean
    items: Array<{
        step_id?: string
        mal_id: number
        title: string
        image_url: string
        year?: number | null
        type?: string
        episodes_range?: string
        user_score?: number | null
        note?: string
    }>
}

export async function fetchWatchGuides(
    scope: WatchGuideScope = 'mine',
    filters: WatchGuideFilters = {}
): Promise<WatchGuide[]> {
    const params = new URLSearchParams({ scope })
    if (filters.q?.trim()) params.set('q', filters.q.trim())
    if (filters.sort && filters.sort !== 'recent') params.set('sort', filters.sort)
    if (filters.minScore != null && filters.minScore > 0) params.set('min_score', String(filters.minScore))
    if (filters.maxHours != null && filters.maxHours > 0) params.set('max_hours', String(filters.maxHours))

    const res = await fetch(`${API_BASE_URL}/users/guides/?${params.toString()}`, {
        method: 'GET',
        headers: getAuthHeaders(),
        credentials: 'include',
    })
    if (!res.ok) throw new Error(`Error ${res.status} al cargar las guías.`)
    const data = await res.json()
    return Array.isArray(data.guides) ? data.guides : []
}

export async function fetchWatchGuideById(guideId: string): Promise<WatchGuide> {
    const res = await fetch(`${API_BASE_URL}/users/guides/${encodeURIComponent(guideId)}/`, {
        method: 'GET',
        headers: getAuthHeaders(),
        credentials: 'include',
    })
    if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.error || `Error ${res.status} al cargar la guía.`)
    }
    const data = await res.json()
    return data.guide
}

export async function createWatchGuide(payload: WatchGuidePayload): Promise<WatchGuide> {
    const res = await fetch(`${API_BASE_URL}/users/guides/`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        credentials: 'include',
        body: JSON.stringify(payload),
    })
    if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.error || `Error ${res.status} al crear la guía.`)
    }
    const data = await res.json()
    return data.guide
}

export async function updateWatchGuide(guideId: string, payload: Partial<WatchGuidePayload>): Promise<WatchGuide> {
    const res = await fetch(`${API_BASE_URL}/users/guides/${encodeURIComponent(guideId)}/`, {
        method: 'PATCH',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        credentials: 'include',
        body: JSON.stringify(payload),
    })
    if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.error || `Error ${res.status} al actualizar la guía.`)
    }
    const data = await res.json()
    return data.guide
}

export async function deleteWatchGuide(guideId: string): Promise<void> {
    const res = await fetch(`${API_BASE_URL}/users/guides/${encodeURIComponent(guideId)}/`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
        credentials: 'include',
    })
    if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.error || `Error ${res.status} al eliminar la guía.`)
    }
}

export async function recommendWatchGuide(
    guideId: string,
    payload: { recipient_ids: number[]; message?: string }
): Promise<{ success: boolean; sent_count: number; message: string }> {
    const res = await fetch(`${API_BASE_URL}/users/guides/${encodeURIComponent(guideId)}/recommend/`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        credentials: 'include',
        body: JSON.stringify(payload),
    })
    if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.error || `Error ${res.status} al recomendar la guía.`)
    }
    return res.json()
}

export async function toggleGuideLike(guideId: string): Promise<{ liked: boolean; likes_count: number }> {
    const res = await fetch(`${API_BASE_URL}/users/guides/${encodeURIComponent(guideId)}/like/`, {
        method: 'POST',
        headers: getAuthHeaders(),
        credentials: 'include',
    })
    if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.error || `Error ${res.status} al dar me gusta.`)
    }
    return res.json()
}

export async function postGuideComment(
    guideId: string,
    text: string
): Promise<{ comment: WatchGuideComment; comments: WatchGuideComment[]; comments_count: number }> {
    const res = await fetch(`${API_BASE_URL}/users/guides/${encodeURIComponent(guideId)}/comments/`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        credentials: 'include',
        body: JSON.stringify({ text }),
    })
    if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.error || `Error ${res.status} al publicar comentario.`)
    }
    return res.json()
}

export async function deleteGuideComment(
    guideId: string,
    commentId: string
): Promise<{ comments: WatchGuideComment[]; comments_count: number }> {
    const res = await fetch(
        `${API_BASE_URL}/users/guides/${encodeURIComponent(guideId)}/comments/${encodeURIComponent(commentId)}/`,
        {
            method: 'DELETE',
            headers: getAuthHeaders(),
            credentials: 'include',
        }
    )
    if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.error || `Error ${res.status} al eliminar comentario.`)
    }
    return res.json()
}

export async function toggleGuideSave(guideId: string): Promise<{
    saved: boolean
    is_active: boolean
    added_to_list_count?: number
    already_in_list_count?: number
}> {
    const res = await fetch(`${API_BASE_URL}/users/guides/${encodeURIComponent(guideId)}/save/`, {
        method: 'POST',
        headers: getAuthHeaders(),
        credentials: 'include',
    })
    if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.error || `Error ${res.status} al guardar la colección.`)
    }
    return res.json()
}

export async function toggleGuideActivate(guideId: string): Promise<{
    saved: boolean
    is_active: boolean
    added_to_list_count?: number
}> {
    const res = await fetch(`${API_BASE_URL}/users/guides/${encodeURIComponent(guideId)}/activate/`, {
        method: 'POST',
        headers: getAuthHeaders(),
        credentials: 'include',
    })
    if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.error || `Error ${res.status} al activar la colección en Agenda.`)
    }
    return res.json()
}
