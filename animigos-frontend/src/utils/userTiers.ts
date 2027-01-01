/**
 * Sistema de Tiers Otaku de Animigos (7 niveles basados en horas vistas).
 * Fuente única de verdad compartida entre Perfil, AnimeTimeWatchedView y Ranking.
 */
import type { FilaLista } from '../components/mi-lista/mi-lista-data'

export interface OtakuTier {
    tier: number
    id: string
    name: string
    emoji: string
    minHours: number
    maxHours: number | null
    daysLabel: string
    episodesLabel: string
    color: string
    bg: string
    border: string
    glow?: string
    description: string
    isMax?: boolean
}

export const USER_TIERS: readonly OtakuTier[] = [
    {
        tier: 1,
        id: 'otaku-novato',
        name: 'Otaku Novato',
        emoji: '🌱',
        minHours: 0,
        maxHours: 99,
        daysLabel: '0 – 4 días',
        episodesLabel: '0 a ~250 eps',
        color: '#f1f5f9',
        bg: 'rgba(241, 245, 249, 0.11)',
        border: 'rgba(241, 245, 249, 0.36)',
        description: 'De 0 a ~250 eps: algunos animes de temporada o un par de shōnen cortos.',
    },
    {
        tier: 2,
        id: 'otaku-casual',
        name: 'Otaku Casual',
        emoji: '🍜',
        minHours: 100,
        maxHours: 299,
        daysLabel: '4 – 12 días',
        episodesLabel: '~250 a 750 eps',
        color: '#34d399',
        bg: 'rgba(52, 211, 153, 0.14)',
        border: 'rgba(52, 211, 153, 0.44)',
        description: '~250 a 750 eps: ya tienes un buen puñado de series vistas y sabes lo que te gusta.',
    },
    {
        tier: 3,
        id: 'otaku-comprometido',
        name: 'Otaku Comprometido',
        emoji: '⚡',
        minHours: 300,
        maxHours: 699,
        daysLabel: '12 – 29 días',
        episodesLabel: '~750 a 1.750 eps',
        color: '#38bdf8',
        bg: 'rgba(56, 189, 248, 0.15)',
        border: 'rgba(56, 189, 248, 0.48)',
        description: '~750 a 1.750 eps: ves anime seguido; equivale a ver One Piece entero + varias series.',
    },
    {
        tier: 4,
        id: 'otaku-veterano',
        name: 'Otaku Veterano',
        emoji: '🍿',
        minHours: 700,
        maxHours: 1499,
        daysLabel: '29 – 62 días',
        episodesLabel: '~1.750 a 3.750 eps',
        color: '#a78bfa',
        bg: 'rgba(167, 139, 250, 0.16)',
        border: 'rgba(167, 139, 250, 0.5)',
        description: '~1.750 a 3.750 eps: años viendo anime de temporada y clásicos inolvidables.',
    },
    {
        tier: 5,
        id: 'otaku-sabio',
        name: 'Otaku Sabio',
        emoji: '📜',
        minHours: 1500,
        maxHours: 2499,
        daysLabel: '62 – 104 días',
        episodesLabel: '~3.750 a 6.250 eps',
        color: '#e8508f',
        bg: 'rgba(232, 80, 143, 0.16)',
        border: 'rgba(232, 80, 143, 0.52)',
        description: '~3.750 a 6.250 eps: enciclopedia viviente; ya recomiendas joyas ocultas.',
    },
    {
        tier: 6,
        id: 'otaku-legendario',
        name: 'Otaku Legendario',
        emoji: '⚔️',
        minHours: 2500,
        maxHours: 3999,
        daysLabel: '104 – 166 días',
        episodesLabel: '~6.250 a 10.000 eps',
        color: '#f97316',
        bg: 'rgba(249, 115, 22, 0.16)',
        border: 'rgba(249, 115, 22, 0.55)',
        glow: '0 0 14px rgba(249, 115, 22, 0.28)',
        description: '~6.250 a 10.000 eps: dominio absoluto de géneros, épocas y estudios.',
    },
    {
        tier: 7,
        id: 'dios-otaku',
        name: 'Dios Otaku',
        emoji: '👑',
        minHours: 4000,
        maxHours: null,
        daysLabel: '166+ días',
        episodesLabel: '+10.000 eps',
        color: '#fbbf24',
        bg: 'linear-gradient(135deg, rgba(251, 191, 36, 0.24), rgba(245, 158, 11, 0.18), rgba(251, 191, 36, 0.12))',
        border: 'rgba(251, 191, 36, 0.72)',
        glow: '0 0 18px rgba(251, 191, 36, 0.36)',
        description: '+10.000 eps: el verdadero olimpo del anime; muy pocos llegan aquí rápido.',
        isMax: true,
    },
] as const

const KNOWN_ONGOING_LIMITS: Record<number, [number, number]> = {
    21: [1250, 24],     // One Piece
    235: [1250, 25],    // Meitantei Conan
    966: [1260, 21],    // Crayon Shin-chan
    1199: [2550, 10],   // Nintama Rantarou
    1960: [1700, 24],   // Soreike! Anpanman
    2406: [2780, 7],    // Sazae-san
    4459: [2120, 10],   // Ojarumaru
    6149: [1480, 23],   // Chibi Maruko-chan (1995)
}

const SINGLE_OR_SHORT_TYPES = new Set([
    'movie', 'ova', 'ona', 'special', 'tv_special', 'tv special', 'music', 'cm', 'pv',
])

const SHORT_TITLE_REGEX =
    /(\bcm\b|\bcms\b|\bpv\b|\bpilot\b|\brecap\b|\bplanetarium\b|\bconcept movie\b|\bspecial\b|\bmovie\b|\bova\b|\bquiz\b|\bmanner\b|\bshoukai\b|\bcollab\b|\basmr\b)/i

const PROMO_TITLE_REGEX =
    /(\bcm\b|\bcms\b|\bpv\b|\bmanner\b|\bconcept movie\b|\bcollab\b|\basmr\b|\bquiz\b|\bshoukai\b)/i

function isShortOrSingleAnime(animeType?: string, title?: string): boolean {
    const tNorm = String(animeType || '').trim().toLowerCase()
    if (SINGLE_OR_SHORT_TYPES.has(tNorm)) return true
    return Boolean(title && SHORT_TITLE_REGEX.test(title))
}

function isPromoCmPv(animeType?: string, title?: string): boolean {
    const tNorm = String(animeType || '').trim().toLowerCase()
    if (tNorm === 'cm' || tNorm === 'pv' || tNorm === 'music') return true
    return Boolean(title && PROMO_TITLE_REGEX.test(title))
}

export function getMaxValidEpisodes(anime: {
    episodes?: number | null
    type?: string
    malId?: number
    title?: string
}): number {
    if (anime.episodes && anime.episodes > 0) return anime.episodes
    if (anime.malId && KNOWN_ONGOING_LIMITS[anime.malId]) {
        return KNOWN_ONGOING_LIMITS[anime.malId][0]
    }
    if (isShortOrSingleAnime(anime.type, anime.title)) return 1
    return 1500
}

export function getEffectiveEpisodeDuration(anime: {
    durationMinutes?: number | null
    type?: string
    malId?: number
    title?: string
}): number {
    if (anime.malId && KNOWN_ONGOING_LIMITS[anime.malId]) {
        const knownDur = KNOWN_ONGOING_LIMITS[anime.malId][1]
        if (!anime.durationMinutes || anime.durationMinutes <= 0 || anime.durationMinutes > knownDur) {
            return knownDur
        }
    }
    if (anime.durationMinutes && anime.durationMinutes > 0) {
        return Math.min(anime.durationMinutes, 240)
    }
    if (isPromoCmPv(anime.type, anime.title)) return 2
    if (String(anime.type || '').trim().toLowerCase() === 'movie') return 90
    return 24
}

export function getEntryWatchMinutes(f: FilaLista): number {
    if (f.estado === 'pendiente' || f.estado === 'dropeado' || f.estado === 'esperando') {
        return 0
    }
    const epDuration = getEffectiveEpisodeDuration(f.anime)
    const maxEps = getMaxValidEpisodes(f.anime)
    const rawWatched = Math.max(0, Number(f.episodiosVistos) || 0)

    let eps = 0
    if (f.estado === 'visto') {
        if (f.anime.episodes && f.anime.episodes > 0) {
            eps = f.anime.episodes
        } else if (rawWatched > 0) {
            eps = Math.min(rawWatched, maxEps)
        } else {
            eps = isShortOrSingleAnime(f.anime.type, f.anime.title) ? 1 : 12
        }
    } else {
        eps = rawWatched > 0 ? Math.min(rawWatched, maxEps) : 1
    }

    return Math.max(0, Math.min(eps, maxEps)) * epDuration
}

export function calculateTotalWatchHours(filas: FilaLista[]): number {
    let totalMinutes = 0
    for (const f of filas) {
        totalMinutes += getEntryWatchMinutes(f)
    }
    return Math.round(totalMinutes / 60)
}

export function getUserTier(hours: number): OtakuTier {
    const safeHours = Math.max(0, Math.floor(Number.isFinite(hours) ? hours : 0))
    for (let i = USER_TIERS.length - 1; i >= 0; i--) {
        if (safeHours >= USER_TIERS[i].minHours) {
            return USER_TIERS[i]
        }
    }
    return USER_TIERS[0]
}

export interface UserTierProgress {
    current: OtakuTier
    next: OtakuTier | null
    hours: number
    hoursToNext: number
    progressPercent: number
}

export function getUserTierProgress(hours: number): UserTierProgress {
    const safeHours = Math.max(0, Math.round(Number.isFinite(hours) ? hours : 0))
    const current = getUserTier(safeHours)
    const nextIdx = USER_TIERS.findIndex((t) => t.tier === current.tier + 1)
    const next = nextIdx >= 0 ? USER_TIERS[nextIdx] : null

    if (!next) {
        return {
            current,
            next: null,
            hours: safeHours,
            hoursToNext: 0,
            progressPercent: 100,
        }
    }

    const span = Math.max(1, next.minHours - current.minHours)
    const gained = Math.max(0, safeHours - current.minHours)
    const progressPercent = Math.min(100, Math.max(0, Math.round((gained / span) * 100)))
    const hoursToNext = Math.max(0, next.minHours - safeHours)

    return {
        current,
        next,
        hours: safeHours,
        hoursToNext,
        progressPercent,
    }
}
