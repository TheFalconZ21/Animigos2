/**
 * Servicio completo de Manga, Manhwa, Manhua y Pornhwa (+18)
 * Catálogo, Fichas, Cruce Anime<->Manga, Mi Lista, Ranking, Calendario, Agenda y Recomendador.
 */

import { getAuthHeaders } from './authApi'

const rawApi = (import.meta.env.VITE_API_URL || '/api').trim().replace(/\/+$/, '')
const API_BASE_URL = rawApi.endsWith('/api') ? rawApi : `${rawApi}/api`

export type MangaSubtype = 'MANGA' | 'MANHWA' | 'MANHUA' | 'NOVEL' | 'ONE_SHOT' | 'PORNHWA'
export type EstadoListaManga = 'leyendo' | 'leido' | 'pendiente' | 'esperando' | 'dropeado'

export interface MangaTagItem {
    name: string
    category: string
    rank: number
    spoiler?: boolean
}

export interface MangaAuthorItem {
    id: number
    name: string
    native_name?: string
    image_url?: string
    role?: string
    role_display: string
    category?: string
}

export interface MangaCharacterItem {
    id: number
    name: string
    native_name?: string
    image_url: string
    role: string
    role_display: string
    favourites: number
    description?: string
}

export interface MangaRelationItem {
    relation_type: string
    relation_type_display: string
    media_type: 'ANIME' | 'MANGA' | string
    anilist_id: number
    mal_id?: number | null
    in_animigos_catalog?: boolean
    format: string
    format_display: string
    title: string
    title_english?: string
    image_url: string
    year?: number | null
    status?: string
    score?: number | null
}

export interface MangaExternalLink {
    site: string
    url: string
    type?: string
    language?: string
    color?: string
    icon?: string
}

export interface ApiMangaData {
    id?: number
    anilist_id: number
    mal_id?: number | null
    mangadex_id?: string | null
    mangaupdates_id?: number | null
    title: string
    title_english?: string
    title_native?: string
    synopsis: string
    synopsis_es?: string
    synopsis_display?: string
    image_url: string
    banner_url?: string
    cover_color?: string
    score?: string | number | null
    rank?: number | null
    rank_score?: number | null
    popularity: number
    favourites: number
    trending: number
    format: string
    country_of_origin: string
    subtype: MangaSubtype | string
    subtype_display: string
    is_adult?: boolean
    is_pornhwa?: boolean
    content_rating?: string
    status: string
    status_display: string
    chapters?: number | null
    volumes?: number | null
    latest_chapter?: string
    latest_chapter_num?: number | null
    latest_chapter_at?: string | null
    release_weekday?: number | null
    start_year?: number | null
    end_year?: number | null
    genres: string[]
    tags_data?: MangaTagItem[]
    authors_data?: MangaAuthorItem[]
    related_anime_mal_ids?: number[]
}

export interface ApiMangaDetailData extends ApiMangaData {
    synonyms?: string[]
    start_date?: string | null
    end_date?: string | null
    characters_data?: MangaCharacterItem[]
    relations_data?: MangaRelationItem[]
    external_links?: MangaExternalLink[]
    is_detail_synced?: boolean
    last_synced_at?: string
}

export interface MangaFilterParams {
    q?: string
    genre?: string
    tag?: string
    formato?: string
    include_adult?: boolean
    only_adult?: boolean
    status?: string
    year?: number | string
    min_score?: number | string
    ordering?: string
    page?: number
    page_size?: number
}

export interface MangaPaginatedResponse {
    count: number
    page: number
    page_size: number
    next: string | null
    previous: string | null
    source?: string
    results: ApiMangaData[]
}

export interface MangaTaxonomiesResponse {
    genres: string[]
    years: number[]
    formats: { id: string; label: string; adult?: boolean }[]
    statuses: { id: string; label: string }[]
    cached_count: number
}

export interface UserMangaEntryItem {
    id: string
    manga_id: number
    anilist_id?: number | null
    status: EstadoListaManga
    score: number | null
    chapters_read: number
    volumes_read: number
    is_favorite: boolean
    folder_id: string | null
    folder_name: string | null
    tags: string[]
    notes: string
    manga: ApiMangaData
    created_at: string
    updated_at: string
}

export interface UserMangaFolderItem {
    id: string
    name: string
    entries_count: number
    covers: string[]
}

export interface MyMangaListResponse {
    entries: UserMangaEntryItem[]
    folders: UserMangaFolderItem[]
    stats: {
        total_entries: number
        total_chapters: number
        total_volumes: number
        estimated_hours: number
    }
}

export interface MangaRankingEntry {
    rank: number
    user_id: number
    username: string
    display_name: string
    avatar_url: string
    total_chapters: number
    total_volumes: number
    total_mangas: number
    estimated_hours: number
    is_me: boolean
}

export interface MangaRankingResponse {
    scope: string
    total_users: number
    mean_chapters: number
    std_chapters: number
    my_rank: MangaRankingEntry | null
    my_percentile: number
    leaderboard: MangaRankingEntry[]
}

export interface MangaAgendaItem {
    entry_id: string
    manga_id: number
    anilist_id?: number | null
    title: string
    image_url: string
    subtype: string
    is_pornhwa: boolean
    status: EstadoListaManga
    manga_status: string
    chapters_read: number
    latest_chapter: string
    known_total_chapters: number | null
    pending_chapters: number
    estimated_minutes: number
    latest_chapter_at: string | null
    release_weekday: number | null
}

export interface MangaAgendaResponse {
    total_following: number
    total_pending_chapters: number
    estimated_catchup_minutes: number
    items: MangaAgendaItem[]
}

export interface MangaMonthlyReleaseItem extends ApiMangaData {
    release_date: string
    release_day: number
    volume_label: string
    is_estimated?: boolean
}

export interface MangaCalendarMonth {
    month_key: string
    year: number
    month: number
    label: string
    short_label: string
    kanji: string
    items: MangaMonthlyReleaseItem[]
}

export interface MangaCalendarResponse {
    days: { weekday: number; label: string; items: ApiMangaData[] }[]
    months?: MangaCalendarMonth[]
    upcoming: ApiMangaData[]
    total_releasing: number
}

export interface MangaRecommendationItem extends ApiMangaData {
    match_percent: number
    match_reasons: string[]
}

export async function fetchCatalogMangas(params: MangaFilterParams = {}): Promise<MangaPaginatedResponse> {
    const searchParams = new URLSearchParams()
    if (params.q) searchParams.set('q', params.q)
    if (params.genre) searchParams.set('genre', params.genre)
    if (params.tag) searchParams.set('tag', params.tag)
    if (params.formato) searchParams.set('formato', params.formato)
    if (params.include_adult) searchParams.set('include_adult', 'true')
    if (params.only_adult) searchParams.set('only_adult', 'true')
    if (params.status) searchParams.set('status', params.status)
    if (params.year !== undefined && params.year !== '') searchParams.set('year', String(params.year))
    if (params.min_score !== undefined && params.min_score !== '') searchParams.set('min_score', String(params.min_score))
    if (params.ordering) searchParams.set('ordering', params.ordering)
    if (params.page) searchParams.set('page', String(params.page))
    if (params.page_size) searchParams.set('page_size', String(params.page_size))

    const response = await fetch(`${API_BASE_URL}/mangas/?${searchParams.toString()}`, {
        method: 'GET',
        headers: getAuthHeaders(),
        credentials: 'include',
    })
    if (!response.ok) throw new Error(`Error ${response.status} al consultar el catálogo de mangas.`)
    return response.json()
}

export async function fetchMangaById(id: number, byMal = false): Promise<ApiMangaDetailData> {
    const suffix = byMal ? '?by_mal=1' : ''
    const response = await fetch(`${API_BASE_URL}/mangas/${id}/${suffix}`, {
        method: 'GET',
        headers: getAuthHeaders(),
        credentials: 'include',
    })
    if (!response.ok) throw new Error(`Error ${response.status} al obtener la ficha del manga #${id}.`)
    return response.json()
}

export async function fetchMangaTaxonomies(): Promise<MangaTaxonomiesResponse> {
    const response = await fetch(`${API_BASE_URL}/mangas/taxonomies/`, {
        method: 'GET',
        headers: getAuthHeaders(),
        credentials: 'include',
    })
    if (!response.ok) throw new Error(`Error ${response.status} al obtener taxonomías de manga.`)
    return response.json()
}

export async function fetchMangasByAnime(animeMalId: number): Promise<ApiMangaData[]> {
    const response = await fetch(`${API_BASE_URL}/mangas/by-anime/${animeMalId}/`, {
        method: 'GET',
        headers: getAuthHeaders(),
        credentials: 'include',
    })
    if (!response.ok) return []
    const data = await response.json()
    return Array.isArray(data.results) ? data.results : []
}

export async function fetchMangaCalendar(formato = '', includeAdult = false): Promise<MangaCalendarResponse> {
    const sp = new URLSearchParams()
    if (formato) sp.set('formato', formato)
    if (includeAdult) sp.set('include_adult', 'true')
    const response = await fetch(`${API_BASE_URL}/mangas/calendar/?${sp.toString()}`, {
        method: 'GET',
        headers: getAuthHeaders(),
        credentials: 'include',
    })
    if (!response.ok) throw new Error('Error al cargar el calendario de manga.')
    return response.json()
}

export async function fetchMangaRecommendations(payload: {
    formato?: string
    include_adult?: boolean
    genres?: string[]
    tropes?: string[]
    status?: string
    limit?: number
}): Promise<{ count: number; results: MangaRecommendationItem[] }> {
    const response = await fetch(`${API_BASE_URL}/mangas/recommend/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        credentials: 'include',
        body: JSON.stringify(payload),
    })
    if (!response.ok) throw new Error('Error al calcular recomendaciones de manga.')
    return response.json()
}

export async function fetchMyMangaList(mediaType?: 'manga' | 'novel'): Promise<MyMangaListResponse> {
    const suffix = mediaType ? `?media_type=${mediaType}` : ''
    const response = await fetch(`${API_BASE_URL}/users/my-manga-list/${suffix}`, {
        method: 'GET',
        headers: getAuthHeaders(),
        credentials: 'include',
    })
    if (!response.ok) throw new Error('Error al cargar tu lista de manga.')
    return response.json()
}

export async function upsertMyMangaEntry(payload: {
    manga_id?: number
    anilist_id?: number
    status?: EstadoListaManga
    score?: number | null
    chapters_read?: number
    volumes_read?: number
    is_favorite?: boolean
    folder_id?: string | null
    notes?: string
}): Promise<UserMangaEntryItem> {
    const response = await fetch(`${API_BASE_URL}/users/my-manga-list/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        credentials: 'include',
        body: JSON.stringify(payload),
    })
    if (!response.ok) throw new Error('Error al guardar en tu lista de manga.')
    return response.json()
}

export async function updateMyMangaEntry(
    entryId: string,
    payload: Partial<{
        status: EstadoListaManga
        score: number | null
        chapters_read: number
        volumes_read: number
        is_favorite: boolean
        folder_id: string | null
        notes: string
    }>
): Promise<UserMangaEntryItem> {
    const response = await fetch(`${API_BASE_URL}/users/my-manga-list/${entryId}/`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        credentials: 'include',
        body: JSON.stringify(payload),
    })
    if (!response.ok) throw new Error('Error al actualizar entrada de manga.')
    return response.json()
}

export async function deleteMyMangaEntry(entryId: string): Promise<void> {
    const response = await fetch(`${API_BASE_URL}/users/my-manga-list/${entryId}/`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
        credentials: 'include',
    })
    if (!response.ok) throw new Error('Error al eliminar de tu lista de manga.')
}

export async function createMangaFolder(name: string): Promise<UserMangaFolderItem> {
    const response = await fetch(`${API_BASE_URL}/users/my-manga-list/folders/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        credentials: 'include',
        body: JSON.stringify({ name }),
    })
    if (!response.ok) throw new Error('Error al crear carpeta de manga.')
    return response.json()
}

export async function renameMangaFolder(folderId: string, name: string): Promise<UserMangaFolderItem> {
    const response = await fetch(`${API_BASE_URL}/users/my-manga-list/folders/${folderId}/`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        credentials: 'include',
        body: JSON.stringify({ name }),
    })
    if (!response.ok) throw new Error('Error al renombrar carpeta de manga.')
    return response.json()
}

export async function deleteMangaFolder(folderId: string): Promise<void> {
    const response = await fetch(`${API_BASE_URL}/users/my-manga-list/folders/${folderId}/`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
        credentials: 'include',
    })
    if (!response.ok) throw new Error('Error al eliminar carpeta de manga.')
}

export async function fetchMangaRanking(
    scope: 'global' | 'friends' = 'global',
    mediaType: 'manga' | 'novel' = 'manga'
): Promise<MangaRankingResponse> {
    const response = await fetch(`${API_BASE_URL}/users/manga-ranking/?scope=${scope}&media_type=${mediaType}`, {
        method: 'GET',
        headers: getAuthHeaders(),
        credentials: 'include',
    })
    if (!response.ok) throw new Error('Error al cargar el ranking de manga.')
    return response.json()
}

export async function fetchMangaAgenda(mediaType: 'manga' | 'novel' = 'manga'): Promise<MangaAgendaResponse> {
    const response = await fetch(`${API_BASE_URL}/users/manga-agenda/?media_type=${mediaType}`, {
        method: 'GET',
        headers: getAuthHeaders(),
        credentials: 'include',
    })
    if (!response.ok) throw new Error('Error al cargar la agenda de manga.')
    return response.json()
}

export interface MangaSimilarItem {
    anilist_id: number
    mal_id?: number | null
    title: string
    image_url: string
    score?: number | null
    format: string
    subtype_display: string
    is_novel: boolean
    start_year?: number | null
    strength?: number | null
    match_percent?: number | null
    source: 'anilist' | 'local_similarity' | string
}

export async function fetchMangaSimilarRecommendations(mangaId: number): Promise<MangaSimilarItem[]> {
    const response = await fetch(`${API_BASE_URL}/mangas/${mangaId}/recommendations/`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
    })
    if (!response.ok) return []
    const data = await response.json()
    return data.results || []
}

export async function syncMangaFromAniList(username?: string): Promise<{
    provider: string
    username: string
    total_remote: number
    created: number
    updated: number
    message: string
}> {
    const response = await fetch(`${API_BASE_URL}/users/my-manga-list/sync-anilist/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        credentials: 'include',
        body: JSON.stringify(username ? { username } : {}),
    })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(data.error || 'Error sincronizando lecturas desde AniList.')
    return data
}
