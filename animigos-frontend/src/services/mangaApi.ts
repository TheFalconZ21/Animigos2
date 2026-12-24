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
    title_romaji?: string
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
    author?: string
    genre?: string
    tag?: string
    tags?: string
    formato?: string
    country?: string
    include_adult?: boolean
    only_adult?: boolean
    include_novels?: boolean
    status?: string
    year?: number | string
    min_score?: number | string
    max_score?: number | string
    streaming?: string
    no_sequels?: boolean
    not_in_my_list?: boolean
    exclude_ids?: string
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

export interface MangaTaxonomyItem {
    name: string
    category: string
    count: number
}

export interface MangaAuthorTaxonomyItem {
    name: string
    count: number
}

export interface MangaTaxonomiesResponse {
    genres: string[]
    genres_structured?: MangaTaxonomyItem[]
    tags?: MangaTaxonomyItem[]
    authors?: MangaAuthorTaxonomyItem[]
    years: number[]
    formats: { id: string; label: string; adult?: boolean }[]
    statuses: { id: string; label: string }[]
    cached_count: number
}

const KR_CN_COUNTRY_CODES = new Set(['KR', 'CN', 'TW', 'HK'])
const KR_CN_SUBTYPES = new Set(['MANHWA', 'MANHUA', 'PORNHWA'])

/**
 * Para Manhwas (KR) y Manhuas (CN/TW/HK) devuelve el título en inglés a primera vista
 * cuando está disponible, evitando romanizaciones coreanas o pinyin chino poco reconocibles.
 */
export function getMangaDisplayTitle(manga: {
    title: string
    title_english?: string
    country_of_origin?: string
    subtype?: string
}): string {
    const country = (manga.country_of_origin || '').trim().toUpperCase()
    const subtype = (manga.subtype || '').trim().toUpperCase()
    if ((KR_CN_COUNTRY_CODES.has(country) || KR_CN_SUBTYPES.has(subtype)) && manga.title_english?.trim()) {
        return manga.title_english.trim()
    }
    return manga.title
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
    volumes_read?: number
    known_total_volumes?: number | null
    pending_volumes?: number
    estimated_hours_min?: number
    estimated_hours_max?: number
    estimated_minutes: number
    latest_chapter_at: string | null
    release_weekday: number | null
}

export interface MangaAgendaResponse {
    total_following: number
    total_pending_chapters: number
    total_pending_volumes?: number
    estimated_hours_min?: number
    estimated_hours_max?: number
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
    if (params.author) searchParams.set('author', params.author)
    if (params.genre) searchParams.set('genre', params.genre)
    if (params.tag) searchParams.set('tag', params.tag)
    if (params.tags) searchParams.set('tags', params.tags)
    if (params.formato) searchParams.set('formato', params.formato)
    if (params.country) searchParams.set('country', params.country)
    if (params.include_adult) searchParams.set('include_adult', 'true')
    if (params.only_adult) searchParams.set('only_adult', 'true')
    if (params.include_novels) searchParams.set('include_novels', 'true')
    if (params.status) searchParams.set('status', params.status)
    if (params.year !== undefined && params.year !== '') searchParams.set('year', String(params.year))
    if (params.min_score !== undefined && params.min_score !== '') searchParams.set('min_score', String(params.min_score))
    if (params.max_score !== undefined && params.max_score !== '') searchParams.set('max_score', String(params.max_score))
    if (params.streaming) searchParams.set('streaming', params.streaming)
    if (params.no_sequels) searchParams.set('no_sequels', 'true')
    if (params.not_in_my_list) searchParams.set('not_in_my_list', 'true')
    if (params.exclude_ids) searchParams.set('exclude_ids', params.exclude_ids)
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

export async function fetchMangaTaxonomies(formato = ''): Promise<MangaTaxonomiesResponse> {
    const qs = formato ? `?formato=${encodeURIComponent(formato)}` : ''
    const response = await fetch(`${API_BASE_URL}/mangas/taxonomies/${qs}`, {
        method: 'GET',
        headers: getAuthHeaders(),
        credentials: 'include',
    })
    if (!response.ok) throw new Error(`Error ${response.status} al obtener taxonomías de manga.`)
    return response.json()
}

export async function fetchMangaAuthors(params: {
    q?: string
    formato?: string
    limit?: number
    signal?: AbortSignal
} = {}): Promise<MangaAuthorTaxonomyItem[]> {
    const sp = new URLSearchParams()
    if (params.q && params.q.trim()) sp.set('q', params.q.trim())
    if (params.formato) sp.set('formato', params.formato)
    if (params.limit) sp.set('limit', String(params.limit))
    const qs = sp.toString() ? `?${sp.toString()}` : ''
    const response = await fetch(`${API_BASE_URL}/mangas/authors/${qs}`, {
        method: 'GET',
        headers: getAuthHeaders(),
        credentials: 'include',
        signal: params.signal,
    })
    if (!response.ok) return []
    const data = await response.json()
    return Array.isArray(data.results) ? data.results : []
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

export interface MangaReferenceWorkQuery {
    kind: 'movie' | 'tv' | 'anime' | 'manga' | 'novel'
    title: string
    genres?: string[]
    overview?: string
    mal_id?: number
    manga_id?: number
    poster?: string
    year?: string | number
    mediaType?: 'movie' | 'tv'
}

export async function fetchMangaRecommendations(payload: {
    formato?: string
    include_adult?: boolean
    genres?: string[]
    tropes?: string[]
    status?: string
    popularity_level?: number
    exclude_sequels_and_spinoffs?: boolean
    reference_work?: MangaReferenceWorkQuery | null
    tmdb_movies?: Array<{ title?: string; original_title?: string; genres?: string[]; overview?: string }>
    liked_anime_ids?: number[]
    favorite_genres?: string[]
    disliked_genres?: string[]
    test_tropes?: string[]
    exclude_ids?: number[]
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

export interface YomiImportItem {
    title: string
    anilist_id?: number | null
    mal_id?: number | null
    chapters_read?: number
    total_chapters?: number
    score?: number | null
    status?: EstadoListaManga
    folder_name?: string
    category?: string
}

export interface YomiImportResult {
    total_items: number
    created: number
    updated: number
    folders_created: number
    not_found_count: number
    not_found_sample: string[]
    remote_lookups_used: number
    message: string
}

export async function importYomiBackupFile(file: File, allowRemoteLookup = true): Promise<YomiImportResult> {
    const formData = new FormData()
    formData.append('file', file)
    formData.append('allow_remote_lookup', allowRemoteLookup ? 'true' : 'false')
    const headers = getAuthHeaders()
    // Dejar que el navegador establezca el Content-Type multipart con boundary
    const safeHeaders: Record<string, string> = {}
    Object.entries(headers).forEach(([k, v]) => {
        if (k.toLowerCase() !== 'content-type' && typeof v === 'string') {
            safeHeaders[k] = v
        }
    })
    const response = await fetch(`${API_BASE_URL}/users/my-manga-list/import-yomi/`, {
        method: 'POST',
        headers: safeHeaders,
        credentials: 'include',
        body: formData,
    })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(data.error || 'Error al importar el archivo de respaldo.')
    return data as YomiImportResult
}

export async function importYomiItemsBatch(
    items: YomiImportItem[],
    allowRemoteLookup = true
): Promise<YomiImportResult> {
    const response = await fetch(`${API_BASE_URL}/users/my-manga-list/import-yomi/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        credentials: 'include',
        body: JSON.stringify({ items, allow_remote_lookup: allowRemoteLookup }),
    })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(data.error || 'Error al importar la biblioteca de Suwayomi.')
    return data as YomiImportResult
}
