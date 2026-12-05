/**
 * Capa de Servicios para Mi Lista de Manga y Novelas Ligeras
 * Consume /api/users/my-manga-list/ con tipado estricto y manejo resiliente de sesión.
 */

import { getAuthHeaders } from './authApi'
import type { ApiMangaData } from './mangaApi'
import type { ApiTagCount, ApiUserFolder } from './userListApi'

const rawApi = (import.meta.env.VITE_API_URL || '/api').trim().replace(/\/+$/, '')
const API_BASE_URL = rawApi.endsWith('/api') ? rawApi : `${rawApi}/api`

export type EstadoMangaLista = 'leyendo' | 'leido' | 'pendiente' | 'pausado' | 'dropeado'

export const ESTADOS_MANGA: { id: EstadoMangaLista; label: string; shortLabel: string; color: string }[] = [
    { id: 'leyendo', label: 'Leyendo', shortLabel: 'Leyendo', color: '#22c55e' },
    { id: 'leido', label: 'Leído', shortLabel: 'Leído', color: '#38bdf8' },
    { id: 'pendiente', label: 'Pendiente', shortLabel: 'Pendiente', color: '#a1a1aa' },
    { id: 'pausado', label: 'Pausado', shortLabel: 'Pausado', color: '#f59e0b' },
    { id: 'dropeado', label: 'Dropeado', shortLabel: 'Dropeado', color: '#ef4444' },
]

export const ESTADO_MANGA_LABEL: Record<EstadoMangaLista, string> = {
    leyendo: 'Leyendo',
    leido: 'Leído',
    pendiente: 'Pendiente',
    pausado: 'Pausado',
    dropeado: 'Dropeado',
}

export const ESTADO_MANGA_COLOR: Record<EstadoMangaLista, string> = {
    leyendo: '#22c55e',
    leido: '#38bdf8',
    pendiente: '#a1a1aa',
    pausado: '#f59e0b',
    dropeado: '#ef4444',
}

export interface ApiUserMangaEntry {
    id: string
    anilist_id: number
    mal_id?: number | null
    status: EstadoMangaLista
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

export interface ApiMangaListStats {
    total: number
    leido: number
    leyendo: number
    pendiente: number
    pausado: number
    dropeado: number
    chapters_read: number
    volumes_read: number
    average_score: number | null
    percent_completed: number
}

export interface MyMangaListApiResponse {
    entries: ApiUserMangaEntry[]
    folders: ApiUserFolder[]
    tags: ApiTagCount[]
    stats: ApiMangaListStats
}

export interface AddMangaPayload {
    anilist_id: number
    mal_id?: number | null
    status?: EstadoMangaLista
    score?: number | null
    chapters_read?: number
    volumes_read?: number
    is_favorite?: boolean
    folder_id?: string | null
    tags?: string[]
    notes?: string
    title?: string
    image_url?: string
    chapters?: number | null
    volumes?: number | null
    format?: string
    country_of_origin?: string
    manga?: Partial<ApiMangaData>
}

export interface UpdateMangaPayload {
    status?: EstadoMangaLista
    score?: number | null
    chapters_read?: number
    volumes_read?: number
    is_favorite?: boolean
    folder_id?: string | null
    tags?: string[]
    notes?: string
}

async function handleResponse<T>(res: Response, fallbackMsg: string): Promise<T> {
    if (!res.ok) {
        let detail = ''
        try {
            const data = await res.json()
            detail = data?.error || data?.detail || data?.message || ''
        } catch {
            // ignore non-JSON error body
        }
        throw new Error(detail || `${fallbackMsg} (HTTP ${res.status})`)
    }
    if (res.status === 204) {
        return undefined as unknown as T
    }
    return res.json()
}

export async function fetchMyMangaList(): Promise<MyMangaListApiResponse> {
    const res = await fetch(`${API_BASE_URL}/users/my-manga-list/`, {
        headers: getAuthHeaders(),
        credentials: 'include',
    })
    return handleResponse<MyMangaListApiResponse>(res, 'Error al obtener tu lista de manga')
}

export async function addMangaToMyList(payload: AddMangaPayload): Promise<ApiUserMangaEntry> {
    let res = await fetch(`${API_BASE_URL}/users/my-manga-list/`, {
        method: 'POST',
        headers: getAuthHeaders(),
        credentials: 'include',
        body: JSON.stringify(payload),
    })

    if (res.status === 401 || res.status === 403) {
        const retryHeaders = getAuthHeaders()
        if (retryHeaders['Authorization'] || retryHeaders['X-Session-Id']) {
            await new Promise((resolve) => setTimeout(resolve, 220))
            res = await fetch(`${API_BASE_URL}/users/my-manga-list/`, {
                method: 'POST',
                headers: retryHeaders,
                credentials: 'include',
                body: JSON.stringify(payload),
            })
        }
    }

    return handleResponse<ApiUserMangaEntry>(res, 'Error al guardar obra en Mi Lista de Manga')
}

export async function updateMyMangaEntry(
    entryId: string,
    updates: UpdateMangaPayload
): Promise<ApiUserMangaEntry> {
    const res = await fetch(`${API_BASE_URL}/users/my-manga-list/${entryId}/`, {
        method: 'PATCH',
        headers: getAuthHeaders(),
        credentials: 'include',
        body: JSON.stringify(updates),
    })
    return handleResponse<ApiUserMangaEntry>(res, 'Error al actualizar entrada de manga')
}

export async function deleteMyMangaEntry(entryId: string): Promise<void> {
    const res = await fetch(`${API_BASE_URL}/users/my-manga-list/${entryId}/`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
        credentials: 'include',
    })
    return handleResponse<void>(res, 'Error al quitar manga de Mi Lista')
}

export async function createMyMangaFolder(name: string): Promise<ApiUserFolder> {
    const res = await fetch(`${API_BASE_URL}/users/my-manga-list/folders/`, {
        method: 'POST',
        headers: getAuthHeaders(),
        credentials: 'include',
        body: JSON.stringify({ name }),
    })
    return handleResponse<ApiUserFolder>(res, 'Error al crear carpeta de manga')
}

export async function renameMyMangaFolder(folderId: string, name: string): Promise<ApiUserFolder> {
    const res = await fetch(`${API_BASE_URL}/users/my-manga-list/folders/${folderId}/`, {
        method: 'PATCH',
        headers: getAuthHeaders(),
        credentials: 'include',
        body: JSON.stringify({ name }),
    })
    return handleResponse<ApiUserFolder>(res, 'Error al renombrar carpeta de manga')
}

export async function deleteMyMangaFolder(folderId: string): Promise<void> {
    const res = await fetch(`${API_BASE_URL}/users/my-manga-list/folders/${folderId}/`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
        credentials: 'include',
    })
    return handleResponse<void>(res, 'Error al eliminar carpeta de manga')
}
