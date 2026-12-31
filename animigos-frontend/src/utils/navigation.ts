/**
 * Helper liviano de navegación SPA basada en History API (rutas limpias).
 * Soporta retrocompatibilidad automática desde URLs antiguas con #hash.
 */

export const NAVIGATE_EVENT = 'animigos:navigate'

const RETURN_ORIGIN_STORAGE_KEY = 'animigos_return_origin'

export interface ReturnOrigin {
    path: string
    backLabel: string
    sectionLabel: string
}

let cachedReturnOrigin: ReturnOrigin | null = null

export function isDetailProfilePath(path: string): boolean {
    const clean = normalizeAppPath(path).split('?')[0]
    return (
        clean.startsWith('/anime/') ||
        clean.startsWith('/manga/') ||
        clean.startsWith('/novela/') ||
        clean.startsWith('/personaje/') ||
        clean.startsWith('/staff/')
    )
}

export function resolveSectionInfo(path: string): { backLabel: string; sectionLabel: string } {
    const clean = normalizeAppPath(path).split('?')[0]

    if (clean === '/recomendador' || clean === '/recomendar') {
        return { backLabel: 'Volver al Recomendador', sectionLabel: 'Recomendador' }
    }
    if (clean.startsWith('/mi-lista/')) {
        return { backLabel: 'Volver a la Lista', sectionLabel: 'Lista' }
    }
    if (clean === '/mi-lista') {
        return { backLabel: 'Volver a Mi Lista', sectionLabel: 'Mi Lista' }
    }
    if (clean === '/agenda' || clean === '/pendientes') {
        return { backLabel: 'Volver a la Agenda', sectionLabel: 'Agenda' }
    }
    if (clean === '/calendario' || clean === '/estrenos') {
        return { backLabel: 'Volver al Calendario', sectionLabel: 'Calendario' }
    }
    if (clean === '/temporadas' || clean === '/seasons' || clean.startsWith('/temporadas/')) {
        return { backLabel: 'Volver a Temporadas', sectionLabel: 'Temporadas' }
    }
    if (clean === '/tablon' || clean === '/dashboard') {
        return { backLabel: 'Volver al Tablón', sectionLabel: 'Tablón Social' }
    }
    if (clean === '/sala' || clean.startsWith('/sala/') || clean === '/votacion' || clean === '/listas') {
        return { backLabel: 'Volver a Listas Grupales', sectionLabel: 'Listas Grupales' }
    }
    if (clean === '/colecciones' || clean.startsWith('/colecciones/') || clean === '/guias' || clean.startsWith('/guias/')) {
        return { backLabel: 'Volver a Colecciones', sectionLabel: 'Colecciones' }
    }
    if (clean === '/perfil' || clean === '/profile' || clean.startsWith('/perfil/')) {
        return { backLabel: 'Volver al Perfil', sectionLabel: 'Perfil' }
    }
    if (clean === '/ranking') {
        return { backLabel: 'Volver al Ranking', sectionLabel: 'Ranking' }
    }
    if (clean === '/top-musical' || clean.startsWith('/top-musical/')) {
        return { backLabel: 'Volver a Mi Top Musical', sectionLabel: 'Mi Top Musical' }
    }
    if (clean === '/admin') {
        return { backLabel: 'Volver al Admin', sectionLabel: 'Admin' }
    }
    if (clean === '/' || clean === '/landing') {
        return { backLabel: 'Volver al Inicio', sectionLabel: 'Inicio' }
    }
    return { backLabel: 'Volver al Catálogo', sectionLabel: 'Catálogo' }
}

function saveReturnOrigin(origin: ReturnOrigin | null): void {
    cachedReturnOrigin = origin
    try {
        if (origin) {
            sessionStorage.setItem(RETURN_ORIGIN_STORAGE_KEY, JSON.stringify(origin))
        } else {
            sessionStorage.removeItem(RETURN_ORIGIN_STORAGE_KEY)
        }
    } catch {}
}

function readStoredReturnOrigin(): ReturnOrigin | null {
    if (cachedReturnOrigin) return cachedReturnOrigin
    try {
        const raw = sessionStorage.getItem(RETURN_ORIGIN_STORAGE_KEY)
        if (!raw) return null
        const parsed = JSON.parse(raw) as Partial<ReturnOrigin>
        if (parsed && typeof parsed.path === 'string' && typeof parsed.backLabel === 'string') {
            cachedReturnOrigin = {
                path: parsed.path,
                backLabel: parsed.backLabel,
                sectionLabel: typeof parsed.sectionLabel === 'string' ? parsed.sectionLabel : resolveSectionInfo(parsed.path).sectionLabel,
            }
            return cachedReturnOrigin
        }
    } catch {}
    return null
}

/**
 * Devuelve la sección de origen desde la cual se abrió la ficha actual
 * (prioriza history.state -> sessionStorage -> document.referrer del mismo origen -> fallback).
 */
export function getReturnOrigin(fallbackPath = '/catalogo'): ReturnOrigin {
    if (typeof window !== 'undefined') {
        const stateOrigin = (window.history.state as { animigosReturnOrigin?: ReturnOrigin } | null)?.animigosReturnOrigin
        if (stateOrigin && typeof stateOrigin.path === 'string' && typeof stateOrigin.backLabel === 'string') {
            return stateOrigin
        }

        const stored = readStoredReturnOrigin()
        if (stored) {
            return stored
        }

        if (document.referrer) {
            try {
                const refUrl = new URL(document.referrer)
                if (refUrl.origin === window.location.origin) {
                    const refFull = normalizeAppPath(`${refUrl.pathname}${refUrl.search}`)
                    if (!isDetailProfilePath(refFull)) {
                        const info = resolveSectionInfo(refFull)
                        return { path: refFull, ...info }
                    }
                }
            } catch {}
        }
    }

    const cleanFallback = normalizeAppPath(fallbackPath)
    return {
        path: cleanFallback,
        ...resolveSectionInfo(cleanFallback),
    }
}

/**
 * Normaliza una ruta de aplicación a formato limpio con barra inicial (sin #).
 * Ejemplos:
 * - "#catalogo" -> "/catalogo"
 * - "/perfil/Alonso/" -> "/perfil/Alonso"
 * - "" o "#" o "/" -> "/"
 */
export function normalizeAppPath(raw: string): string {
    let clean = (raw || '').trim()
    if (!clean || clean === '#' || clean === '#/' || clean === '/') {
        return '/'
    }
    if (clean.startsWith('#')) {
        clean = clean.slice(1)
    }
    // Separar query string si viene embebida
    const qIdx = clean.indexOf('?')
    const pathPart = qIdx >= 0 ? clean.slice(0, qIdx) : clean
    const queryPart = qIdx >= 0 ? clean.slice(qIdx) : ''

    let normalizedPath = pathPart.startsWith('/') ? pathPart : `/${pathPart}`
    if (normalizedPath.length > 1 && normalizedPath.endsWith('/')) {
        normalizedPath = normalizedPath.slice(0, -1)
    }
    if (normalizedPath === '/landing') {
        normalizedPath = '/'
    }
    return `${normalizedPath}${queryPart}`
}

/**
 * Si el usuario llega con un enlace antiguo con #hash (ej. /#anime/52991 o /#sala/ABC),
 * lo convierte silenciosamente a ruta limpia con history.replaceState.
 */
export function upgradeLegacyHashIfPresent(): void {
    if (typeof window === 'undefined') return
    const hash = window.location.hash
    if (!hash || hash === '#') return

    // Solo migrar si estamos en la raíz o si el hash parece una ruta de la app
    const normalized = normalizeAppPath(hash)
    const currentSearch = window.location.search || ''
    const nextUrl = normalized.includes('?')
        ? normalized
        : `${normalized}${currentSearch}`

    if (nextUrl !== `${window.location.pathname}${window.location.search}`) {
        window.history.replaceState(null, '', nextUrl)
    }
}

/**
 * Devuelve el pathname limpio actual (sin barra final excepto "/").
 */
export function getCurrentPath(): string {
    if (typeof window === 'undefined') return '/'
    upgradeLegacyHashIfPresent()
    const raw = window.location.pathname || '/'
    if (raw.length > 1 && raw.endsWith('/')) {
        return raw.slice(0, -1)
    }
    return raw
}

/**
 * Navega a una ruta limpia usando History API y notifica a los suscriptores.
 */
export function navigate(target: string, options?: { replace?: boolean }): void {
    if (typeof window === 'undefined') return
    const next = normalizeAppPath(target)
    const currentFull = normalizeAppPath(`${window.location.pathname}${window.location.search}`)
    const currentIsDetail = isDetailProfilePath(currentFull)
    const nextIsDetail = isDetailProfilePath(next)

    let nextState: { animigosReturnOrigin?: ReturnOrigin } | null = null
    if (nextIsDetail) {
        if (!currentIsDetail) {
            const origin: ReturnOrigin = {
                path: currentFull,
                ...resolveSectionInfo(currentFull),
            }
            saveReturnOrigin(origin)
            nextState = { animigosReturnOrigin: origin }
        } else {
            const existingOrigin =
                (window.history.state as { animigosReturnOrigin?: ReturnOrigin } | null)?.animigosReturnOrigin ||
                readStoredReturnOrigin()
            if (existingOrigin) {
                nextState = { animigosReturnOrigin: existingOrigin }
            }
        }
    } else {
        saveReturnOrigin(null)
    }

    if (next !== currentFull || window.location.hash) {
        if (options?.replace) {
            window.history.replaceState(nextState, '', next)
        } else {
            window.history.pushState(nextState, '', next)
        }
    }
    window.dispatchEvent(new Event(NAVIGATE_EVENT))
}

/**
 * Devuelve true si el click debe dejarse al navegador (Ctrl/Cmd/Shift/Alt + click, o botón central/derecho),
 * permitiendo abrir la ruta en una pestaña o ventana nueva de forma nativa.
 */
export function isModifiedClick(e: {
    metaKey?: boolean
    ctrlKey?: boolean
    shiftKey?: boolean
    altKey?: boolean
    button?: number
}): boolean {
    return Boolean(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || (e.button !== undefined && e.button !== 0))
}

/**
 * Handler reutilizable para enlaces <a href={...}> de la SPA:
 * - Click derecho / rueda del ratón / Ctrl+click / Cmd+click -> comportamiento nativo del navegador.
 * - Click izquierdo normal -> previene recarga y ejecuta el callback de navegación SPA.
 */
export function handleSpaLinkClick(
    e: {
        preventDefault: () => void
        metaKey?: boolean
        ctrlKey?: boolean
        shiftKey?: boolean
        altKey?: boolean
        button?: number
    },
    onNavigate: () => void
): void {
    if (isModifiedClick(e)) return
    e.preventDefault()
    onNavigate()
}

/**
 * Construye una URL absoluta compartible con ruta limpia.
 */
export function buildShareableUrl(path: string): string {
    const clean = normalizeAppPath(path)
    if (typeof window === 'undefined') return clean
    return `${window.location.origin}${clean}`
}

/**
 * Se suscribe a cambios de ruta (pushState, replaceState, botón atrás/adelante y hashchange legacy).
 */
export function subscribeNavigation(listener: () => void): () => void {
    if (typeof window === 'undefined') return () => {}
    const onHash = () => {
        upgradeLegacyHashIfPresent()
        listener()
    }
    const onPopState = () => {
        if (!isDetailProfilePath(getCurrentPath())) {
            saveReturnOrigin(null)
        }
        listener()
    }
    window.addEventListener(NAVIGATE_EVENT, listener)
    window.addEventListener('popstate', onPopState)
    window.addEventListener('hashchange', onHash)
    return () => {
        window.removeEventListener(NAVIGATE_EVENT, listener)
        window.removeEventListener('popstate', onPopState)
        window.removeEventListener('hashchange', onHash)
    }
}
