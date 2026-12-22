/**
 * Capa de Datos del Tablón Social.
 * Maneja publicaciones, recomendaciones, pedidos de sugerencia (Anime y Manga/Novelas),
 * encuestas, colecciones curadas, metas entre amigos y actividad "viendo/leyendo ahora"
 * persistidas en el backend (/api/users/feed/).
 */

import { getAuthHeaders } from './authApi'
import { fetchUserNotifications } from './friendsApi'
import { haceCuanto } from '../shared/tiempo'

const rawApi = (import.meta.env.VITE_API_URL || '/api').trim().replace(/\/+$/, '')
const API_BASE_URL = rawApi.endsWith('/api') ? rawApi : `${rawApi}/api`

export type MediaKind = 'anime' | 'manga' | 'novel'
export type FeedScope = 'friends' | 'all'

export type TipoActividad =
    | 'recomendacion_directa'
    | 'recomendacion_general'
    | 'invitacion_sala'
    | 'busco_anime'
    | 'busco_manga'
    | 'encuesta'
    | 'hito'
    | 'estreno_anime'
    | 'coleccion'
    | 'meta_amigos'

export type FiltroTablon = 'todo' | 'mios' | 'recomendaciones' | 'invitaciones' | 'publicaciones'

export interface AutorActividad {
    id: string
    nombre: string
    usuario: string
    avatarUrl: string
}

export interface AnimeResumen {
    malId: number
    titulo: string
    imagenUrl: string
    nota: number | null
    generos: string[]
    mediaKind?: MediaKind
    anilistId?: number
}

export interface MangaResumen {
    anilistId: number
    internalId?: number
    titulo: string
    imagenUrl: string
    nota: number | null
    generos: string[]
    mediaKind: 'manga' | 'novel'
}

export interface OpcionEncuesta {
    id: string
    texto: string
    votos: number
    anime?: AnimeResumen
    manga?: MangaResumen
}

export interface RespuestaActividad {
    id: string
    autor: AutorActividad
    nota: string
    anime?: AnimeResumen
    manga?: MangaResumen
    creadoHace: string
}

export interface ColeccionItem {
    malId?: number
    anilistId?: number
    mediaId?: number
    titulo: string
    imagenUrl?: string
    mediaKind?: MediaKind
}

export interface ColeccionCurada {
    titulo: string
    descripcion?: string
    mediaKind: MediaKind
    items: ColeccionItem[]
    importaciones?: number
    importadoPorMi?: boolean
}

export interface ParticipanteMeta {
    usuario: AutorActividad
    progreso: number
    meta: number
    completado: boolean
    actualizadoAt?: string
}

export interface MetaAmigos {
    titulo: string
    descripcion?: string
    mediaKind: MediaKind
    mediaId?: number | null
    imagenUrl?: string
    obraTitulo?: string
    meta: number
    unidad: string
    participantes: ParticipanteMeta[]
    miProgreso?: number
    unidoPorMi?: boolean
}

export interface AmigoActivoAhora {
    id: string
    mediaKind: MediaKind
    mediaId: number
    internalId?: number
    title: string
    imageUrl: string
    progress: number
    total: number | null
    unitLabel: 'ep' | 'cap'
    score: number | null
    updatedAt: string | null
    creadoHace: string
    user: AutorActividad
}

export interface Actividad {
    id: string
    tipo: TipoActividad
    autor: AutorActividad
    creadoHace: string
    agradecimientos: number
    agradecidoPorMi: boolean
    respuestas?: RespuestaActividad[]
    recomendacion?: { anime: AnimeResumen; manga?: MangaResumen; nota: string; paraMi: boolean }
    invitacion?: { codigoSala: string; nombreSala: string; integrantes: number; candidatoTop?: string }
    busqueda?: {
        pedido: string
        referencia?: string
        referenciasAnimes?: AnimeResumen[]
        generos?: string[]
        tags?: string[]
        mediaKind?: MediaKind
    }
    encuesta?: { pregunta: string; opciones: OpcionEncuesta[]; miVoto?: string }
    hito?: { titulo: string; descripcion: string; icono: 'trofeo' | 'amistad' | 'estrella' }
    coleccion?: ColeccionCurada
    meta?: MetaAmigos
}

export interface NuevaRecomendacion {
    anime: AnimeResumen
    manga?: MangaResumen
    nota: string
    destinatarioId: string | null // null = recomendación general; o username de un amigo
    respuestaAId?: string | null // si responde a un post "busco_anime" / "busco_manga"
}

const STORAGE_KEY = 'animigos_tablon_feed_v1'

function getLocalFeed(): Actividad[] {
    try {
        const raw = localStorage.getItem(STORAGE_KEY)
        if (raw) {
            const parsed = JSON.parse(raw)
            if (Array.isArray(parsed)) return parsed
        }
    } catch {
        // Fallback silencioso
    }
    return []
}

function saveLocalFeed(acts: Actividad[]) {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(acts))
    } catch {
        // Fallback silencioso
    }
}

const TIPOS_POR_FILTRO: Record<FiltroTablon, TipoActividad[] | null> = {
    todo: null,
    mios: null,
    recomendaciones: ['recomendacion_directa', 'recomendacion_general', 'coleccion'],
    invitaciones: ['invitacion_sala'],
    publicaciones: ['busco_anime', 'busco_manga', 'encuesta', 'estreno_anime'],
}

export function filtrarActividades(
    actividades: Actividad[],
    filtro: FiltroTablon,
    currentUsername?: string
): Actividad[] {
    if (filtro === 'mios') {
        const cleanUser = (currentUsername || '').trim().toLowerCase()
        if (!cleanUser) return []
        return actividades.filter(
            (a) => (a.autor.usuario || '').trim().toLowerCase() === cleanUser
        )
    }
    const tipos = TIPOS_POR_FILTRO[filtro]
    return tipos ? actividades.filter((a) => tipos.includes(a.tipo)) : actividades
}

const nuevoId = () => `act-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`

async function postActivityToServer(
    act: Actividad,
    extra?: { destinatarioId?: string | null; respuestaAId?: string | null; metaExtra?: Record<string, unknown> }
): Promise<Actividad | null> {
    try {
        const payload: Record<string, unknown> = {
            ...act,
            destinatarioId: extra?.destinatarioId || null,
            respuestaAId: extra?.respuestaAId || null,
        }
        if (extra?.metaExtra && act.meta) {
            payload.meta = { ...act.meta, ...extra.metaExtra }
        }
        const res = await fetch(`${API_BASE_URL}/users/feed/`, {
            method: 'POST',
            headers: getAuthHeaders(),
            credentials: 'include',
            body: JSON.stringify(payload),
        })
        if (res.ok) {
            return (await res.json()) as Actividad
        }
    } catch {
        // Fallback local si no hay red
    }
    return null
}

// ---------- API ----------

export async function fetchFeed(scope: FeedScope = 'friends'): Promise<Actividad[]> {
    const local = getLocalFeed()
    let serverFeed: Actividad[] = []
    let serverResponded = false

    try {
        const res = await fetch(`${API_BASE_URL}/users/feed/?scope=${encodeURIComponent(scope)}`, {
            method: 'GET',
            headers: getAuthHeaders(),
            credentials: 'include',
        })
        if (res.ok) {
            serverResponded = true
            const data = await res.json()
            if (Array.isArray(data.results)) {
                serverFeed = data.results
            }
        }
    } catch {
        // Si falla la red, usar local
    }

    const hasSession =
        typeof localStorage !== 'undefined' &&
        Boolean(localStorage.getItem('animigos_session_id') || localStorage.getItem('session_id'))

    // Mezclar notificaciones de estrenos
    let notifActs: Actividad[] = []
    if (hasSession) {
        try {
            const { notifications } = await fetchUserNotifications()
            const releaseNotifs = notifications.filter((n) => n.type === 'anime_release' && n.anime_id)
            notifActs = releaseNotifs.map((n) => {
                const timestampSegundos = n.created_at
                    ? Math.floor(new Date(n.created_at).getTime() / 1000)
                    : null
                return {
                    id: `release-${n.id}`,
                    tipo: 'estreno_anime',
                    autor: {
                        id: 'calendario_oficial',
                        nombre: 'Calendario Oficial',
                        usuario: 'estrenos',
                        avatarUrl: '',
                    },
                    creadoHace: timestampSegundos ? haceCuanto(timestampSegundos) : '¡Ya en emisión!',
                    agradecimientos: 0,
                    agradecidoPorMi: false,
                    recomendacion: {
                        anime: {
                            malId: n.anime_id!,
                            titulo: n.anime_title || 'Anime',
                            imagenUrl: n.anime_poster || '',
                            nota: null,
                            generos: [],
                            mediaKind: 'anime',
                        },
                        nota: n.message,
                        paraMi: true,
                    },
                }
            })
        } catch {
            // Ignorar error de notificaciones
        }
    }

    // En modo 'friends', si el servidor respondió correctamente, NO mezclamos posts
    // antiguos de otros usuarios que pudieran quedar cacheados en localStorage.
    if (serverResponded && scope === 'friends') {
        const combinedMap = new Map<string, Actividad>()
        for (const item of [...notifActs, ...serverFeed]) {
            if (!combinedMap.has(item.id)) {
                combinedMap.set(item.id, item)
            }
        }
        return Array.from(combinedMap.values())
    }

    const combinedMap = new Map<string, Actividad>()
    for (const item of [...notifActs, ...serverFeed, ...(serverResponded ? [] : local)]) {
        if (!combinedMap.has(item.id)) {
            combinedMap.set(item.id, item)
        }
    }

    const merged = Array.from(combinedMap.values())
    if (scope === 'all' || !serverResponded) {
        saveLocalFeed(merged)
    }
    return merged
}

export async function fetchFriendsWatching(): Promise<{ friends_count: number; items: AmigoActivoAhora[] }> {
    const res = await fetch(`${API_BASE_URL}/users/feed/friends-watching/`, {
        method: 'GET',
        headers: getAuthHeaders(),
        credentials: 'include',
    })
    if (!res.ok) {
        return { friends_count: 0, items: [] }
    }
    const data = await res.json().catch(() => ({}))
    return {
        friends_count: Number(data.friends_count || 0),
        items: Array.isArray(data.items) ? data.items : [],
    }
}

export async function publicarRecomendacion(
    autor: AutorActividad,
    datos: NuevaRecomendacion
): Promise<Actividad> {
    const act: Actividad = {
        id: nuevoId(),
        tipo: datos.destinatarioId ? 'recomendacion_directa' : 'recomendacion_general',
        autor,
        creadoHace: 'Ahora mismo',
        agradecimientos: 0,
        agradecidoPorMi: false,
        recomendacion: {
            anime: datos.anime,
            manga: datos.manga,
            nota: datos.nota,
            paraMi: false,
        },
    }

    const saved = await postActivityToServer(act, {
        destinatarioId: datos.destinatarioId,
        respuestaAId: datos.respuestaAId,
    })
    const finalAct = saved || act

    const feedActual = getLocalFeed()
    const feedConRespuesta = datos.respuestaAId
        ? feedActual.map((item) => {
              if (item.id !== datos.respuestaAId) return item
              const nuevaResp: RespuestaActividad = {
                  id: `resp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                  autor,
                  nota: datos.nota,
                  anime: datos.anime,
                  manga: datos.manga,
                  creadoHace: 'Ahora mismo',
              }
              return {
                  ...item,
                  respuestas: [nuevaResp, ...(item.respuestas ?? [])],
              }
          })
        : feedActual

    saveLocalFeed([finalAct, ...feedConRespuesta.filter((x) => x.id !== finalAct.id)])
    return finalAct
}

export async function publicarBusqueda(
    autor: AutorActividad,
    pedido: string,
    referencia?: string,
    generos?: string[],
    tags?: string[],
    referenciasAnimes?: AnimeResumen[],
    mediaKind: MediaKind = 'anime'
): Promise<Actividad> {
    const cleanGeneros = (generos ?? []).map((g) => g.trim()).filter(Boolean)
    const cleanTags = (tags ?? []).map((t) => t.trim()).filter(Boolean)
    const cleanRefs = (referenciasAnimes ?? []).filter((a) => a && a.malId)
    const fallbackRefText =
        referencia ||
        (cleanRefs.length > 0 ? cleanRefs.map((a) => a.titulo).join(', ') : undefined)
    const act: Actividad = {
        id: nuevoId(),
        tipo: mediaKind === 'anime' ? 'busco_anime' : 'busco_manga',
        autor,
        creadoHace: 'Ahora mismo',
        agradecimientos: 0,
        agradecidoPorMi: false,
        busqueda: {
            pedido,
            referencia: fallbackRefText,
            referenciasAnimes: cleanRefs.length > 0 ? cleanRefs : undefined,
            generos: cleanGeneros.length > 0 ? cleanGeneros : undefined,
            tags: cleanTags.length > 0 ? cleanTags : undefined,
            mediaKind,
        },
    }

    const saved = await postActivityToServer(act)
    const finalAct = saved || act
    saveLocalFeed([finalAct, ...getLocalFeed().filter((x) => x.id !== finalAct.id)])
    return finalAct
}

export async function publicarEncuesta(
    autor: AutorActividad,
    pregunta: string,
    opciones: AnimeResumen[]
): Promise<Actividad> {
    const act: Actividad = {
        id: nuevoId(),
        tipo: 'encuesta',
        autor,
        creadoHace: 'Ahora mismo',
        agradecimientos: 0,
        agradecidoPorMi: false,
        encuesta: {
            pregunta,
            opciones: opciones.map((anime, i) => ({
                id: `o${i + 1}`,
                texto: anime.titulo,
                votos: 0,
                anime,
            })),
        },
    }

    const saved = await postActivityToServer(act)
    const finalAct = saved || act
    saveLocalFeed([finalAct, ...getLocalFeed().filter((x) => x.id !== finalAct.id)])
    return finalAct
}

export async function publicarColeccion(
    autor: AutorActividad,
    coleccion: {
        titulo: string
        descripcion?: string
        mediaKind: MediaKind
        items: ColeccionItem[]
        destinatarioId?: string | null
    }
): Promise<Actividad> {
    const { destinatarioId, ...coleccionData } = coleccion
    const act: Actividad = {
        id: nuevoId(),
        tipo: 'coleccion',
        autor,
        creadoHace: 'Ahora mismo',
        agradecimientos: 0,
        agradecidoPorMi: false,
        coleccion: {
            ...coleccionData,
            importaciones: 0,
            importadoPorMi: false,
        },
    }

    const saved = await postActivityToServer(act, { destinatarioId: destinatarioId || null })
    const finalAct = saved || act
    saveLocalFeed([finalAct, ...getLocalFeed().filter((x) => x.id !== finalAct.id)])
    return finalAct
}

export async function importarColeccion(actividadId: string): Promise<{
    post: Actividad
    importedCount: number
    alreadyCount: number
    folderName: string
}> {
    const res = await fetch(
        `${API_BASE_URL}/users/feed/${encodeURIComponent(actividadId)}/import-collection/`,
        {
            method: 'POST',
            headers: getAuthHeaders(),
            credentials: 'include',
        }
    )
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data.error || 'No se pudo importar la colección.')
    return data
}

export async function publicarMetaAmigos(
    autor: AutorActividad,
    datos: {
        titulo: string
        descripcion?: string
        mediaKind: MediaKind
        mediaId?: number | null
        imagenUrl?: string
        obraTitulo?: string
        meta: number
        unidad: string
        progresoInicial?: number
    }
): Promise<Actividad> {
    const metaVal = Math.max(1, Math.round(datos.meta || 1))
    const inicial = Math.max(0, Math.min(metaVal, Math.round(datos.progresoInicial || 0)))
    const act: Actividad = {
        id: nuevoId(),
        tipo: 'meta_amigos',
        autor,
        creadoHace: 'Ahora mismo',
        agradecimientos: 0,
        agradecidoPorMi: false,
        meta: {
            titulo: datos.titulo,
            descripcion: datos.descripcion,
            mediaKind: datos.mediaKind,
            mediaId: datos.mediaId ?? null,
            imagenUrl: datos.imagenUrl,
            obraTitulo: datos.obraTitulo,
            meta: metaVal,
            unidad: datos.unidad || (datos.mediaKind === 'anime' ? 'ep' : 'cap'),
            participantes: [
                {
                    usuario: autor,
                    progreso: inicial,
                    meta: metaVal,
                    completado: inicial >= metaVal,
                },
            ],
            miProgreso: inicial,
            unidoPorMi: true,
        },
    }

    const saved = await postActivityToServer(act, { metaExtra: { progresoInicial: inicial } })
    const finalAct = saved || act
    saveLocalFeed([finalAct, ...getLocalFeed().filter((x) => x.id !== finalAct.id)])
    return finalAct
}

export async function actualizarMetaAmigos(
    actividadId: string,
    payload: { delta?: number; progreso?: number }
): Promise<Actividad> {
    const res = await fetch(
        `${API_BASE_URL}/users/feed/${encodeURIComponent(actividadId)}/goal-progress/`,
        {
            method: 'POST',
            headers: getAuthHeaders(),
            credentials: 'include',
            body: JSON.stringify(payload),
        }
    )
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data.error || 'No se pudo actualizar tu progreso.')
    return data as Actividad
}

export async function publicarHito(
    autor: AutorActividad,
    datos: { titulo: string; descripcion: string; icono?: 'trofeo' | 'amistad' | 'estrella' }
): Promise<Actividad> {
    const act: Actividad = {
        id: nuevoId(),
        tipo: 'hito',
        autor,
        creadoHace: 'Ahora mismo',
        agradecimientos: 0,
        agradecidoPorMi: false,
        hito: {
            titulo: datos.titulo,
            descripcion: datos.descripcion,
            icono: datos.icono || 'trofeo',
        },
    }

    const saved = await postActivityToServer(act)
    const finalAct = saved || act
    saveLocalFeed([finalAct, ...getLocalFeed().filter((x) => x.id !== finalAct.id)])
    return finalAct
}

export async function votarEncuesta(actividadId: string, opcionId: string): Promise<void> {
    try {
        const res = await fetch(
            `${API_BASE_URL}/users/feed/${encodeURIComponent(actividadId)}/vote/`,
            {
                method: 'POST',
                headers: getAuthHeaders(),
                credentials: 'include',
                body: JSON.stringify({ opcionId }),
            }
        )
        if (res.ok) {
            const updatedPost = (await res.json()) as Actividad
            const feedActual = getLocalFeed()
            saveLocalFeed(feedActual.map((a) => (a.id === actividadId ? updatedPost : a)))
            return
        }
    } catch {
        // Fallback local
    }

    const feedActual = getLocalFeed()
    const actualizado = feedActual.map((a) => {
        if (a.id !== actividadId || !a.encuesta || a.encuesta.miVoto) return a
        return {
            ...a,
            encuesta: {
                ...a.encuesta,
                miVoto: opcionId,
                opciones: a.encuesta.opciones.map((o) =>
                    o.id === opcionId ? { ...o, votos: o.votos + 1 } : o
                ),
            },
        }
    })
    saveLocalFeed(actualizado)
}

export async function alternarAgradecimiento(actividadId: string): Promise<void> {
    try {
        const res = await fetch(
            `${API_BASE_URL}/users/feed/${encodeURIComponent(actividadId)}/thank/`,
            {
                method: 'POST',
                headers: getAuthHeaders(),
                credentials: 'include',
            }
        )
        if (res.ok) {
            const updatedPost = (await res.json()) as Actividad
            const feedActual = getLocalFeed()
            saveLocalFeed(feedActual.map((a) => (a.id === actividadId ? updatedPost : a)))
            return
        }
    } catch {
        // Fallback local
    }

    const feedActual = getLocalFeed()
    const actualizado = feedActual.map((a) =>
        a.id === actividadId
            ? {
                  ...a,
                  agradecidoPorMi: !a.agradecidoPorMi,
                  agradecimientos: a.agradecimientos + (a.agradecidoPorMi ? -1 : 1),
              }
            : a
    )
    saveLocalFeed(actualizado)
}

export interface AnimigoFriendActivity {
    user_id: number
    username: string
    display_name: string
    avatar_url: string
    status: string
    episodes_watched: number
    score: number | null
    updated_relative: string
}

export interface AnimigosWeeklyAnime {
    mal_id: number
    title: string
    image_url: string
    synopsis?: string
    type: string
    episodes: number | null
    score: number | null
    season_year: number | null
    latest_relative: string
    friends_count: number
    friends: AnimigoFriendActivity[]
}

export async function fetchAnimigosWeekly(): Promise<{
    friends_count: number
    window_days: number
    items: AnimigosWeeklyAnime[]
}> {
    const res = await fetch(`${API_BASE_URL}/users/feed/animigos-weekly/`, {
        method: 'GET',
        headers: getAuthHeaders(),
        credentials: 'include',
    })
    if (!res.ok) {
        return { friends_count: 0, window_days: 7, items: [] }
    }
    const data = await res.json()
    return {
        friends_count: Number(data.friends_count || 0),
        window_days: Number(data.window_days || 7),
        items: Array.isArray(data.items) ? data.items : [],
    }
}
