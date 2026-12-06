/**
 * Cliente GraphQL híbrido para Suwayomi-Server (Biblioteca Personal).
 * - Transporte primario: Puente sin CORS vía `animigos-extension` (`window.postMessage` -> MV3 Service Worker).
 * - Transporte secundario (fallback): `fetch` directo (útil en localhost con CORS habilitado o reverse proxy propio).
 * - Convierte las páginas descargadas en `Blob URLs` revocables para liberar memoria al cambiar de capítulo o cerrar.
 */

import type { SuwayomiConfig } from '../../../hooks/useSuwayomiConfig'

const BRIDGE_CHANNEL = 'ANIMIGOS_SUWAYOMI_BRIDGE'

export interface SuwayomiBridgeStatus {
    available: boolean
    version?: string
}

export interface SuwayomiConnectionInfo {
    serverName: string
    version: string
    buildType: string
    revision?: string
    sourcesCount: number
    libraryCount: number
    viaBridge: boolean
}

export interface SuwayomiSourceSummary {
    id: string
    name: string
    displayName: string
    lang: string
}

export interface SuwayomiMangaItem {
    id: number
    title: string
    thumbnailUrl?: string
    author?: string
    artist?: string
    inLibrary: boolean
    sourceId: string
    sourceName?: string
}

export interface SuwayomiChapterItem {
    id: number
    name: string
    chapterNumber: number
    chapterLabel: string
    scanlator?: string
    pageCount: number
    isRead: boolean
    sourceOrder: number
}

const directJwtCache = new Map<string, { token: string; expiresAt: number }>()

function sanitizeServerUrl(rawUrl: string): string {
    const clean = (rawUrl || '').trim()
    if (!clean) {
        throw new Error('Configura la URL de tu Suwayomi-Server (ej. http://127.0.0.1:4567).')
    }
    let parsed: URL
    try {
        parsed = new URL(clean)
    } catch {
        throw new Error('La URL de Suwayomi-Server no tiene un formato válido.')
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('Solo se admiten esquemas http:// o https:// para Suwayomi-Server.')
    }
    return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '')
}

function sendBridgeRequest<T = any>(
    action: 'SUWAYOMI_PING' | 'SUWAYOMI_GRAPHQL' | 'SUWAYOMI_FETCH_IMAGE',
    payload: Record<string, unknown>,
    timeoutMs = 15000
): Promise<T> {
    if (typeof window === 'undefined') {
        return Promise.reject(new Error('Entorno sin ventana de navegador.'))
    }

    return new Promise<T>((resolve, reject) => {
        const requestId = `sw_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`
        let settled = false

        const timer = window.setTimeout(() => {
            if (settled) return
            settled = true
            window.removeEventListener('message', onMessage)
            reject(new Error('BRIDGE_TIMEOUT'))
        }, timeoutMs)

        const onMessage = (event: MessageEvent) => {
            if (event.source !== window) return
            const data = event.data
            if (
                !data ||
                data.channel !== BRIDGE_CHANNEL ||
                data.direction !== 'FROM_EXTENSION' ||
                data.requestId !== requestId
            ) {
                return
            }
            settled = true
            window.clearTimeout(timer)
            window.removeEventListener('message', onMessage)
            resolve(data.response as T)
        }

        window.addEventListener('message', onMessage)
        window.postMessage(
            {
                channel: BRIDGE_CHANNEL,
                direction: 'TO_EXTENSION',
                requestId,
                action,
                payload,
            },
            window.location.origin
        )
    })
}

export async function detectSuwayomiExtensionBridge(timeoutMs = 650): Promise<SuwayomiBridgeStatus> {
    if (typeof window === 'undefined') return { available: false }
    try {
        const resp = await sendBridgeRequest<{
            ok?: boolean
            bridge?: boolean
            extensionVersion?: string
        }>('SUWAYOMI_PING', {}, timeoutMs)
        if (resp && (resp.ok || resp.bridge)) {
            return {
                available: true,
                version: resp.extensionVersion || document.documentElement?.dataset?.animigosSuwayomiBridge,
            }
        }
    } catch {
        // Si no responde por postMessage en el timeout, revisar marcador DOM por si el worker sigue despertando
        const domVer = document.documentElement?.dataset?.animigosSuwayomiBridge
        if (domVer) {
            return { available: true, version: domVer }
        }
    }
    return { available: false }
}

function encodeBasicAuthBrowser(username: string, password: string): string {
    const bytes = new TextEncoder().encode(`${username}:${password}`)
    let bin = ''
    for (let i = 0; i < bytes.length; i++) {
        bin += String.fromCharCode(bytes[i])
    }
    return `Basic ${btoa(bin)}`
}

async function fetchWithTimeout(
    url: string,
    init: RequestInit,
    timeoutMs = 10000
): Promise<Response> {
    const controller = new AbortController()
    const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs)
    try {
        return await fetch(url, { ...init, signal: controller.signal })
    } finally {
        globalThis.clearTimeout(timer)
    }
}

async function buildDirectAuthHeaders(serverBase: string, config: SuwayomiConfig): Promise<Record<string, string>> {
    if (config.authMode === 'none' || (!config.username && !config.password)) {
        return {}
    }
    if (config.authMode === 'basic') {
        return { Authorization: encodeBasicAuthBrowser(config.username, config.password) }
    }
    if (config.authMode === 'simple_login') {
        const key = `${serverBase}::${config.username}`
        const cached = directJwtCache.get(key)
        if (cached && cached.expiresAt > Date.now()) {
            return { Authorization: `Bearer ${cached.token}` }
        }
        try {
            const resp = await fetchWithTimeout(
                `${serverBase}/api/graphql`,
                {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
                    body: JSON.stringify({
                        query:
                            'mutation ($input: LoginInput!) { login(input: $input) { accessToken } }',
                        variables: {
                            input: { username: config.username, password: config.password },
                        },
                    }),
                },
                8000
            )
            const json = await resp.json().catch(() => ({}))
            const token = json?.data?.login?.accessToken
            if (token) {
                directJwtCache.set(key, { token, expiresAt: Date.now() + 4 * 60 * 1000 })
                return { Authorization: `Bearer ${token}` }
            }
        } catch {
            // ignore
        }
    }
    return {}
}

export async function executeSuwayomiGraphQL<T = any>(
    config: SuwayomiConfig,
    query: string,
    variables?: Record<string, unknown>
): Promise<{ data: T; viaBridge: boolean }> {
    const serverBase = sanitizeServerUrl(config.serverUrl)
    const bridge = await detectSuwayomiExtensionBridge(550)

    if (bridge.available) {
        const res = await sendBridgeRequest<{
            ok: boolean
            status?: number
            data?: T
            error?: string
        }>(
            'SUWAYOMI_GRAPHQL',
            {
                serverUrl: serverBase,
                query,
                variables,
                auth: {
                    authMode: config.authMode,
                    username: config.username,
                    password: config.password,
                },
            },
            20000
        )

        if (!res.ok || !res.data) {
            throw new Error(
                res.error || `No se pudo consultar Suwayomi-Server en ${serverBase}.`
            )
        }
        return { data: res.data, viaBridge: true }
    }

    // Fallback: fetch directo cuando no hay extensión instalada
    try {
        const authHeaders = await buildDirectAuthHeaders(serverBase, config)
        const resp = await fetchWithTimeout(
            `${serverBase}/api/graphql`,
            {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Accept: 'application/json',
                    ...authHeaders,
                },
                body: JSON.stringify({ query, variables }),
            },
            10000
        )

        const json = await resp.json().catch(() => ({}))
        if (!resp.ok) {
            throw new Error(
                json?.errors?.[0]?.message ||
                    (resp.status === 401
                        ? 'Credenciales rechazadas por Suwayomi (401).'
                        : `Suwayomi respondió HTTP ${resp.status}.`)
            )
        }
        if (Array.isArray(json?.errors) && json.errors.length > 0 && !json.data) {
            throw new Error(json.errors[0]?.message || 'Error GraphQL en Suwayomi-Server.')
        }
        return { data: json.data as T, viaBridge: false }
    } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
            throw new Error(
                `Tiempo de espera agotado (10s) al conectar con ${serverBase}. Verifica que Suwayomi-Server esté respondiendo.`
            )
        }
        if (err instanceof TypeError) {
            throw new Error(
                `No se pudo conectar directamente con ${serverBase} (posible bloqueo CORS o servidor apagado). Instala/activa la extensión Animigos Sync o verifica que Suwayomi esté corriendo.`
            )
        }
        throw err
    }
}

function dataUrlToBlob(dataUrl: string): Blob {
    const commaIdx = dataUrl.indexOf(',')
    const header = commaIdx >= 0 ? dataUrl.slice(0, commaIdx) : ''
    const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl
    const mimeMatch = header.match(/data:([^;]+)/i)
    const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg'
    const binary = atob(base64)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i)
    }
    return new Blob([bytes], { type: mime })
}

export async function fetchSuwayomiImageBlobUrl(
    config: SuwayomiConfig,
    pagePathOrUrl: string,
    bridgeAvailable?: boolean
): Promise<string> {
    const serverBase = sanitizeServerUrl(config.serverUrl)
    const useBridge =
        bridgeAvailable !== undefined
            ? bridgeAvailable
            : (await detectSuwayomiExtensionBridge(450)).available

    if (useBridge) {
        const res = await sendBridgeRequest<{
            ok: boolean
            dataUrl?: string
            error?: string
        }>(
            'SUWAYOMI_FETCH_IMAGE',
            {
                serverUrl: serverBase,
                imageUrl: pagePathOrUrl,
                auth: {
                    authMode: config.authMode,
                    username: config.username,
                    password: config.password,
                },
            },
            25000
        )
        if (!res.ok || !res.dataUrl) {
            throw new Error(res.error || 'Error obteniendo imagen desde Suwayomi.')
        }
        const blob = dataUrlToBlob(res.dataUrl)
        return URL.createObjectURL(blob)
    }

    const fullUrl = /^https?:\/\//i.test(pagePathOrUrl)
        ? pagePathOrUrl
        : `${serverBase}${pagePathOrUrl.startsWith('/') ? '' : '/'}${pagePathOrUrl}`

    const authHeaders = await buildDirectAuthHeaders(serverBase, config)
    const resp = await fetchWithTimeout(
        fullUrl,
        {
            method: 'GET',
            headers: authHeaders,
        },
        20000
    )
    if (!resp.ok) {
        throw new Error(`Error HTTP ${resp.status} al cargar página de Suwayomi.`)
    }
    const blob = await resp.blob()
    return URL.createObjectURL(blob)
}

export async function testSuwayomiConnection(config: SuwayomiConfig): Promise<SuwayomiConnectionInfo> {
    const gql = `
      query {
        aboutServer {
          name
          version
          buildType
          revision
        }
        sources {
          totalCount
        }
        mangas(condition: { inLibrary: true }) {
          totalCount
        }
      }
    `
    const { data, viaBridge } = await executeSuwayomiGraphQL<{
        aboutServer?: { name?: string; version?: string; buildType?: string; revision?: string }
        sources?: { totalCount?: number }
        mangas?: { totalCount?: number }
    }>(config, gql)

    const about = data.aboutServer || {}
    return {
        serverName: about.name || 'Suwayomi-Server',
        version: about.version || 'Desconocida',
        buildType: about.buildType || 'Stable',
        revision: about.revision,
        sourcesCount: Number(data.sources?.totalCount ?? 0),
        libraryCount: Number(data.mangas?.totalCount ?? 0),
        viaBridge,
    }
}

export async function listSuwayomiSources(config: SuwayomiConfig): Promise<SuwayomiSourceSummary[]> {
    const gql = `
      query {
        sources {
          nodes {
            id
            name
            displayName
            lang
          }
        }
      }
    `
    const { data } = await executeSuwayomiGraphQL<{
        sources?: { nodes?: Array<{ id: string; name: string; displayName?: string; lang?: string }> }
    }>(config, gql)

    const nodes = data.sources?.nodes || []
    return nodes.map((s) => ({
        id: String(s.id),
        name: s.name,
        displayName: s.displayName || `${s.name} (${(s.lang || '').toUpperCase()})`,
        lang: (s.lang || 'all').toLowerCase(),
    }))
}

export async function searchSuwayomiManga(
    config: SuwayomiConfig,
    title: string,
    altTitle?: string,
    options?: { searchSources?: boolean; sourceId?: string }
): Promise<{ mangas: SuwayomiMangaItem[]; sources: SuwayomiSourceSummary[] }> {
    const candidates = [title, altTitle]
        .map((t) => (t || '').trim())
        .filter((t, idx, arr) => Boolean(t) && arr.indexOf(t) === idx)

    const primaryQuery = candidates[0] || ''

    const libraryAndLocalQuery = `
      query ($query: String!) {
        inLib: mangas(condition: { inLibrary: true }) {
          nodes {
            id
            title
            thumbnailUrl
            author
            artist
            inLibrary
            sourceId
            source { displayName lang }
          }
        }
        matched: mangas(filter: { title: { includesInsensitive: $query } }) {
          nodes {
            id
            title
            thumbnailUrl
            author
            artist
            inLibrary
            sourceId
            source { displayName lang }
          }
        }
        sources {
          nodes {
            id
            name
            displayName
            lang
          }
        }
      }
    `

    const { data } = await executeSuwayomiGraphQL<{
        inLib?: { nodes?: any[] }
        matched?: { nodes?: any[] }
        sources?: { nodes?: any[] }
    }>(config, libraryAndLocalQuery, { query: primaryQuery })

    const sources: SuwayomiSourceSummary[] = (data.sources?.nodes || []).map((s: any) => ({
        id: String(s.id),
        name: s.name,
        displayName: s.displayName || `${s.name} (${String(s.lang || '').toUpperCase()})`,
        lang: String(s.lang || '').toLowerCase(),
    }))

    const lowerCandidates = candidates.map((c) => c.toLowerCase())
    const byId = new Map<number, SuwayomiMangaItem>()

    const registerNode = (node: any) => {
        if (!node || typeof node.id !== 'number') return
        byId.set(node.id, {
            id: node.id,
            title: String(node.title || 'Sin título'),
            thumbnailUrl: node.thumbnailUrl || undefined,
            author: node.author || undefined,
            artist: node.artist || undefined,
            inLibrary: Boolean(node.inLibrary),
            sourceId: String(node.sourceId || ''),
            sourceName: node.source?.displayName || undefined,
        })
    }

    for (const n of data.matched?.nodes || []) {
        registerNode(n)
    }

    // Filtrar en biblioteca del usuario coincidencias parciales con título principal o alternativo
    for (const n of data.inLib?.nodes || []) {
        const nTitle = String(n?.title || '').toLowerCase()
        const matches =
            lowerCandidates.length === 0 ||
            lowerCandidates.some(
                (cand) =>
                    nTitle.includes(cand) ||
                    cand.includes(nTitle) ||
                    cand
                        .split(/\s+/)
                        .filter((w) => w.length >= 4)
                        .some((w) => nTitle.includes(w))
            )
        if (matches) {
            registerNode(n)
        }
    }

    // Búsqueda opcional activa en fuentes instaladas de Suwayomi
    if (options?.searchSources && primaryQuery) {
        const targetSources = options.sourceId
            ? sources.filter((s) => s.id === options.sourceId)
            : sources
                  .filter((s) => s.id !== '0')
                  .sort((a, b) => {
                      const rank = (lang: string) =>
                          lang.startsWith('es') ? 0 : lang === 'en' ? 1 : lang === 'all' ? 2 : 3
                      return rank(a.lang) - rank(b.lang)
                  })
                  .slice(0, 3)

        const sourceSearchMutation = `
          mutation ($input: FetchSourceMangaInput!) {
            fetchSourceManga(input: $input) {
              mangas {
                id
                title
                thumbnailUrl
                author
                artist
                inLibrary
                sourceId
              }
            }
          }
        `

        for (const src of targetSources) {
            try {
                const res = await executeSuwayomiGraphQL<{
                    fetchSourceManga?: { mangas?: any[] }
                }>(config, sourceSearchMutation, {
                    input: {
                        source: src.id,
                        type: 'SEARCH',
                        page: 1,
                        query: primaryQuery,
                    },
                })
                for (const m of res.data.fetchSourceManga?.mangas || []) {
                    registerNode({ ...m, source: { displayName: src.displayName } })
                }
            } catch {
                // Ignorar fallo individual de una fuente externa
            }
        }
    }

    const mangas = Array.from(byId.values()).sort((a, b) => {
        if (a.inLibrary !== b.inLibrary) return a.inLibrary ? -1 : 1
        return a.title.localeCompare(b.title)
    })

    return { mangas, sources }
}

function normalizeChapterNode(node: any, idx: number): SuwayomiChapterItem {
    const rawNum = Number(node.chapterNumber)
    const chNum = Number.isFinite(rawNum) && rawNum > 0 ? Math.floor(rawNum) : idx + 1
    const chLabel =
        Number.isFinite(rawNum) && rawNum > 0
            ? String(Number(rawNum.toFixed(2)))
            : String(idx + 1)
    return {
        id: Number(node.id),
        name: String(node.name || `Capítulo ${chLabel}`),
        chapterNumber: chNum,
        chapterLabel: chLabel,
        scanlator: node.scanlator || undefined,
        pageCount: Number(node.pageCount || 0),
        isRead: Boolean(node.isRead),
        sourceOrder: Number(node.sourceOrder || idx),
    }
}

export async function fetchSuwayomiChapters(
    config: SuwayomiConfig,
    mangaId: number,
    forceRefresh = false
): Promise<SuwayomiChapterItem[]> {
    let rawNodes: any[] = []

    if (!forceRefresh) {
        const listQuery = `
          query ($mangaId: Int!) {
            chapters(condition: { mangaId: $mangaId }) {
              nodes {
                id
                name
                chapterNumber
                scanlator
                pageCount
                isRead
                sourceOrder
              }
            }
          }
        `
        const { data } = await executeSuwayomiGraphQL<{
            chapters?: { nodes?: any[] }
        }>(config, listQuery, { mangaId })
        rawNodes = data.chapters?.nodes || []
    }

    if (rawNodes.length === 0 || forceRefresh) {
        const fetchMut = `
          mutation ($input: FetchChaptersInput!) {
            fetchChapters(input: $input) {
              chapters {
                id
                name
                chapterNumber
                scanlator
                pageCount
                isRead
                sourceOrder
              }
            }
          }
        `
        const { data } = await executeSuwayomiGraphQL<{
            fetchChapters?: { chapters?: any[] }
        }>(config, fetchMut, { input: { mangaId } })
        rawNodes = data.fetchChapters?.chapters || rawNodes
    }

    const mapped = rawNodes.map((n, idx) => normalizeChapterNode(n, idx))
    mapped.sort((a, b) => {
        const aVal = parseFloat(a.chapterLabel)
        const bVal = parseFloat(b.chapterLabel)
        if (Number.isFinite(aVal) && Number.isFinite(bVal) && aVal !== bVal) {
            return aVal - bVal
        }
        return a.sourceOrder - b.sourceOrder
    })
    return mapped
}

export async function fetchSuwayomiChapterPages(
    config: SuwayomiConfig,
    chapterId: number
): Promise<string[]> {
    const pagesMut = `
      mutation ($input: FetchChapterPagesInput!) {
        fetchChapterPages(input: $input) {
          pages
        }
      }
    `
    const { data, viaBridge } = await executeSuwayomiGraphQL<{
        fetchChapterPages?: { pages?: string[] }
    }>(config, pagesMut, { input: { chapterId } })

    const rawPages = data.fetchChapterPages?.pages || []
    if (rawPages.length === 0) {
        throw new Error('Suwayomi no devolvió páginas para este capítulo.')
    }

    const blobUrls: string[] = new Array(rawPages.length)
    const concurrency = 4
    let cursor = 0

    const worker = async () => {
        while (cursor < rawPages.length) {
            const currentIdx = cursor++
            blobUrls[currentIdx] = await fetchSuwayomiImageBlobUrl(
                config,
                rawPages[currentIdx],
                viaBridge
            )
        }
    }

    await Promise.all(
        Array.from({ length: Math.min(concurrency, rawPages.length) }, () => worker())
    )

    return blobUrls
}

export async function markSuwayomiChapterRead(
    config: SuwayomiConfig,
    chapterId: number,
    isRead = true
): Promise<void> {
    const mut = `
      mutation ($input: UpdateChapterInput!) {
        updateChapter(input: $input) {
          chapter {
            id
            isRead
          }
        }
      }
    `
    await executeSuwayomiGraphQL(config, mut, {
        input: {
            id: chapterId,
            patch: { isRead },
        },
    })
}
