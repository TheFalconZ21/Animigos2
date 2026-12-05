/**
 * Servicio de Catálogo y Fichas de Manga (Capa de Servicios HTTP)
 * Consume el BFF Django (/api/mangas/) con sincronización híbrida y caché persistente.
 */

import { getAuthHeaders } from './authApi'

const rawApi = (import.meta.env.VITE_API_URL || '/api').trim().replace(/\/+$/, '')
const API_BASE_URL = rawApi.endsWith('/api') ? rawApi : `${rawApi}/api`

export type MangaSubtype = 'MANGA' | 'MANHWA' | 'MANHUA' | 'NOVEL' | 'ONE_SHOT'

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
    anilist_id: number
    mal_id?: number | null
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
    popularity: number
    favourites: number
    trending: number
    format: string
    country_of_origin: string
    subtype: MangaSubtype | string
    subtype_display: string
    status: string
    status_display: string
    chapters?: number | null
    volumes?: number | null
    start_year?: number | null
    end_year?: number | null
    genres: string[]
    tags_data?: MangaTagItem[]
    authors_data?: MangaAuthorItem[]
}

export interface ApiMangaDetailData extends ApiMangaData {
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
    formats: { id: string; label: string }[]
    statuses: { id: string; label: string }[]
    cached_count: number
}

export async function fetchCatalogMangas(params: MangaFilterParams = {}): Promise<MangaPaginatedResponse> {
    const searchParams = new URLSearchParams()
    if (params.q) searchParams.set('q', params.q)
    if (params.genre) searchParams.set('genre', params.genre)
    if (params.tag) searchParams.set('tag', params.tag)
    if (params.formato) searchParams.set('formato', params.formato)
    if (params.status) searchParams.set('status', params.status)
    if (params.year !== undefined && params.year !== '') searchParams.set('year', String(params.year))
    if (params.min_score !== undefined && params.min_score !== '') searchParams.set('min_score', String(params.min_score))
    if (params.ordering) searchParams.set('ordering', params.ordering)
    if (params.page) searchParams.set('page', String(params.page))
    if (params.page_size) searchParams.set('page_size', String(params.page_size))

    const url = `${API_BASE_URL}/mangas/?${searchParams.toString()}`
    const response = await fetch(url, {
        method: 'GET',
        headers: getAuthHeaders(),
        credentials: 'include',
    })

    if (!response.ok) {
        throw new Error(`Error ${response.status} al consultar el catálogo de mangas.`)
    }
    return response.json()
}

export async function fetchMangaById(id: number, byMal = false): Promise<ApiMangaDetailData> {
    const suffix = byMal ? '?by_mal=1' : ''
    const response = await fetch(`${API_BASE_URL}/mangas/${id}/${suffix}`, {
        method: 'GET',
        headers: getAuthHeaders(),
        credentials: 'include',
    })

    if (!response.ok) {
        throw new Error(`Error ${response.status} al obtener la ficha del manga #${id}.`)
    }
    return response.json()
}

export async function fetchMangaTaxonomies(): Promise<MangaTaxonomiesResponse> {
    const response = await fetch(`${API_BASE_URL}/mangas/taxonomies/`, {
        method: 'GET',
        headers: getAuthHeaders(),
        credentials: 'include',
    })

    if (!response.ok) {
        throw new Error(`Error ${response.status} al obtener taxonomías de manga.`)
    }
    return response.json()
}

export interface StaffSearchItem {
    id: number
    name: string
    native_name?: string
    image_url: string
    role_display: string
    favourites?: number
}

export async function searchMangaStaff(query: string, limit = 5): Promise<StaffSearchItem[]> {
    const clean = query.trim()
    if (clean.length < 2) return []
    const searchParams = new URLSearchParams({ q: clean, limit: String(limit) })
    const response = await fetch(`${API_BASE_URL}/mangas/staff/?${searchParams.toString()}`, {
        method: 'GET',
        headers: getAuthHeaders(),
        credentials: 'include',
    })
    if (!response.ok) return []
    const data = await response.json()
    return Array.isArray(data?.results) ? data.results : []
}
