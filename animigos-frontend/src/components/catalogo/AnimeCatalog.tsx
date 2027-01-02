import React, { useState, useMemo, useRef, useEffect } from 'react'
import { getCurrentPath, getReturnOrigin, navigate, handleSpaLinkClick } from '../../utils/navigation'
import {
    Search,
    SlidersHorizontal,
    Star,
    Check,
    Plus,
    ChevronLeft,
    ChevronRight,
    Loader2,
    Film,
    Building2,
    Award,
    ChevronDown,
    Tag,
    X,
    Play,
} from 'lucide-react'
import {
    useCatalogQuery,
    useGenresQuery,
    useYearsQuery,
    useStudios,
    useTaxonomiesQuery,
} from '../../hooks/useCatalog'
import { useMyList } from '../../hooks/useMyList'
import { useThemeAccent } from '../../hooks/useThemeAccent'
import { useAuth } from '../../context/AuthContext'
import { useAssociatedLinks } from '../../hooks/useAssociatedLinks'
import type { ApiAnimeData, EstadoLista } from '../../services/userListApi'
import { ESCALA_NOTAS } from '../mi-lista/mi-lista-data'
import { AnimeProfileView } from './AnimeProfileView'
import './catalogo.css'

interface AnimeCatalogProps {
    initialAnimeId?: number | null
    initialPage?: number
    initialSearch?: string
    onConsumeInitialSearch?: () => void
    initialYear?: string | number | null
    initialSeason?: string | null
    initialGenre?: string | null
    initialOrdering?: string | null
}

const GENRES_DEFAULT = [
    'Action',
    'Adventure',
    'Comedy',
    'Drama',
    'Fantasy',
    'Horror',
    'Isekai',
    'Mecha',
    'Mystery',
    'Psychological',
    'Romance',
    'Sci-Fi',
    'Slice of Life',
    'Sports',
    'Supernatural',
    'Thriller',
]

const SEASONS_LIST = [
    { id: '', label: 'Todas las Temporadas' },
    { id: 'fall', label: 'Otoño (Fall)' },
    { id: 'spring', label: 'Primavera (Spring)' },
    { id: 'summer', label: 'Verano (Summer)' },
    { id: 'winter', label: 'Invierno (Winter)' },
]

const FORMATS_LIST = [
    { id: '', label: 'Todos los Formatos' },
    { id: 'TV', label: 'Serie (TV)' },
    { id: 'Movie', label: 'Película (Movie)' },
    { id: 'OVA', label: 'OVA' },
    { id: 'ONA', label: 'ONA' },
    { id: 'Special', label: 'Especial' },
]

const ORDERING_LIST = [
    { id: '-score', label: 'Puntuación MAL' },
    { id: 'score', label: 'Puntuación MAL (Menor)' },
    { id: '-popularity', label: 'Popularidad' },
    { id: '-season_year', label: 'Año (Recientes)' },
    { id: 'season_year', label: 'Fecha de emisión (Ascendente)' },
    { id: 'title', label: 'Título (A–Z)' },
]

export interface OfficialStreamingPlatform {
    id: string
    label: string
    color: string
    icon: string
}

const OFFICIAL_STREAMING_PLATFORMS: OfficialStreamingPlatform[] = [
    {
        id: 'Crunchyroll',
        label: 'Crunchyroll',
        color: '#F88B24',
        icon: 'https://s4.anilist.co/file/anilistcdn/link/icon/5-AWN2pVlluCOO.png',
    },
    {
        id: 'Netflix',
        label: 'Netflix',
        color: '#E50914',
        icon: 'https://s4.anilist.co/file/anilistcdn/link/icon/10-rVGPom8RCiwH.png',
    },
    {
        id: 'Disney Plus',
        label: 'Disney+',
        color: '#38BDF8',
        icon: 'https://s4.anilist.co/file/anilistcdn/link/icon/118-mphNAqNDTvhO.png',
    },
    {
        id: 'Amazon Prime Video',
        label: 'Prime Video',
        color: '#FF9900',
        icon: 'https://s4.anilist.co/file/anilistcdn/link/icon/21-bDoNIomehkOx.png',
    },
    {
        id: 'HIDIVE',
        label: 'HIDIVE',
        color: '#03AEEF',
        icon: 'https://s4.anilist.co/file/anilistcdn/link/icon/20-3nWxygrjVM5A.png',
    },
    {
        id: 'Hulu',
        label: 'Hulu',
        color: '#1CE783',
        icon: 'https://s4.anilist.co/file/anilistcdn/link/icon/7-rM06PQyWONGC.png',
    },
    {
        id: 'Max',
        label: 'Max',
        color: '#3B82F6',
        icon: 'https://s4.anilist.co/file/anilistcdn/link/icon/211-S2C1vx1Ex5N7.png',
    },
    {
        id: 'Bilibili',
        label: 'Bilibili',
        color: '#00A1D6',
        icon: 'https://s4.anilist.co/file/anilistcdn/link/icon/119-NCwGvCjFADGQ.png',
    },
    {
        id: 'YouTube',
        label: 'YouTube',
        color: '#FF0000',
        icon: 'https://s4.anilist.co/file/anilistcdn/link/icon/13-ZwR1Xwgtyrwa.png',
    },
    {
        id: 'iQIYI',
        label: 'iQIYI',
        color: '#00CC36',
        icon: 'https://s4.anilist.co/file/anilistcdn/link/icon/204-VS6anqt2SaIN.png',
    },
    {
        id: 'Tubi TV',
        label: 'Tubi TV',
        color: '#A855F7',
        icon: 'https://s4.anilist.co/file/anilistcdn/link/icon/30-RoKDJtmAVpZK.png',
    },
    {
        id: 'RetroCrush',
        label: 'RetroCrush',
        color: '#F43F5E',
        icon: 'https://s4.anilist.co/file/anilistcdn/link/icon/27-1wGdEnOAv9WX.png',
    },
]

type TaxonomyTabId = 'all' | 'Genre' | 'Theme' | 'Cast' | 'Setting' | 'Demographic'

export const AnimeCatalog: React.FC<AnimeCatalogProps> = ({
    initialAnimeId = null,
    initialPage = 1,
    initialSearch = '',
    onConsumeInitialSearch,
    initialYear = null,
    initialSeason = null,
    initialGenre = null,
    initialOrdering = null,
}) => {
    const { isAuthenticated } = useAuth()
    const { filas, agregarAnime, actualizar, quitar } = useMyList()
    const { acento } = useThemeAccent()
    const { openAnimeLink, isEnabled: isLinksEnabled } = useAssociatedLinks()
    const myListMap = useMemo(() => new Map(filas.map((f) => [f.malId, f])), [filas])
    const myListIds = useMemo(() => new Set(filas.map((f) => f.malId)), [filas])

    // --- Menú rápido inline sobre la tarjeta (Estado + Episodios + Nota) ---
    const [quickMenuAnimeId, setQuickMenuAnimeId] = useState<number | null>(null)
    const [quickStatus, setQuickStatus] = useState<EstadoLista>('pendiente')
    const [quickEp, setQuickEp] = useState<string>('0')
    const [quickScore, setQuickScore] = useState<string>('')
    const [quickSaving, setQuickSaving] = useState<boolean>(false)
    const quickMenuCardRef = useRef<HTMLElement | null>(null)

    useEffect(() => {
        if (quickMenuAnimeId === null) return
        const handleOutside = (ev: MouseEvent) => {
            if (quickMenuCardRef.current && !quickMenuCardRef.current.contains(ev.target as Node)) {
                setQuickMenuAnimeId(null)
            }
        }
        const handleKey = (ev: KeyboardEvent) => {
            if (ev.key === 'Escape') setQuickMenuAnimeId(null)
        }
        document.addEventListener('mousedown', handleOutside)
        document.addEventListener('keydown', handleKey)
        return () => {
            document.removeEventListener('mousedown', handleOutside)
            document.removeEventListener('keydown', handleKey)
        }
    }, [quickMenuAnimeId])

    // --- Vista Perfil de Anime ---
    const [activeProfileMalId, setActiveProfileMalId] = useState<number | null>(initialAnimeId)
    const [activeProfileAnime, setActiveProfileAnime] = useState<ApiAnimeData | null>(null)

    useEffect(() => {
        setActiveProfileMalId(initialAnimeId ?? null)
    }, [initialAnimeId])

    // --- Filtros ---
    const initialUrlFilters = useMemo(() => {
        if (typeof window === 'undefined') {
            return { tags: [] as string[], studio: '', notInMyList: false }
        }
        try {
            const params = new URLSearchParams(window.location.search)
            const rawTags = params.get('tags') || params.get('genre') || ''
            const parsedTags = rawTags
                .split(',')
                .map((t) => t.trim())
                .filter(Boolean)
            const parsedStudio = (params.get('studio') || '').trim()
            const notInListParam = params.get('notInMyList') === '1' || params.get('notInMyList') === 'true'
            return { tags: parsedTags, studio: parsedStudio, notInMyList: notInListParam }
        } catch {
            return { tags: [] as string[], studio: '', notInMyList: false }
        }
    }, [])

    const [studio, setStudio] = useState(initialUrlFilters.studio)
    // Lista combinada de Géneros y Taxonomías de AniList seleccionados (Intersección AND)
    const [selectedTerms, setSelectedTerms] = useState<string[]>(
        initialUrlFilters.tags.length > 0
            ? initialUrlFilters.tags
            : initialGenre
              ? [initialGenre]
              : []
    )
    const [season, setSeason] = useState(initialSeason ? String(initialSeason).toLowerCase() : '')
    const [year, setYear] = useState(initialYear ? String(initialYear) : '')
    const [minScore, setMinScore] = useState('')
    const [maxScore, setMaxScore] = useState('')
    const [format, setFormat] = useState('')
    const [ordering, setOrdering] = useState(initialOrdering || '-score')

    useEffect(() => {
        if (initialYear !== undefined && initialYear !== null) {
            setYear(String(initialYear))
        }
        if (initialSeason !== undefined && initialSeason !== null) {
            setSeason(String(initialSeason).toLowerCase())
        }
        if (initialGenre) {
            setSelectedTerms([initialGenre])
        }
        if (initialOrdering) {
            setOrdering(initialOrdering)
        }
    }, [initialYear, initialSeason, initialGenre, initialOrdering])

    // Selector desplegable de Géneros + Taxonomías de AniList
    const [taxDropdownOpen, setTaxDropdownOpen] = useState(false)
    const [taxSearch, setTaxSearch] = useState('')
    const [taxCategoryTab, setTaxCategoryTab] = useState<TaxonomyTabId>('all')
    const taxDropdownRef = useRef<HTMLDivElement | null>(null)

    useEffect(() => {
        const handleClickOutside = (ev: MouseEvent) => {
            if (taxDropdownRef.current && !taxDropdownRef.current.contains(ev.target as Node)) {
                setTaxDropdownOpen(false)
            }
        }
        if (taxDropdownOpen) {
            document.addEventListener('mousedown', handleClickOutside)
        }
        return () => document.removeEventListener('mousedown', handleClickOutside)
    }, [taxDropdownOpen])

    // Toggles rápidos y Plataformas de Streaming Oficiales
    const [noSequels, setNoSequels] = useState(false)
    const [japaneseOnly, setJapaneseOnly] = useState(false)
    const [excludeMusic, setExcludeMusic] = useState(true)
    const [notInMyList, setNotInMyList] = useState(initialUrlFilters.notInMyList)
    const [selectedStreaming, setSelectedStreaming] = useState<string[]>([])

    const toggleStreamingPlatform = (platformId: string) => {
        setSelectedStreaming((prev) =>
            prev.includes(platformId)
                ? prev.filter((id) => id !== platformId)
                : [...prev, platformId]
        )
        setCurrentPage(1)
    }

    // Búsqueda por texto y paginación sincronizada con /catalogo/:page
    const [searchInput, setSearchInput] = useState(initialSearch)
    const [submittedSearch, setSubmittedSearch] = useState(initialSearch)
    const [currentPage, setCurrentPageState] = useState<number>(() => Math.max(1, initialPage || 1))
    const [pageInputStr, setPageInputStr] = useState<string>(() => String(Math.max(1, initialPage || 1)))
    const [addedAnimeId, setAddedAnimeId] = useState<number | null>(null)
    const bottomPaginationRef = useRef<HTMLDivElement | null>(null)
    const [maxPageSlots, setMaxPageSlots] = useState<number>(11)

    useEffect(() => {
        const normalized = Math.max(1, initialPage || 1)
        setCurrentPageState((prev) => (prev === normalized ? prev : normalized))
    }, [initialPage])

    useEffect(() => {
        setPageInputStr(String(currentPage))
    }, [currentPage])

    const setCurrentPage = (updater: number | ((prev: number) => number), replace = false) => {
        const next = Math.max(1, typeof updater === 'function' ? updater(currentPage) : updater)
        setCurrentPageState(next)
        if (!activeProfileMalId) {
            const targetPath = `/catalogo/${next}`
            if (getCurrentPath() !== targetPath) {
                navigate(targetPath, { replace })
            }
        }
    }

    useEffect(() => {
        if (initialSearch) {
            setSearchInput(initialSearch)
            setSubmittedSearch(initialSearch)
            setCurrentPageState(1)
            onConsumeInitialSearch?.()
        }
    }, [initialSearch, onConsumeInitialSearch])

    // Queries auxiliares
    const { data: genresData } = useGenresQuery()
    const { data: taxonomiesData } = useTaxonomiesQuery()
    const { data: yearsData } = useYearsQuery()
    const { data: studiosData } = useStudios()

    const yearsList =
        yearsData && yearsData.length
            ? yearsData
            : [2026, 2025, 2024, 2023, 2022, 2021, 2020, 2019, 2018, 2010, 2005, 2000]

    // Helper para sanitizar nombres de taxonomía y evitar corchetes o comillas residuales
    const cleanTaxonomyToken = (raw: string): string => {
        return raw.replace(/^[\["'\s]+|[\]"'\s]+$/g, '').trim()
    }

    // Unificar Géneros y Media Tags de AniList para el selector multi-taxonomía
    const allTaxonomyOptions = useMemo(() => {
        const map = new Map<string, { name: string; category: string; count: number }>()

        const addOption = (rawName: string, category: string, count: number) => {
            const cleanName = cleanTaxonomyToken(rawName)
            if (!cleanName) return
            const key = cleanName.toLowerCase()
            const existing = map.get(key)
            if (existing) {
                existing.count = Math.max(existing.count, 0) + (count > 0 ? count : 0)
                if (category === 'Genre') existing.category = 'Genre'
            } else {
                map.set(key, {
                    name: cleanName,
                    category: category || 'Theme',
                    count: count > 0 ? count : 0
                })
            }
        }

        const baseGenres = genresData && genresData.length ? genresData : GENRES_DEFAULT
        for (const g of baseGenres) {
            addOption(g, 'Genre', 0)
        }

        if (taxonomiesData) {
            for (const g of taxonomiesData.genres || []) {
                addOption(g.name, 'Genre', g.count)
            }
            for (const t of taxonomiesData.tags || []) {
                addOption(t.name, t.category || 'Theme', t.count)
            }
        }

        return Array.from(map.values()).sort((a, b) => {
            if (a.category === 'Genre' && b.category !== 'Genre') return -1
            if (a.category !== 'Genre' && b.category === 'Genre') return 1
            return b.count - a.count || a.name.localeCompare(b.name)
        })
    }, [genresData, taxonomiesData])

    const filteredTaxonomyOptions = useMemo(() => {
        const q = taxSearch.trim().toLowerCase()
        return allTaxonomyOptions.filter((item) => {
            if (taxCategoryTab !== 'all' && item.category !== taxCategoryTab) return false
            if (q && !item.name.toLowerCase().includes(q)) return false
            return true
        })
    }, [allTaxonomyOptions, taxSearch, taxCategoryTab])

    const toggleTerm = (termName: string) => {
        const clean = cleanTaxonomyToken(termName)
        setSelectedTerms((prev) => {
            const exists = prev.some((t) => t.toLowerCase() === clean.toLowerCase())
            if (exists) {
                return prev.filter((t) => t.toLowerCase() !== clean.toLowerCase())
            }
            return [...prev, clean]
        })
        setCurrentPage(1)
    }

    // Construcción de parámetros para el BFF
    const filterParams = useMemo(() => {
        return {
            page: currentPage,
            page_size: 50,
            q: submittedSearch.trim() || undefined,
            studio: studio || undefined,
            tags: selectedTerms.length > 0 ? selectedTerms.join(',') : undefined,
            season: season || undefined,
            year: year || undefined,
            min_score: minScore.trim() !== '' ? minScore.trim().replace(',', '.') : undefined,
            max_score: maxScore.trim() !== '' ? maxScore.trim().replace(',', '.') : undefined,
            format: format || undefined,
            streaming: selectedStreaming.length > 0 ? selectedStreaming.join(',') : undefined,
            ordering: ordering || '-score',
            no_sequels: noSequels ? true : undefined,
            japanese_only: japaneseOnly ? true : undefined,
            exclude_music: excludeMusic ? true : undefined,
            not_in_my_list: isAuthenticated && notInMyList ? true : undefined,
            exclude_ids:
                isAuthenticated && notInMyList && filas.length
                    ? Array.from(myListIds).join(',')
                    : undefined,
        }
    }, [
        currentPage,
        submittedSearch,
        studio,
        selectedTerms,
        season,
        year,
        minScore,
        maxScore,
        format,
        selectedStreaming,
        ordering,
        noSequels,
        japaneseOnly,
        excludeMusic,
        notInMyList,
        filas.length,
        myListIds,
        isAuthenticated,
    ])

    const { data: catalogData, isLoading, isFetching, isError } = useCatalogQuery(filterParams)

    const animes = catalogData?.results || []
    const totalCount = catalogData?.count || 0
    const totalPages = Math.max(1, Math.ceil(totalCount / 50))

    useEffect(() => {
        const updateSlots = () => {
            const width = bottomPaginationRef.current?.clientWidth || window.innerWidth
            // Reservar espacio para botones Anterior/Siguiente (~290px) y el input central de salto de página (~165px)
            const availableForPages = Math.max(180, width - 470)
            const calculated = Math.floor(availableForPages / 44)
            const clamped = Math.max(6, Math.min(15, calculated))
            setMaxPageSlots(clamped)
        }
        updateSlots()
        const el = bottomPaginationRef.current
        let observer: ResizeObserver | null = null
        if (typeof ResizeObserver !== 'undefined' && el) {
            observer = new ResizeObserver(updateSlots)
            observer.observe(el)
        }
        window.addEventListener('resize', updateSlots)
        return () => {
            observer?.disconnect()
            window.removeEventListener('resize', updateSlots)
        }
    }, [totalPages])

    const commitPageInput = (raw: string) => {
        const parsed = parseInt(raw.trim(), 10)
        if (Number.isNaN(parsed)) {
            setPageInputStr(String(currentPage))
            return
        }
        const clamped = Math.max(1, Math.min(totalPages, parsed))
        setPageInputStr(String(clamped))
        if (clamped !== currentPage) {
            setCurrentPage(clamped)
        }
    }

    const paginationItems = useMemo((): Array<number | 'ellipsis-start' | 'ellipsis-end'> => {
        if (totalPages <= maxPageSlots) {
            return Array.from({ length: totalPages }, (_, i) => i + 1)
        }
        const slots = Math.max(5, maxPageSlots)
        // Cerca del inicio: mostrar 1, 2, 3, ..., N, ..., totalPages
        const nearStartThreshold = slots - 2
        if (currentPage <= nearStartThreshold - 1) {
            const items: Array<number | 'ellipsis-start' | 'ellipsis-end'> = []
            for (let p = 1; p <= nearStartThreshold; p++) {
                items.push(p)
            }
            items.push('ellipsis-end')
            items.push(totalPages)
            return items
        }
        // Cerca del final: mostrar 1, ..., totalPages - N, ..., totalPages
        const nearEndCount = slots - 2
        if (currentPage >= totalPages - nearEndCount + 2) {
            const items: Array<number | 'ellipsis-start' | 'ellipsis-end'> = [1, 'ellipsis-start']
            for (let p = totalPages - nearEndCount + 1; p <= totalPages; p++) {
                items.push(p)
            }
            return items
        }
        // En el medio: 1, ..., ventana centrada alrededor de currentPage, ..., totalPages
        const windowSize = Math.max(3, slots - 4)
        const halfLeft = Math.floor((windowSize - 1) / 2)
        const halfRight = windowSize - 1 - halfLeft
        const startPage = Math.max(2, currentPage - halfLeft)
        const endPage = Math.min(totalPages - 1, currentPage + halfRight)
        const items: Array<number | 'ellipsis-start' | 'ellipsis-end'> = [1, 'ellipsis-start']
        for (let p = startPage; p <= endPage; p++) {
            items.push(p)
        }
        items.push('ellipsis-end')
        items.push(totalPages)
        return items
    }, [currentPage, totalPages, maxPageSlots])

    const handleSearchSubmit = (e: React.FormEvent) => {
        e.preventDefault()
        setSubmittedSearch(searchInput.trim())
        setCurrentPage(1)
    }

    const handleClearFilters = () => {
        setStudio('')
        setSelectedTerms([])
        setSelectedStreaming([])
        setSeason('')
        setYear('')
        setMinScore('')
        setMaxScore('')
        setFormat('')
        setOrdering('-score')
        setNoSequels(false)
        setJapaneseOnly(false)
        setExcludeMusic(true)
        setNotInMyList(false)
        setSearchInput('')
        setSubmittedSearch('')
        setCurrentPage(1)
    }

    const hasActiveFilters = Boolean(
        studio ||
        selectedTerms.length > 0 ||
        selectedStreaming.length > 0 ||
        season ||
        year ||
        minScore ||
        maxScore ||
        format ||
        ordering !== '-score' ||
        noSequels ||
        japaneseOnly ||
        !excludeMusic ||
        (isAuthenticated && notInMyList) ||
        submittedSearch
    )

    const handleOpenAnimeProfile = (anime: ApiAnimeData) => {
        setActiveProfileAnime(anime)
        setActiveProfileMalId(anime.mal_id)
        navigate(`/anime/${anime.mal_id}`)
        window.scrollTo({ top: 0, behavior: 'smooth' })
    }

    const handleCloseAnimeProfile = (pageOverride?: number) => {
        const targetPage = Math.max(1, pageOverride ?? currentPage)
        setActiveProfileMalId(null)
        setActiveProfileAnime(null)
        navigate(`/catalogo/${targetPage}`)
    }

    const handleOpenQuickMenu = (anime: ApiAnimeData, e?: React.MouseEvent) => {
        if (e) e.stopPropagation()
        if (!isAuthenticated) {
            const dialog = document.getElementById('loginDialog') as HTMLDialogElement | null
            dialog?.showModal()
            return
        }
        if (quickMenuAnimeId === anime.mal_id) {
            setQuickMenuAnimeId(null)
            return
        }
        const existing = myListMap.get(anime.mal_id)
        if (existing) {
            setQuickStatus(existing.estado)
            setQuickEp(String(existing.episodiosVistos ?? 0))
            setQuickScore(existing.nota !== null && existing.nota !== undefined ? String(existing.nota) : '')
        } else {
            const defaultStatus: EstadoLista =
                anime.status === 'NOT_YET_RELEASED' ? 'esperando' : 'pendiente'
            setQuickStatus(defaultStatus)
            setQuickEp('0')
            setQuickScore('')
        }
        setQuickMenuAnimeId(anime.mal_id)
    }

    const persistQuickMenu = async (
        anime: ApiAnimeData,
        next: { status: EstadoLista; ep: number; score: number | null }
    ) => {
        const maxEps = anime.episodes && anime.episodes > 0 ? anime.episodes : 9999
        const parsedEp = Math.max(0, Math.min(maxEps, next.ep))
        const existing = myListMap.get(anime.mal_id)

        setQuickSaving(true)
        try {
            if (existing) {
                await actualizar(anime.mal_id, {
                    estado: next.status,
                    episodiosVistos: parsedEp,
                    nota: next.score,
                })
            } else {
                await agregarAnime(
                    {
                        id: `entry_${anime.mal_id}_${Date.now()}`,
                        malId: anime.mal_id,
                        estado: next.status,
                        nota: next.score,
                        episodiosVistos: parsedEp,
                        favorito: false,
                        carpetaId: undefined,
                        tags: [],
                        comentario: '',
                    },
                    anime
                )
            }
            setAddedAnimeId(anime.mal_id)
            setTimeout(() => setAddedAnimeId((prev) => (prev === anime.mal_id ? null : prev)), 1800)
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Error al guardar en Mi Lista'
            if (msg.includes('iniciar sesión') || msg.includes('credenciales')) {
                const dialog = document.getElementById('loginDialog') as HTMLDialogElement | null
                dialog?.showModal()
            }
            console.error('Error al guardar en Mi Lista:', err)
        } finally {
            setQuickSaving(false)
        }
    }

    const handleQuickMenuStatusChange = (anime: ApiAnimeData, nextVal: string) => {
        if (nextVal === 'eliminar') {
            setQuickSaving(true)
            quitar(anime.mal_id)
                .catch((err) => console.error('Error al quitar de Mi Lista:', err))
                .finally(() => {
                    setQuickSaving(false)
                    setQuickMenuAnimeId(null)
                })
            return
        }
        const nextStatus = nextVal as EstadoLista
        const nextEp =
            nextStatus === 'visto' && anime.episodes && anime.episodes > 0
                ? anime.episodes
                : parseInt(quickEp || '0', 10) || 0
        setQuickStatus(nextStatus)
        if (nextStatus === 'visto' && anime.episodes && anime.episodes > 0) {
            setQuickEp(String(anime.episodes))
        }
        const parsedScore = quickScore === '' ? null : Number(quickScore)
        void persistQuickMenu(anime, { status: nextStatus, ep: nextEp, score: parsedScore })
    }

    const handleQuickMenuScoreChange = (anime: ApiAnimeData, nextVal: string) => {
        setQuickScore(nextVal)
        const parsedScore = nextVal === '' ? null : Number(nextVal)
        const parsedEp = parseInt(quickEp || '0', 10) || 0
        void persistQuickMenu(anime, { status: quickStatus, ep: parsedEp, score: parsedScore })
    }

    const handleQuickMenuEpCommit = (anime: ApiAnimeData, nextEp: number, nextStatusOverride?: EstadoLista) => {
        const finalStatus = nextStatusOverride ?? quickStatus
        const parsedScore = quickScore === '' ? null : Number(quickScore)
        void persistQuickMenu(anime, { status: finalStatus, ep: nextEp, score: parsedScore })
    }

    const handleQuickMenuSave = async (anime: ApiAnimeData) => {
        if (quickSaving) return
        const parsedEp = parseInt(quickEp || '0', 10) || 0
        const parsedScore = quickScore === '' ? null : Number(quickScore)
        await persistQuickMenu(anime, { status: quickStatus, ep: parsedEp, score: parsedScore })
        setQuickMenuAnimeId(null)
    }

    // Si hay un anime seleccionado, renderizar su Visual Tipo Perfil completa
    if (activeProfileMalId) {
        const returnOrigin = getReturnOrigin(`/catalogo/${Math.max(1, currentPage)}`)
        return (
            <AnimeProfileView
                malId={activeProfileMalId}
                initialAnime={
                    activeProfileAnime?.mal_id === activeProfileMalId ? activeProfileAnime : null
                }
                backLabel={returnOrigin.backLabel}
                sectionLabel={returnOrigin.sectionLabel}
                onBack={() => {
                    setActiveProfileMalId(null)
                    setActiveProfileAnime(null)
                    navigate(returnOrigin.path)
                }}
                onSelectAnime={(nextId, nextAnime) => {
                    setActiveProfileAnime(nextAnime || null)
                    setActiveProfileMalId(nextId)
                    navigate(`/anime/${nextId}`)
                    window.scrollTo({ top: 0, behavior: 'smooth' })
                }}
                onFilterByGenreOrTag={(term) => {
                    setSelectedTerms([term])
                    setCurrentPageState(1)
                    handleCloseAnimeProfile(1)
                }}
                onFilterByStudio={(st) => {
                    setStudio(st)
                    setCurrentPageState(1)
                    handleCloseAnimeProfile(1)
                }}
            />
        )
    }

    return (
        <section
            className="cat-root py-4 px-3 px-md-5"
            style={{ '--cat-acento': acento, '--ml-acento': acento } as React.CSSProperties}
        >
            <div className="container" style={{ maxWidth: '1240px' }}>
                {/* ---------- Caja de Filtros de Catálogo ---------- */}
                <div className="cat-filter-card mb-4">
                    <div className="cat-filter-header-row">
                        <div className="cat-filter-title mb-0">
                            <SlidersHorizontal size={14} style={{ color: 'var(--cat-warning)' }} />
                            <span>Filtros de Catálogo</span>
                        </div>

                        {/* Buscador Compacto Integrado */}
                        <form onSubmit={handleSearchSubmit} className="cat-search-row">
                            <div className="cat-search-input-wrapper">
                                <Search size={14} className="cat-search-icon" />
                                <input
                                    type="text"
                                    placeholder="Buscar por título, título en inglés, estudio..."
                                    value={searchInput}
                                    onChange={(e) => setSearchInput(e.target.value)}
                                    className="cat-search-control"
                                />
                            </div>
                            <button type="submit" className="cat-btn-search">
                                Buscar
                            </button>
                        </form>
                    </div>

                    {/* Grilla Horizontal de Filtros Desplegables */}
                    <div className="cat-filter-grid">
                        <div className="cat-filter-col">
                            <label className="cat-filter-label">ESTUDIO</label>
                            <select
                                className="cat-select"
                                value={studio}
                                onChange={(e) => {
                                    setStudio(e.target.value)
                                    setCurrentPage(1)
                                }}
                            >
                                <option value="">Todos los Estudios</option>
                                {studiosData?.map((s) => (
                                    <option key={s.studio} value={s.studio}>
                                        {s.studio}
                                    </option>
                                ))}
                            </select>
                        </div>

                        {/* Selector Multi-Género + Taxonomías de AniList */}
                        <div className="cat-filter-col position-relative" ref={taxDropdownRef}>
                            <label className="cat-filter-label" title="Géneros y Taxonomía de AniList">
                                GÉNEROS Y TAGS
                            </label>
                            <button
                                type="button"
                                className={`cat-tax-trigger-btn ${taxDropdownOpen ? 'open' : ''}`}
                                onClick={() => setTaxDropdownOpen((prev) => !prev)}
                            >
                                <span className="text-truncate">
                                    {selectedTerms.length === 0
                                        ? 'Géneros y Tags...'
                                        : selectedTerms.length === 1
                                            ? selectedTerms[0]
                                            : `${selectedTerms.length} seleccionados`}
                                </span>
                                <ChevronDown size={13} className="text-secondary flex-shrink-0" />
                            </button>

                            {taxDropdownOpen && (
                                <div className="cat-tax-popover">
                                    <div className="d-flex align-items-center justify-content-between gap-2 mb-2">
                                        <span className="small fw-bold text-white" style={{ fontSize: '0.78rem' }}>
                                            Selecciona uno o varios Géneros y Media Tags (Intersección AND)
                                        </span>
                                        {selectedTerms.length > 0 && (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setSelectedTerms([])
                                                    setCurrentPage(1)
                                                }}
                                                className="btn btn-link p-0 text-secondary text-decoration-none"
                                                style={{ fontSize: '0.72rem' }}
                                            >
                                                Limpiar ({selectedTerms.length})
                                            </button>
                                        )}
                                    </div>

                                    {/* Buscador interno de taxonomías */}
                                    <div className="position-relative mb-2">
                                        <Search
                                            size={13}
                                            className="position-absolute text-secondary"
                                            style={{ left: 10, top: '50%', transform: 'translateY(-50%)' }}
                                        />
                                        <input
                                            type="text"
                                            placeholder="Buscar género o tag (ej: Isekai, Revenge, Vikings, Mecha, Seinen)..."
                                            value={taxSearch}
                                            onChange={(e) => setTaxSearch(e.target.value)}
                                            className="cat-search-control py-1.5"
                                            style={{ paddingLeft: '2rem', fontSize: '0.78rem' }}
                                        />
                                    </div>

                                    {/* Pestañas por categoría de AniList */}
                                    <div className="cat-tax-tabs">
                                        {(
                                            [
                                                { id: 'all', label: 'Todos' },
                                                { id: 'Genre', label: 'Géneros' },
                                                { id: 'Theme', label: 'Temáticas / Tropos' },
                                                { id: 'Cast', label: 'Elenco / Cast' },
                                                { id: 'Setting', label: 'Ambientación' },
                                                { id: 'Demographic', label: 'Demografía' },
                                            ] as Array<{ id: TaxonomyTabId; label: string }>
                                        ).map((tab) => (
                                            <button
                                                key={tab.id}
                                                type="button"
                                                className={`cat-tax-tab ${taxCategoryTab === tab.id ? 'active' : ''}`}
                                                onClick={() => setTaxCategoryTab(tab.id)}
                                            >
                                                {tab.label}
                                            </button>
                                        ))}
                                    </div>

                                    {/* Lista de opciones multi-seleccionables */}
                                    <div className="cat-tax-list">
                                        {filteredTaxonomyOptions.length === 0 ? (
                                            <div className="small text-secondary py-2">
                                                No se encontraron etiquetas que coincidan con "{taxSearch}".
                                            </div>
                                        ) : (
                                            filteredTaxonomyOptions.slice(0, 120).map((opt) => {
                                                const isSel = selectedTerms.some(
                                                    (t) => t.toLowerCase() === opt.name.toLowerCase()
                                                )
                                                return (
                                                    <button
                                                        key={opt.name}
                                                        type="button"
                                                        className={`cat-tax-option ${isSel ? 'selected' : ''}`}
                                                        onClick={() => toggleTerm(opt.name)}
                                                    >
                                                        {isSel && <Check size={11} />}
                                                        <span>{opt.name}</span>
                                                        {opt.count > 0 && (
                                                            <span className="cat-tax-option-count">
                                                                {opt.count}
                                                            </span>
                                                        )}
                                                    </button>
                                                )
                                            })
                                        )}
                                    </div>
                                </div>
                            )}
                        </div>

                        <div className="cat-filter-col">
                            <label className="cat-filter-label">TEMPORADA</label>
                            <select
                                className="cat-select"
                                value={season}
                                onChange={(e) => {
                                    const val = e.target.value
                                    if (val === 'actual') {
                                        const now = new Date()
                                        const month = now.getMonth()
                                        const curSeason =
                                            month <= 2
                                                ? 'winter'
                                                : month <= 5
                                                  ? 'spring'
                                                  : month <= 8
                                                    ? 'summer'
                                                    : 'fall'
                                        setSeason(curSeason)
                                        setYear(String(now.getFullYear()))
                                    } else {
                                        setSeason(val)
                                    }
                                    setCurrentPage(1)
                                }}
                            >
                                <option value="">Todas las Temporadas</option>
                                <option value="actual">
                                    {(() => {
                                        const now = new Date()
                                        const m = now.getMonth()
                                        const label =
                                            m <= 2
                                                ? 'Invierno'
                                                : m <= 5
                                                  ? 'Primavera'
                                                  : m <= 8
                                                    ? 'Verano'
                                                    : 'Otoño'
                                        return `Actual (${label} ${now.getFullYear()})`
                                    })()}
                                </option>
                                {SEASONS_LIST.filter((s) => s.id !== '').map((s) => (
                                    <option key={s.id} value={s.id}>
                                        {s.label}
                                    </option>
                                ))}
                            </select>
                        </div>

                        <div className="cat-filter-col">
                            <label className="cat-filter-label">AÑO</label>
                            <select
                                className="cat-select"
                                value={year}
                                onChange={(e) => {
                                    setYear(e.target.value)
                                    setCurrentPage(1)
                                }}
                            >
                                <option value="">Todos los Años</option>
                                {yearsList.map((y) => (
                                    <option key={y} value={y}>
                                        {y}
                                    </option>
                                ))}
                            </select>
                        </div>

                        <div className="cat-filter-col">
                            <label className="cat-filter-label">NOTA</label>
                            <div className="cat-score-range-box">
                                <input
                                    type="number"
                                    min={0}
                                    max={10}
                                    step={0.1}
                                    inputMode="decimal"
                                    placeholder="Mín"
                                    className="cat-score-range-input"
                                    aria-label="Nota mínima"
                                    value={minScore}
                                    onChange={(e) => {
                                        const val = e.target.value
                                        if (val === '' || /^\d{0,2}([.,]\d{0,2})?$/.test(val)) {
                                            setMinScore(val)
                                            setCurrentPage(1)
                                        }
                                    }}
                                    onBlur={(e) => {
                                        const raw = e.target.value.trim().replace(',', '.')
                                        if (!raw) return
                                        const num = parseFloat(raw)
                                        if (Number.isNaN(num)) {
                                            setMinScore('')
                                        } else {
                                            const clamped = Math.max(0, Math.min(10, num))
                                            setMinScore(String(Number(clamped.toFixed(2))))
                                        }
                                    }}
                                />
                                <span className="cat-score-range-sep" aria-hidden="true">–</span>
                                <input
                                    type="number"
                                    min={0}
                                    max={10}
                                    step={0.1}
                                    inputMode="decimal"
                                    placeholder="Máx"
                                    className="cat-score-range-input"
                                    aria-label="Nota máxima"
                                    value={maxScore}
                                    onChange={(e) => {
                                        const val = e.target.value
                                        if (val === '' || /^\d{0,2}([.,]\d{0,2})?$/.test(val)) {
                                            setMaxScore(val)
                                            setCurrentPage(1)
                                        }
                                    }}
                                    onBlur={(e) => {
                                        const raw = e.target.value.trim().replace(',', '.')
                                        if (!raw) return
                                        const num = parseFloat(raw)
                                        if (Number.isNaN(num)) {
                                            setMaxScore('')
                                        } else {
                                            const clamped = Math.max(0, Math.min(10, num))
                                            setMaxScore(String(Number(clamped.toFixed(2))))
                                        }
                                    }}
                                />
                            </div>
                        </div>

                        <div className="cat-filter-col">
                            <label className="cat-filter-label">FORMATO</label>
                            <select
                                className="cat-select"
                                value={format}
                                onChange={(e) => {
                                    setFormat(e.target.value)
                                    setCurrentPage(1)
                                }}
                            >
                                {FORMATS_LIST.map((f) => (
                                    <option key={f.id} value={f.id}>
                                        {f.label}
                                    </option>
                                ))}
                            </select>
                        </div>

                        <div className="cat-filter-col">
                            <label className="cat-filter-label">ORDENAR POR</label>
                            <select
                                className="cat-select"
                                value={ordering}
                                onChange={(e) => {
                                    setOrdering(e.target.value)
                                    setCurrentPage(1)
                                }}
                            >
                                {ORDERING_LIST.map((o) => (
                                    <option key={o.id} value={o.id}>
                                        {o.label}
                                    </option>
                                ))}
                            </select>
                        </div>
                    </div>

                    {/* Chips de Géneros y Taxonomías seleccionadas (Intersección AND) */}
                    {selectedTerms.length > 0 && (
                        <div className="d-flex flex-wrap align-items-center gap-1.5 mt-2">
                            <span
                                className="small text-secondary fw-semibold d-inline-flex align-items-center gap-1 me-1"
                                style={{ fontSize: '0.72rem' }}
                            >
                                <Tag size={12} style={{ color: 'var(--cat-acento)' }} />
                                Cumpliendo simultáneamente:
                            </span>
                            {selectedTerms.map((term, idx) => (
                                <React.Fragment key={term}>
                                    <span className="cat-active-term-chip">
                                        <span>{term}</span>
                                        <button
                                            type="button"
                                            className="cat-active-term-remove"
                                            onClick={() => toggleTerm(term)}
                                            aria-label={`Quitar ${term}`}
                                        >
                                            <X size={12} />
                                        </button>
                                    </span>
                                    {idx < selectedTerms.length - 1 && (
                                        <span className="small text-secondary fw-bold">+</span>
                                    )}
                                </React.Fragment>
                            ))}
                        </div>
                    )}

                    {/* Fila combinada: Filtros Rápidos (izquierda) + Disponible en / Iconos de Streaming (derecha) */}
                    <div className="cat-quick-and-streaming-row">
                        <div className="d-flex flex-wrap align-items-center gap-2">
                            <span className="small text-secondary fw-semibold me-1" style={{ fontSize: '0.72rem' }}>
                                Filtros rápidos:
                            </span>

                            <button
                                type="button"
                                onClick={() => {
                                    setNoSequels(!noSequels)
                                    setCurrentPage(1)
                                }}
                                className={`cat-toggle-chip ${noSequels ? 'active' : ''}`}
                            >
                                <span>No secuelas</span>
                            </button>

                            <button
                                type="button"
                                onClick={() => {
                                    setJapaneseOnly(!japaneseOnly)
                                    setCurrentPage(1)
                                }}
                                className={`cat-toggle-chip ${japaneseOnly ? 'active' : ''}`}
                                title="Excluye animes chinos, coreanos y adaptaciones de contenido no japonés"
                            >
                                <span>Solo animes japoneses</span>
                            </button>

                            <button
                                type="button"
                                onClick={() => {
                                    setExcludeMusic(!excludeMusic)
                                    setCurrentPage(1)
                                }}
                                className={`cat-toggle-chip ${excludeMusic ? 'active' : ''}`}
                                title="Oculta los videos musicales (Music) de los resultados del catálogo"
                            >
                                <span>No videoclips</span>
                            </button>

                            {isAuthenticated && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        setNotInMyList(!notInMyList)
                                        setCurrentPage(1)
                                    }}
                                    className={`cat-toggle-chip ${notInMyList ? 'active' : ''}`}
                                >
                                    <span>No en mi lista</span>
                                </button>
                            )}
                        </div>

                        <div className="cat-streaming-inline-group">
                            <span className="small text-secondary fw-semibold me-1" style={{ fontSize: '0.72rem' }}>
                                Disponible en:
                            </span>
                            <div className="cat-streaming-icons-row">
                                {OFFICIAL_STREAMING_PLATFORMS.map((platform) => {
                                    const isActive = selectedStreaming.includes(platform.id)
                                    return (
                                        <button
                                            key={platform.id}
                                            type="button"
                                            onClick={() => toggleStreamingPlatform(platform.id)}
                                            className={`cat-streaming-icon-only-btn ${isActive ? 'active' : ''}`}
                                            style={{ '--sp-color': platform.color } as React.CSSProperties}
                                            title={platform.label}
                                            data-tooltip={platform.label}
                                            aria-label={platform.label}
                                            aria-pressed={isActive}
                                        >
                                            <img
                                                src={platform.icon}
                                                alt={platform.label}
                                                loading="lazy"
                                                className="cat-streaming-logo-img"
                                            />
                                        </button>
                                    )
                                })}
                            </div>
                        </div>
                    </div>

                    {hasActiveFilters && (
                        <div className="mt-2 d-flex align-items-center">
                            <button
                                type="button"
                                onClick={handleClearFilters}
                                className="btn btn-link text-secondary text-decoration-none p-0 small"
                                style={{ fontSize: '0.74rem' }}
                            >
                                ✕ Limpiar filtros
                            </button>
                        </div>
                    )}
                </div>

                {/* ---------- Conteo de Animes y Paginación Rápida ---------- */}
                <div className="d-flex justify-content-between align-items-center my-3">
                    <span className="small text-secondary" style={{ fontSize: '0.8rem' }}>
                        Mostrando <strong className="text-white">{animes.length}</strong> de{' '}
                        <strong className="text-white">{totalCount}</strong> animes clasificados
                    </span>

                    {totalPages > 1 && (
                        <div className="d-flex align-items-center gap-2">
                            <button
                                type="button"
                                disabled={currentPage <= 1 || isFetching}
                                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                                className="cat-nav-btn"
                                title="Página anterior"
                            >
                                <ChevronLeft size={13} />
                            </button>
                            <div className="cat-top-page-counter font-mono">
                                <input
                                    type="text"
                                    inputMode="numeric"
                                    aria-label="Página actual"
                                    title="Escribe el número de página y presiona Enter"
                                    value={pageInputStr}
                                    onChange={(e) => {
                                        const clean = e.target.value.replace(/[^\d]/g, '')
                                        setPageInputStr(clean)
                                    }}
                                    onFocus={(e) => e.currentTarget.select()}
                                    onBlur={() => commitPageInput(pageInputStr)}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                            e.preventDefault()
                                            commitPageInput(pageInputStr)
                                            e.currentTarget.blur()
                                        } else if (e.key === 'Escape') {
                                            setPageInputStr(String(currentPage))
                                            e.currentTarget.blur()
                                        }
                                    }}
                                    className="cat-top-page-input font-mono"
                                    style={{
                                        width: `${Math.max(34, String(pageInputStr || currentPage).length * 9 + 18)}px`,
                                    }}
                                />
                                <span className="cat-top-page-sep">/</span>
                                <span className="cat-top-page-total">{totalPages}</span>
                            </div>
                            <button
                                type="button"
                                disabled={currentPage >= totalPages || isFetching}
                                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                                className="cat-nav-btn"
                                title="Página siguiente"
                            >
                                <ChevronRight size={13} />
                            </button>
                        </div>
                    )}
                </div>

                <div className="cat-divider mb-4" />

                {/* ---------- Grilla Adaptativa Óptima (5 columnas en desktop) ---------- */}
                {isLoading ? (
                    <div className="text-center py-5">
                        <Loader2
                            size={32}
                            className="text-secondary mb-3"
                            style={{ animation: 'spin 1s linear infinite' }}
                        />
                        <p className="small text-secondary">Cargando animes clasificados...</p>
                    </div>
                ) : isError ? (
                    <div
                        className="p-5 text-center rounded-4"
                        style={{ background: 'var(--cat-surface)', border: '1px dashed var(--cat-border)' }}
                    >
                        <p className="text-danger mb-2 small">
                            Hubo un problema al cargar los animes del catálogo.
                        </p>
                        <button
                            type="button"
                            onClick={handleClearFilters}
                            className="cat-btn-search py-1.5 px-3"
                        >
                            Restablecer Filtros
                        </button>
                    </div>
                ) : animes.length === 0 ? (
                    <div
                        className="p-5 text-center rounded-4"
                        style={{ background: 'var(--cat-surface)', border: '1px dashed var(--cat-border)' }}
                    >
                        <Film size={32} className="text-secondary mb-2 opacity-50" />
                        <h3 className="h6 fw-bold text-white mb-1">
                            No se encontraron animes con la combinación de filtros seleccionada
                        </h3>
                        <p className="small mb-3 text-secondary">
                            Prueba quitando alguna etiqueta de la intersección o relajando la nota mínima.
                        </p>
                        <button
                            type="button"
                            onClick={handleClearFilters}
                            className="cat-btn-search py-1.5 px-3"
                        >
                            Limpiar todos los filtros
                        </button>
                    </div>
                ) : (
                    <div className="cat-grid">
                        {animes.map((anime) => {
                            const staticRank = anime.rank && anime.rank > 0 ? anime.rank : null
                            const inMyList = myListIds.has(anime.mal_id)
                            const justAdded = addedAnimeId === anime.mal_id

                            const isQuickOpen = quickMenuAnimeId === anime.mal_id
                            const totalEps = anime.episodes && anime.episodes > 0 ? anime.episodes : null
                            const quickEpNum = Math.max(0, parseInt(quickEp || '0', 10) || 0)
                            const quickPct = totalEps ? Math.min(100, Math.round((quickEpNum / totalEps) * 100)) : 0

                            return (
                                <article
                                    key={anime.mal_id}
                                    ref={isQuickOpen ? quickMenuCardRef : undefined}
                                    className={`cat-anime-card ${isQuickOpen ? 'is-quick-open' : ''}`}
                                >
                                    {/* Póster con Proporción Áurea 3/4 y Badges Superpuestos */}
                                    <a
                                        href={`/anime/${anime.mal_id}`}
                                        className="cat-poster-wrapper text-decoration-none d-block"
                                        onClick={(e) => handleSpaLinkClick(e, () => handleOpenAnimeProfile(anime))}
                                        title={`Ver perfil completo de ${anime.title}`}
                                    >
                                        {anime.image_url && !anime.image_url.toLowerCase().includes('placeholder') ? (
                                            <img
                                                src={anime.image_url}
                                                alt={anime.title}
                                                loading="lazy"
                                                className="cat-poster-img"
                                                onError={(e) => {
                                                    const img = e.currentTarget
                                                    img.style.display = 'none'
                                                    const fb = img.nextElementSibling as HTMLElement | null
                                                    if (fb?.classList.contains('cat-poster-fallback')) {
                                                        fb.style.display = 'flex'
                                                    }
                                                }}
                                            />
                                        ) : null}
                                        <div
                                            className="cat-poster-fallback"
                                            style={{
                                                display:
                                                    anime.image_url && !anime.image_url.toLowerCase().includes('placeholder')
                                                        ? 'none'
                                                        : 'flex',
                                            }}
                                        >
                                            <Film size={26} className="opacity-50" />
                                            <span>{anime.title}</span>
                                        </div>

                                        {/* Badge de Ranking Estático Global (#1, #2, #3...) */}
                                        {staticRank !== null && (
                                            <div
                                                className="cat-rank-badge"
                                                title={`Puesto #${staticRank} en el Top Global`}
                                            >
                                                <Award size={10} className="text-warning" />
                                                <span>#{staticRank}</span>
                                            </div>
                                        )}

                                        {/* Badge de Temporada */}
                                        {anime.season_display && (
                                            <div className="cat-season-badge">{anime.season_display}</div>
                                        )}

                                        {/* Badge de Score MAL */}
                                        <div className="cat-score-badge">
                                            <Star size={11} fill="currentColor" />
                                            <span>
                                                {anime.score ? Number(anime.score).toFixed(2) : 'N/A'}
                                            </span>
                                        </div>
                                    </a>

                                    {/* Contenido Inferior de la Tarjeta */}
                                    <div className="cat-card-body">
                                        <div>
                                            <a
                                                href={`/anime/${anime.mal_id}`}
                                                onClick={(e) => handleSpaLinkClick(e, () => handleOpenAnimeProfile(anime))}
                                                className="cat-card-title text-decoration-none d-block"
                                                title={anime.title}
                                            >
                                                {anime.title}
                                            </a>

                                            <div className="cat-card-studio">
                                                <Building2 size={11} className="text-secondary shrink-0" />
                                                <span>{anime.studio || 'Estudio no especificado'}</span>
                                            </div>
                                        </div>

                                        {/* Botón de Añadir a Mi Lista y Botón Ver */}
                                        <div className="cat-card-actions">
                                            <button
                                                type="button"
                                                onClick={(e) => handleOpenQuickMenu(anime, e)}
                                                className={`cat-btn-add flex-grow-1 ${inMyList ? 'in-list' : ''}`}
                                                title={inMyList ? 'Editar estado o episodios en Mi Lista' : 'Añadir a Mi Lista'}
                                            >
                                                {justAdded ? (
                                                    <>
                                                        <Check size={12} className="text-success" />
                                                        <span>¡Guardado!</span>
                                                    </>
                                                ) : inMyList ? (
                                                    <>
                                                        <Check size={12} />
                                                        <span>En mi lista</span>
                                                    </>
                                                ) : (
                                                    <>
                                                        <Plus size={12} />
                                                        <span>Añadir</span>
                                                    </>
                                                )}
                                            </button>

                                            {isLinksEnabled && (
                                                <button
                                                    type="button"
                                                    onClick={(e) => openAnimeLink({ title: anime.title, title_english: anime.title_english }, e)}
                                                    className="cat-btn-ver"
                                                    title={`Abrir enlace asociado a ${anime.title}`}
                                                >
                                                    <Play size={10} fill="currentColor" />
                                                    <span>Ver</span>
                                                </button>
                                            )}
                                        </div>
                                    </div>

                                    {/* Menú rápido inline (Estado + Episodios + Nota) sin salir del catálogo */}
                                    {isQuickOpen && (
                                        <div
                                            className="cat-quick-add-sheet"
                                            onClick={(e) => e.stopPropagation()}
                                        >
                                            <div className="cat-quick-add-header">
                                                <span className="cat-quick-add-title" title={anime.title}>
                                                    {anime.title}
                                                </span>
                                                <button
                                                    type="button"
                                                    className="cat-quick-add-close"
                                                    onClick={() => setQuickMenuAnimeId(null)}
                                                    aria-label="Cerrar"
                                                >
                                                    <X size={13} />
                                                </button>
                                            </div>

                                            <div className="cat-quick-add-body">
                                                <div className="anime-mylist-field">
                                                    <label className="anime-mylist-label">Estado</label>
                                                    <select
                                                        className="cat-select anime-mylist-select cat-quick-select"
                                                        value={quickStatus}
                                                        onChange={(e) => handleQuickMenuStatusChange(anime, e.target.value)}
                                                    >
                                                        <option value="viendo">🟢 Viendo</option>
                                                        <option value="visto">🔵 Completado</option>
                                                        <option value="pendiente">⚪ Pendiente</option>
                                                        <option value="esperando">⏳ Esperando estreno</option>
                                                        <option value="dropeado">🔴 Dropeado</option>
                                                        {inMyList && <option value="eliminar">🗑️ Quitar de Mi Lista</option>}
                                                    </select>
                                                </div>

                                                <div className="anime-mylist-field">
                                                    <div className="d-flex align-items-center justify-content-between">
                                                        <label className="anime-mylist-label mb-0">Episodios</label>
                                                        {totalEps !== null && (
                                                            <span className="anime-mylist-pct">{quickPct}%</span>
                                                        )}
                                                    </div>
                                                    <div className="anime-mylist-stepper cat-quick-stepper">
                                                        <button
                                                            type="button"
                                                            className="anime-mylist-step-btn"
                                                            disabled={quickEpNum <= 0}
                                                            onClick={() => {
                                                                const nextE = Math.max(0, quickEpNum - 1)
                                                                setQuickEp(String(nextE))
                                                                handleQuickMenuEpCommit(anime, nextE)
                                                            }}
                                                            aria-label="Restar episodio"
                                                        >
                                                            −
                                                        </button>
                                                        <div className="anime-mylist-ep-center">
                                                            <input
                                                                type="text"
                                                                inputMode="numeric"
                                                                pattern="[0-9]*"
                                                                value={quickEp}
                                                                onChange={(e) =>
                                                                    setQuickEp(e.target.value.replace(/[^0-9]/g, ''))
                                                                }
                                                                onBlur={() =>
                                                                    handleQuickMenuEpCommit(anime, parseInt(quickEp || '0', 10) || 0)
                                                                }
                                                                onKeyDown={(e) => {
                                                                    if (e.key === 'Enter') {
                                                                        handleQuickMenuEpCommit(anime, parseInt(quickEp || '0', 10) || 0)
                                                                        e.currentTarget.blur()
                                                                    }
                                                                }}
                                                                className="anime-mylist-ep-input"
                                                            />
                                                            <span className="anime-mylist-ep-total">
                                                                / {totalEps ?? '?'}
                                                            </span>
                                                        </div>
                                                        <button
                                                            type="button"
                                                            className="anime-mylist-step-btn is-plus"
                                                            onClick={() => {
                                                                const maxE = totalEps ?? 9999
                                                                const nextE = Math.min(maxE, quickEpNum + 1)
                                                                setQuickEp(String(nextE))
                                                                let nextSt: EstadoLista = quickStatus
                                                                if (totalEps && nextE >= totalEps) {
                                                                    nextSt = 'visto'
                                                                    setQuickStatus('visto')
                                                                } else if (quickStatus === 'pendiente') {
                                                                    nextSt = 'viendo'
                                                                    setQuickStatus('viendo')
                                                                }
                                                                handleQuickMenuEpCommit(anime, nextE, nextSt)
                                                            }}
                                                            aria-label="Sumar episodio"
                                                        >
                                                            +
                                                        </button>
                                                    </div>
                                                    {totalEps !== null && (
                                                        <div className="anime-mylist-progress-track">
                                                            <div
                                                                className="anime-mylist-progress-fill"
                                                                style={{ width: `${quickPct}%` }}
                                                            />
                                                        </div>
                                                    )}
                                                </div>

                                                <div className="anime-mylist-field">
                                                    <label className="anime-mylist-label">Tu Nota</label>
                                                    <select
                                                        className="cat-select anime-mylist-select cat-quick-select"
                                                        value={quickScore}
                                                        onChange={(e) => handleQuickMenuScoreChange(anime, e.target.value)}
                                                    >
                                                        <option value="">Sin calificar</option>
                                                        {[10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((n) => (
                                                            <option key={n} value={n}>
                                                                ({n}) {ESCALA_NOTAS[n]}
                                                            </option>
                                                        ))}
                                                    </select>
                                                </div>
                                            </div>

                                            <button
                                                type="button"
                                                disabled={quickSaving}
                                                onClick={() => {
                                                    if (inMyList) {
                                                        setQuickMenuAnimeId(null)
                                                    } else {
                                                        void handleQuickMenuSave(anime)
                                                    }
                                                }}
                                                className="cat-quick-add-save-btn"
                                            >
                                                <Check size={13} />
                                                <span>
                                                    {quickSaving
                                                        ? 'Guardando...'
                                                        : inMyList
                                                          ? 'Guardado · Listo'
                                                          : 'Añadir como Pendiente'}
                                                </span>
                                            </button>
                                        </div>
                                    )}
                                </article>
                            )
                        })}
                    </div>
                )}

                {/* ---------- Paginación Inferior Dinámica con Input en Página Actual ---------- */}
                {totalPages > 1 && (
                    <div
                        ref={bottomPaginationRef}
                        className="cat-bottom-pagination-bar py-4 mt-3 border-top border-dark"
                    >
                        <button
                            type="button"
                            disabled={currentPage <= 1 || isFetching}
                            onClick={() => {
                                setCurrentPage((p) => Math.max(1, p - 1))
                            }}
                            className="cat-page-Step-btn"
                        >
                            <ChevronLeft size={15} />
                            <span className="d-none d-sm-inline">Página Anterior</span>
                        </button>

                        <div className="cat-bottom-pages-strip">
                            {(() => {
                                const splitIdx = Math.floor(paginationItems.length / 2)
                                const leftItems = paginationItems.slice(0, splitIdx)
                                const rightItems = paginationItems.slice(splitIdx)

                                const renderPageToken = (item: number | 'ellipsis-start' | 'ellipsis-end') => {
                                    if (item === 'ellipsis-start' || item === 'ellipsis-end') {
                                        return (
                                            <span key={item} className="cat-page-ellipsis" aria-hidden="true">
                                                …
                                            </span>
                                        )
                                    }
                                    const isCurrent = item === currentPage
                                    return (
                                        <button
                                            key={item}
                                            type="button"
                                            disabled={isFetching}
                                            aria-current={isCurrent ? 'page' : undefined}
                                            onClick={() => {
                                                if (!isCurrent) setCurrentPage(item)
                                            }}
                                            className={`cat-page-num-btn font-mono ${isCurrent ? 'is-active' : ''}`}
                                            title={isCurrent ? `Página actual (${item})` : `Ir a la página ${item}`}
                                        >
                                            {item}
                                        </button>
                                    )
                                }

                                return (
                                    <>
                                        <div className="cat-bottom-pages-group">
                                            {leftItems.map(renderPageToken)}
                                        </div>

                                        <div
                                            className="cat-page-jump-center"
                                            title={`Ir a una página específica (1 a ${totalPages}). Escribe el número y presiona Enter`}
                                        >
                                            <span className="cat-page-jump-label">Pág.</span>
                                            <input
                                                type="text"
                                                inputMode="numeric"
                                                aria-label={`Ir a página (1 a ${totalPages})`}
                                                value={pageInputStr}
                                                onChange={(e) => {
                                                    const clean = e.target.value.replace(/[^\d]/g, '')
                                                    setPageInputStr(clean)
                                                }}
                                                onFocus={(e) => e.currentTarget.select()}
                                                onBlur={() => commitPageInput(pageInputStr)}
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Enter') {
                                                        e.preventDefault()
                                                        commitPageInput(pageInputStr)
                                                        e.currentTarget.blur()
                                                    } else if (e.key === 'Escape') {
                                                        setPageInputStr(String(currentPage))
                                                        e.currentTarget.blur()
                                                    }
                                                }}
                                                className="cat-page-jump-input font-mono"
                                                style={{
                                                    width: `${Math.max(46, String(totalPages).length * 10 + 18)}px`,
                                                }}
                                            />
                                            <span className="cat-page-jump-total font-mono">/ {totalPages}</span>
                                        </div>

                                        <div className="cat-bottom-pages-group">
                                            {rightItems.map(renderPageToken)}
                                        </div>
                                    </>
                                )
                            })()}
                        </div>

                        <button
                            type="button"
                            disabled={currentPage >= totalPages || isFetching}
                            onClick={() => {
                                setCurrentPage((p) => Math.min(totalPages, p + 1))
                            }}
                            className="cat-page-Step-btn"
                        >
                            <span className="d-none d-sm-inline">Siguiente Página</span>
                            <ChevronRight size={15} />
                        </button>
                    </div>
                )}
            </div>
        </section>
    )
}

export default AnimeCatalog
