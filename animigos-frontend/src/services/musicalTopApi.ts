import { getAuthHeaders } from './authApi'

const rawApi = (import.meta.env.VITE_API_URL || '/api').trim().replace(/\/+$/, '')
const API_BASE_URL = rawApi.endsWith('/api') ? rawApi : `${rawApi}/api`

export type MusicalThemeType = 'OP' | 'ED'
export type MusicalTopCategory = 'OP' | 'ED' | 'MIX'

export interface AnimeThemeItem {
    id: number
    animethemes_id: number
    mal_id: number
    anime_title: string
    anime_title_english: string
    anime_image: string
    studio: string
    season_year?: number | null
    anime_rank?: number | null
    anime_score?: number | null
    user_score?: number | null
    user_status?: string | null
    theme_type: MusicalThemeType
    sequence: number
    slug: string
    song_title: string
    song_title_native?: string
    artists: string[]
    artists_display: string
    episodes?: string
    video_url: string
    audio_url: string
    resolution?: number | null
    is_creditless: boolean
    is_spoiler: boolean
    is_nsfw: boolean
    animethemes_url: string
}

export interface MusicalTopEntryItem {
    theme_id?: number | null
    animethemes_id?: number | null
    mal_id?: number | null
    anime_title: string
    anime_image: string
    studio: string
    theme_type: MusicalThemeType
    sequence: number
    slug: string
    song_title: string
    artists: string[]
    artists_display: string
    video_url: string
    audio_url: string
    animethemes_url: string
    start_sec: number
    length_sec: number
    duration_sec: number
    note?: string
}

export interface MusicalTopAuthor {
    id: number
    username: string
    display_name: string
    avatar_url: string
}

export interface MusicalTopRenderState {
    render_status: 'none' | 'queued' | 'rendering' | 'ready' | 'error'
    render_progress: number
    render_stage: string
    render_video_url: string | null
    render_file_size: number
    render_error?: string | null
}

export interface UserMusicalTopItem {
    id: string
    title: string
    description: string
    category: MusicalTopCategory
    fade_seconds: number
    is_public: boolean
    share_slug: string
    items: MusicalTopEntryItem[]
    items_count: number
    likes_count: number
    liked_by_me: boolean
    views_count: number
    is_owner: boolean
    author: MusicalTopAuthor
    created_at: string
    updated_at: string
    render_status?: 'none' | 'queued' | 'rendering' | 'ready' | 'error'
    render_progress?: number
    render_stage?: string
    render_video_url?: string | null
    render_file_size?: number
    render_error?: string | null
}

/**
 * Devuelve la URL de audio ligero (.ogg ~3.5 MB) desde a.animethemes.moe,
 * derivándola automáticamente desde video_url si audio_url viene vacío.
 */
export function resolveThemeAudioUrl(item: { audio_url?: string | null; video_url?: string | null }): string {
    const rawAudio = (item.audio_url || '').trim()
    if (rawAudio) return rawAudio
    const rawVideo = (item.video_url || '').trim()
    if (!rawVideo) return ''
    if (rawVideo.includes('v.animethemes.moe/')) {
        return rawVideo
            .replace('https://v.animethemes.moe/', 'https://a.animethemes.moe/')
            .replace('http://v.animethemes.moe/', 'https://a.animethemes.moe/')
            .replace(/\.webm(\?.*)?$/i, '.ogg')
    }
    return rawVideo
}

/**
 * Resuelve la URL absoluta de streaming para un MP4 pre-renderizado en el backend.
 */
export function resolveTopRenderedVideoUrl(relativeOrAbs?: string | null): string | null {
    if (!relativeOrAbs) return null
    const clean = relativeOrAbs.trim()
    if (!clean) return null
    if (/^https?:\/\//i.test(clean)) return clean
    const originBase = API_BASE_URL.replace(/\/api\/?$/, '')
    if (clean.startsWith('/')) return `${originBase}${clean}`
    return `${originBase}/${clean}`
}

export async function triggerMusicalTopRender(topId: string): Promise<MusicalTopRenderState> {
    const res = await fetch(`${API_BASE_URL}/users/musical-tops/${encodeURIComponent(topId)}/render/`, {
        method: 'POST',
        headers: getAuthHeaders(),
        credentials: 'include',
    })
    if (!res.ok) {
        return {
            render_status: 'error',
            render_progress: 0,
            render_stage: 'No se pudo iniciar el renderizado.',
            render_video_url: null,
            render_file_size: 0,
            render_error: `HTTP ${res.status}`,
        }
    }
    return res.json()
}

export async function fetchMusicalTopRenderStatus(topId: string): Promise<MusicalTopRenderState> {
    const res = await fetch(`${API_BASE_URL}/users/musical-tops/${encodeURIComponent(topId)}/render/`, {
        method: 'GET',
        headers: getAuthHeaders(),
        credentials: 'include',
    })
    if (!res.ok) {
        return {
            render_status: 'none',
            render_progress: 0,
            render_stage: '',
            render_video_url: null,
            render_file_size: 0,
        }
    }
    return res.json()
}

export async function searchMusicalThemes(params?: {
    q?: string
    type?: 'ALL' | 'OP' | 'ED'
    source?: 'my_list' | 'catalog'
    onlyMyList?: boolean
    malId?: number
    page?: number
    pageSize?: number
    limit?: number
}): Promise<{
    results: AnimeThemeItem[]
    count: number
    total: number
    page: number
    page_size: number
    total_pages: number
    has_prev: boolean
    has_next: boolean
    stats: { total_ops: number; total_eds: number }
}> {
    const query = new URLSearchParams()
    if (params?.q?.trim()) query.set('q', params.q.trim())
    if (params?.type && params.type !== 'ALL') query.set('type', params.type)
    if (params?.source) query.set('source', params.source)
    else if (params?.onlyMyList) query.set('only_my_list', 'true')
    if (params?.malId) query.set('mal_id', String(params.malId))
    if (params?.page) query.set('page', String(params.page))
    if (params?.pageSize) query.set('page_size', String(params.pageSize))
    else if (params?.limit) query.set('limit', String(params.limit))

    const res = await fetch(`${API_BASE_URL}/users/musical-themes/search/?${query.toString()}`, {
        headers: getAuthHeaders(),
        credentials: 'include',
    })
    if (!res.ok) throw new Error('No se pudieron cargar los temas musicales.')
    return res.json()
}

export async function fetchCommunityMusicalTops(params?: {
    scope?: 'all' | 'friends'
    q?: string
    category?: 'ALL' | 'OP' | 'ED' | 'MIX'
}): Promise<{
    results: UserMusicalTopItem[]
    count: number
}> {
    const query = new URLSearchParams()
    if (params?.scope) query.set('scope', params.scope)
    if (params?.q?.trim()) query.set('q', params.q.trim())
    if (params?.category && params.category !== 'ALL') query.set('category', params.category)

    const res = await fetch(`${API_BASE_URL}/users/musical-tops/community/?${query.toString()}`, {
        headers: getAuthHeaders(),
        credentials: 'include',
    })
    if (!res.ok) throw new Error('No se pudieron cargar los rankings musicales.')
    return res.json()
}

export async function fetchMusicalTops(scope: 'all' | 'friends' = 'all'): Promise<{
    my_tops: UserMusicalTopItem[]
    community_tops: UserMusicalTopItem[]
}> {
    const res = await fetch(`${API_BASE_URL}/users/musical-tops/?scope=${scope}`, {
        headers: getAuthHeaders(),
        credentials: 'include',
    })
    if (!res.ok) throw new Error('No se pudieron cargar tus Tops Musicales.')
    return res.json()
}

export async function createMusicalTop(payload: {
    title: string
    description?: string
    category: MusicalTopCategory
    fade_seconds?: number
    is_public?: boolean
    items?: MusicalTopEntryItem[]
}): Promise<UserMusicalTopItem> {
    const res = await fetch(`${API_BASE_URL}/users/musical-tops/`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        credentials: 'include',
        body: JSON.stringify(payload),
    })
    if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.error || 'Error al crear Top Musical.')
    }
    return res.json()
}

export async function updateMusicalTop(
    topId: string,
    payload: Partial<{
        title: string
        description: string
        category: MusicalTopCategory
        fade_seconds: number
        is_public: boolean
        items: MusicalTopEntryItem[]
    }>
): Promise<UserMusicalTopItem> {
    const res = await fetch(`${API_BASE_URL}/users/musical-tops/${encodeURIComponent(topId)}/`, {
        method: 'PATCH',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        credentials: 'include',
        body: JSON.stringify(payload),
    })
    if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.error || 'Error al guardar Top Musical.')
    }
    return res.json()
}

export async function deleteMusicalTop(topId: string): Promise<void> {
    const res = await fetch(`${API_BASE_URL}/users/musical-tops/${encodeURIComponent(topId)}/`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
        credentials: 'include',
    })
    if (!res.ok) throw new Error('Error al eliminar Top Musical.')
}

export async function fetchSharedMusicalTop(shareSlug: string): Promise<UserMusicalTopItem> {
    const res = await fetch(`${API_BASE_URL}/users/musical-tops/shared/${encodeURIComponent(shareSlug)}/`, {
        headers: getAuthHeaders(),
        credentials: 'include',
    })
    if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.error || 'No se encontró este Top Musical compartido.')
    }
    return res.json()
}

export async function toggleMusicalTopLike(topId: string): Promise<UserMusicalTopItem> {
    const res = await fetch(`${API_BASE_URL}/users/musical-tops/${encodeURIComponent(topId)}/like/`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        credentials: 'include',
    })
    if (!res.ok) throw new Error('Error al dar me gusta.')
    return res.json()
}

export async function shareMusicalTop(
    topId: string,
    payload: { note?: string; recipient_username?: string }
): Promise<{ status: string; message: string; share_path: string }> {
    const res = await fetch(`${API_BASE_URL}/users/musical-tops/${encodeURIComponent(topId)}/share/`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        credentials: 'include',
        body: JSON.stringify(payload),
    })
    if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.error || 'No se pudo compartir el Top Musical.')
    }
    return res.json()
}

export interface VideoExportJobStatus {
    job_id: string
    status: 'queued' | 'rendering' | 'ready' | 'error'
    progress: number
    stage: string
    filename: string
    file_size?: number
    error?: string | null
}

export async function startMusicalTopVideoExport(
    topId: string,
    payload?: {
        title?: string
        fade_seconds?: number
        include_overlay?: boolean
        items?: MusicalTopEntryItem[]
    }
): Promise<VideoExportJobStatus> {
    const res = await fetch(`${API_BASE_URL}/users/musical-tops/${encodeURIComponent(topId)}/export-video/`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        credentials: 'include',
        body: JSON.stringify(payload || {}),
    })
    if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.error || 'No se pudo iniciar la exportación del video.')
    }
    return res.json()
}

export async function fetchMusicalTopVideoExportStatus(jobId: string): Promise<VideoExportJobStatus> {
    const res = await fetch(`${API_BASE_URL}/users/musical-tops/exports/${encodeURIComponent(jobId)}/status/`, {
        headers: getAuthHeaders(),
        credentials: 'include',
    })
    if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.error || 'Error al consultar el estado del video.')
    }
    return res.json()
}

export function getMusicalTopVideoDownloadUrl(jobId: string): string {
    return `${API_BASE_URL}/users/musical-tops/exports/${encodeURIComponent(jobId)}/download/`
}

const WATCHED_TOPS_STORAGE_KEY = 'animigos_watched_musical_tops_v1'

function readWatchedMap(): Record<string, string> {
    try {
        const raw = window.localStorage.getItem(WATCHED_TOPS_STORAGE_KEY)
        if (!raw) return {}
        const parsed = JSON.parse(raw)
        return parsed && typeof parsed === 'object' ? parsed : {}
    } catch {
        return {}
    }
}

export function hasWatchedMusicalTop(topId: string, updatedAt?: string): boolean {
    if (!topId) return false
    const map = readWatchedMap()
    const saved = map[topId]
    if (!saved) return false
    return updatedAt ? saved === updatedAt : true
}

export function markMusicalTopWatched(topId: string, updatedAt?: string): void {
    if (!topId) return
    try {
        const map = readWatchedMap()
        map[topId] = updatedAt || '1'
        window.localStorage.setItem(WATCHED_TOPS_STORAGE_KEY, JSON.stringify(map))
    } catch {
        // noop
    }
}
