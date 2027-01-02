import React, { useState, useEffect, useMemo, useRef } from 'react'
import {
    Award,
    BookOpen,
    Check,
    ChevronDown,
    ChevronLeft,
    ChevronRight,
    Loader2,
    PenTool,
    Plus,
    Search,
    SlidersHorizontal,
    Star,
    Tag,
    X,
} from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { useMangaCatalogQuery, useMangaTaxonomiesQuery } from '../../hooks/useManga'
import { useThemeAccent } from '../../hooks/useThemeAccent'
import {
    deleteMyMangaEntry,
    fetchMangaAuthors,
    fetchMyMangaList,
    getMangaDisplayTitle,
    updateMyMangaEntry,
    upsertMyMangaEntry,
    type ApiMangaData,
    type EstadoListaManga,
    type MangaAuthorTaxonomyItem,
    type UserMangaEntryItem,
} from '../../services/mangaApi'
import { ESCALA_NOTAS } from '../mi-lista/mi-lista-data'
import { getReturnOrigin, navigate, handleSpaLinkClick } from '../../utils/navigation'
import { MangaProfileView } from './MangaProfileView'
import '../catalogo/catalogo.css'
import './manga.css'

interface MangaCatalogProps {
    mode?: 'manga' | 'novel'
    initialMangaId?: number | null
    initialPage?: number
    initialSearch?: string
    onConsumeInitialSearch?: () => void
    onSelectAnime?: (malId: number) => void
}

type TaxonomyTabId = 'all' | 'Genre' | 'Theme' | 'Cast' | 'Setting' | 'Demographic'

interface OfficialReadingPlatform {
    id: string
    label: string
    short: string
    color: string
    icon: string
    forNovel?: boolean
}

const MANGA_TYPE_OPTIONS = [
    { id: '', label: 'Todos los Tipos' },
    { id: 'MANGA', label: 'Manga (JP)' },
    { id: 'MANHWA', label: 'Manhwa (KR)' },
    { id: 'MANHUA', label: 'Manhua (CN)' },
    { id: 'ONE_SHOT', label: 'One-Shot' },
    { id: 'PORNHWA', label: '🔞 Pornhwa (+18)' },
]

const NOVEL_ORIGIN_OPTIONS = [
    { id: '', label: 'Todos los Orígenes' },
    { id: 'JP', label: 'Novela Ligera (JP)' },
    { id: 'KR', label: 'Novela Coreana (KR)' },
    { id: 'CN', label: 'Novela China (CN)' },
]

const STATUS_OPTIONS = [
    { id: '', label: 'Todos los Estados' },
    { id: 'RELEASING', label: 'En publicación' },
    { id: 'FINISHED', label: 'Finalizado' },
    { id: 'HIATUS', label: 'En pausa' },
    { id: 'NOT_YET_RELEASED', label: 'Próximamente' },
]

const ORDERING_OPTIONS = [
    { id: 'rank', label: 'Ranking Unificado' },
    { id: '-score', label: 'Puntuación (Mayor)' },
    { id: 'score', label: 'Puntuación (Menor)' },
    { id: '-popularity', label: 'Popularidad' },
    { id: '-trending', label: 'En Tendencia' },
    { id: '-favourites', label: 'Más Favoritos' },
    { id: '-start_year', label: 'Año (Recientes)' },
    { id: 'start_year', label: 'Año (Ascendente)' },
    { id: 'title', label: 'Título (A–Z)' },
]

const OFFICIAL_READING_PLATFORMS: OfficialReadingPlatform[] = [
    {
        id: 'Manga Plus',
        label: 'MANGA Plus',
        short: 'M+',
        color: '#DC2626',
        icon: 'https://www.google.com/s2/favicons?domain=mangaplus.shueisha.co.jp&sz=64',
    },
    {
        id: 'WEBTOON',
        label: 'WEBTOON',
        short: 'WT',
        color: '#00D564',
        icon: 'https://s4.anilist.co/file/anilistcdn/link/icon/133-1BfKAmrcsMqf.png',
    },
    {
        id: 'Tapas',
        label: 'Tapas',
        short: 'TP',
        color: '#FFCC00',
        icon: 'https://s4.anilist.co/file/anilistcdn/link/icon/75-RqhaL2l9Eya2.png',
        forNovel: true,
    },
    {
        id: 'Tappytoon',
        label: 'Tappytoon',
        short: 'TT',
        color: '#EC4899',
        icon: 'https://s4.anilist.co/file/anilistcdn/link/icon/77-q4vdqY6Drdgc.png',
    },
    {
        id: 'VIZ',
        label: 'VIZ Media',
        short: 'VZ',
        color: '#EF4444',
        icon: 'https://s4.anilist.co/file/anilistcdn/link/icon/132-y2oVrTTVnFCB.png',
    },
    {
        id: 'BookWalker',
        label: 'BookWalker',
        short: 'BW',
        color: '#3B82F6',
        icon: 'https://www.google.com/s2/favicons?domain=global.bookwalker.jp&sz=64',
        forNovel: true,
    },
    {
        id: 'J-Novel Club',
        label: 'J-Novel Club',
        short: 'JN',
        color: '#0EA5E9',
        icon: 'https://s4.anilist.co/file/anilistcdn/link/icon/105-QcCvV0iWCrt7.png',
        forNovel: true,
    },
    {
        id: 'Yen Press',
        label: 'Yen Press',
        short: 'YP',
        color: '#8B5CF6',
        icon: 'https://s4.anilist.co/file/anilistcdn/link/icon/183-l4ZkVEmBY5Af.png',
        forNovel: true,
    },
    {
        id: 'Kodansha',
        label: 'Kodansha / K MANGA',
        short: 'KD',
        color: '#38BDF8',
        icon: 'https://s4.anilist.co/file/anilistcdn/link/icon/182-58tlR0enOnty.png',
        forNovel: true,
    },
    {
        id: 'Bilibili Comics',
        label: 'Bilibili Comics',
        short: 'BB',
        color: '#00A1D6',
        icon: 'https://s4.anilist.co/file/anilistcdn/link/icon/45-6JAD1SYYCHI2.png',
    },
    {
        id: 'Manta',
        label: 'Manta',
        short: 'MN',
        color: '#A855F7',
        icon: 'https://s4.anilist.co/file/anilistcdn/link/icon/80-msJcCZaulAv8.png',
    },
]

const FALLBACK_GENRES = [
    'Action',
    'Adventure',
    'Comedy',
    'Drama',
    'Ecchi',
    'Fantasy',
    'Horror',
    'Mahou Shoujo',
    'Mecha',
    'Music',
    'Mystery',
    'Psychological',
    'Romance',
    'Sci-Fi',
    'Slice of Life',
    'Sports',
    'Supernatural',
    'Thriller',
]

const PAGE_SIZE = 50

export const MangaCatalog: React.FC<MangaCatalogProps> = ({
    mode = 'manga',
    initialMangaId = null,
    initialPage = 1,
    initialSearch = '',
    onConsumeInitialSearch,
    onSelectAnime,
}) => {
    const isNovel = mode === 'novel'
    const { acento } = useThemeAccent()
    const { isAuthenticated } = useAuth()

    const [selectedMangaId, setSelectedMangaId] = useState<number | null>(initialMangaId)
    const [selectedMangaPreview, setSelectedMangaPreview] = useState<ApiMangaData | null>(null)

    // --- Filtros (Mismo sistema que AnimeCatalog) ---
    const [searchInput, setSearchInput] = useState(initialSearch)
    const [submittedSearch, setSubmittedSearch] = useState(initialSearch)
    const [author, setAuthor] = useState('')
    const [authorInput, setAuthorInput] = useState('')
    const [authorDropdownOpen, setAuthorDropdownOpen] = useState(false)
    const [authorSuggestions, setAuthorSuggestions] = useState<MangaAuthorTaxonomyItem[]>([])
    const [authorLoading, setAuthorLoading] = useState(false)
    const [authorHighlightIdx, setAuthorHighlightIdx] = useState(-1)
    const authorDropdownRef = useRef<HTMLDivElement | null>(null)
    const initialUrlTags = useMemo(() => {
        if (typeof window === 'undefined') return [] as string[]
        try {
            const params = new URLSearchParams(window.location.search)
            const raw = params.get('tags') || params.get('genre') || ''
            return raw.split(',').map((t) => t.trim()).filter(Boolean)
        } catch {
            return [] as string[]
        }
    }, [])

    const [selectedTerms, setSelectedTerms] = useState<string[]>(initialUrlTags)
    const [formato, setFormato] = useState('')
    const [novelOrigin, setNovelOrigin] = useState('')
    const [status, setStatus] = useState('')
    const [year, setYear] = useState('')
    const [minScore, setMinScore] = useState('')
    const [maxScore, setMaxScore] = useState('')
    const [ordering, setOrdering] = useState('rank')

    // Toggles rápidos + plataformas oficiales de lectura
    const [noSequels, setNoSequels] = useState(false)
    const [notInMyList, setNotInMyList] = useState(false)
    const [selectedPlatforms, setSelectedPlatforms] = useState<string[]>([])

    // Popover multi-taxonomía (Géneros + Media Tags de AniList)
    const [taxDropdownOpen, setTaxDropdownOpen] = useState(false)
    const [taxSearch, setTaxSearch] = useState('')
    const [taxCategoryTab, setTaxCategoryTab] = useState<TaxonomyTabId>('all')
    const taxDropdownRef = useRef<HTMLDivElement | null>(null)

    // Paginación sincronizada con input editable y tira dinámica
    const [page, setPage] = useState(() => Math.max(1, initialPage || 1))
    const [pageInputStr, setPageInputStr] = useState(() => String(Math.max(1, initialPage || 1)))
    const prevModeRef = useRef(mode)
    const bottomPaginationRef = useRef<HTMLDivElement | null>(null)
    const [maxPageSlots, setMaxPageSlots] = useState<number>(11)

    const [myMangaIds, setMyMangaIds] = useState<Set<number>>(new Set())
    const [myMangaMap, setMyMangaMap] = useState<Map<number, UserMangaEntryItem>>(new Map())
    const [addedMangaId, setAddedMangaId] = useState<number | null>(null)

    // Menú rápido inline de incorporación / edición (auto-guardado al cambiar estado, progreso o nota)
    const [quickMenuMangaId, setQuickMenuMangaId] = useState<number | null>(null)
    const [quickStatus, setQuickStatus] = useState<EstadoListaManga>('pendiente')
    const [quickProgress, setQuickProgress] = useState<string>('0')
    const [quickScore, setQuickScore] = useState<string>('')
    const [quickSaving, setQuickSaving] = useState(false)
    const quickMenuCardRef = useRef<HTMLElement | null>(null)

    useEffect(() => {
        if (quickMenuMangaId === null) return
        const handleOutside = (ev: MouseEvent) => {
            if (quickMenuCardRef.current && !quickMenuCardRef.current.contains(ev.target as Node)) {
                setQuickMenuMangaId(null)
            }
        }
        const handleEsc = (ev: KeyboardEvent) => {
            if (ev.key === 'Escape') setQuickMenuMangaId(null)
        }
        document.addEventListener('mousedown', handleOutside)
        document.addEventListener('keydown', handleEsc)
        return () => {
            document.removeEventListener('mousedown', handleOutside)
            document.removeEventListener('keydown', handleEsc)
        }
    }, [quickMenuMangaId])

    useEffect(() => {
        setSelectedMangaId(initialMangaId)
    }, [initialMangaId])

    useEffect(() => {
        const nextInitial = Math.max(1, initialPage || 1)
        setPage((prev) => (prev === nextInitial ? prev : nextInitial))
    }, [initialPage])

    useEffect(() => {
        setPageInputStr(String(page))
        if (!selectedMangaId && typeof window !== 'undefined') {
            const prefix = isNovel ? '/novelas' : '/mangas'
            const cur = window.location.pathname
            if (cur === prefix || cur.startsWith(`${prefix}/`)) {
                const target = `${prefix}/${page}`
                if (cur !== target) {
                    navigate(target, { replace: true })
                }
            }
        }
    }, [page, isNovel, selectedMangaId])

    // Al cambiar entre modo Manga y Novelas Ligeras (no en montaje inicial), limpiar filtros y volver a página 1
    useEffect(() => {
        if (prevModeRef.current === mode) return
        prevModeRef.current = mode
        setFormato('')
        setNovelOrigin('')
        setAuthor('')
        setAuthorInput('')
        setAuthorDropdownOpen(false)
        setAuthorSuggestions([])
        setSelectedPlatforms([])
        setPage(1)
    }, [mode])

    useEffect(() => {
        if (initialSearch) {
            setSearchInput(initialSearch)
            setSubmittedSearch(initialSearch)
            setPage(1)
            onConsumeInitialSearch?.()
        }
    }, [initialSearch, onConsumeInitialSearch])

    useEffect(() => {
        const handleClickOutside = (ev: MouseEvent) => {
            if (taxDropdownRef.current && !taxDropdownRef.current.contains(ev.target as Node)) {
                setTaxDropdownOpen(false)
            }
            if (authorDropdownRef.current && !authorDropdownRef.current.contains(ev.target as Node)) {
                setAuthorDropdownOpen(false)
            }
        }
        if (taxDropdownOpen || authorDropdownOpen) {
            document.addEventListener('mousedown', handleClickOutside)
        }
        return () => document.removeEventListener('mousedown', handleClickOutside)
    }, [taxDropdownOpen, authorDropdownOpen])

    useEffect(() => {
        if (!isAuthenticated) {
            setMyMangaIds(new Set())
            setMyMangaMap(new Map())
            return
        }
        let active = true
        fetchMyMangaList()
            .then((res) => {
                if (!active) return
                const ids = new Set<number>()
                const map = new Map<number, UserMangaEntryItem>()
                res.entries.forEach((e) => {
                    if (e.manga_id) {
                        ids.add(Number(e.manga_id))
                        map.set(Number(e.manga_id), e)
                    }
                    if (e.anilist_id) {
                        ids.add(Number(e.anilist_id))
                        map.set(Number(e.anilist_id), e)
                    }
                })
                setMyMangaIds(ids)
                setMyMangaMap(map)
            })
            .catch(() => {})
        return () => {
            active = false
        }
    }, [isAuthenticated])

    const { data: taxonomies } = useMangaTaxonomiesQuery(isNovel ? 'NOVEL' : 'MANGA')

    const cleanTaxonomyToken = (raw: string): string =>
        raw.replace(/^[\["'\s]+|[\]"'\s]+$/g, '').trim()

    const allTaxonomyOptions = useMemo(() => {
        const map = new Map<string, { name: string; category: string; count: number }>()

        const addOption = (rawName: string, category: string, count: number) => {
            const cleanName = cleanTaxonomyToken(rawName)
            if (!cleanName) return
            const key = cleanName.toLowerCase()
            const existing = map.get(key)
            if (existing) {
                existing.count = Math.max(existing.count, count > 0 ? count : 0)
                if (category === 'Genre') existing.category = 'Genre'
            } else {
                map.set(key, {
                    name: cleanName,
                    category: category || 'Theme',
                    count: count > 0 ? count : 0,
                })
            }
        }

        const baseGenres = taxonomies?.genres?.length ? taxonomies.genres : FALLBACK_GENRES
        for (const g of baseGenres) {
            addOption(g, 'Genre', 0)
        }
        for (const gs of taxonomies?.genres_structured || []) {
            addOption(gs.name, 'Genre', gs.count)
        }
        for (const t of taxonomies?.tags || []) {
            addOption(t.name, t.category || 'Theme', t.count)
        }

        return Array.from(map.values()).sort((a, b) => {
            if (a.category === 'Genre' && b.category !== 'Genre') return -1
            if (a.category !== 'Genre' && b.category === 'Genre') return 1
            return b.count - a.count || a.name.localeCompare(b.name)
        })
    }, [taxonomies])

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
        setPage(1)
    }

    const togglePlatform = (platformId: string) => {
        setSelectedPlatforms((prev) =>
            prev.includes(platformId) ? prev.filter((id) => id !== platformId) : [...prev, platformId]
        )
        setPage(1)
    }

    const yearsList = useMemo(() => {
        if (taxonomies?.years && taxonomies.years.length > 0) return taxonomies.years
        const arr: number[] = []
        for (let y = 2026; y >= 1970; y--) arr.push(y)
        return arr
    }, [taxonomies?.years])

    const authorsList = useMemo(() => taxonomies?.authors || [], [taxonomies?.authors])

    // Autocompletado en tiempo real de autores (Manga/Manhwa/Manhua o Novelas Ligeras)
    useEffect(() => {
        if (!authorDropdownOpen) return

        const trimmed = authorInput.trim()
        const formatoScope = isNovel ? 'NOVEL' : 'MANGA'

        // Filtrado local instantáneo mientras llega la respuesta completa del backend
        if (!trimmed) {
            setAuthorSuggestions(authorsList.slice(0, 15))
        } else {
            const qLow = trimmed.toLowerCase()
            const localFiltered = authorsList
                .filter((a) => a.name.toLowerCase().includes(qLow))
                .slice(0, 15)
            if (localFiltered.length > 0) {
                setAuthorSuggestions(localFiltered)
            }
        }

        const controller = new AbortController()
        const timer = window.setTimeout(() => {
            setAuthorLoading(true)
            fetchMangaAuthors({
                q: trimmed,
                formato: formatoScope,
                limit: 15,
                signal: controller.signal,
            })
                .then((res) => {
                    if (!controller.signal.aborted) {
                        setAuthorSuggestions(res)
                        setAuthorHighlightIdx(-1)
                    }
                })
                .catch(() => {})
                .finally(() => {
                    if (!controller.signal.aborted) setAuthorLoading(false)
                })
        }, trimmed ? 160 : 0)

        return () => {
            window.clearTimeout(timer)
            controller.abort()
        }
    }, [authorInput, authorDropdownOpen, isNovel, authorsList])

    const visiblePlatforms = useMemo(
        () =>
            isNovel
                ? OFFICIAL_READING_PLATFORMS.filter((p) => p.forNovel)
                : OFFICIAL_READING_PLATFORMS,
        [isNovel]
    )

    const effectiveFormato = isNovel ? 'NOVEL' : formato
    const queryParams = useMemo(
        () => ({
            q: submittedSearch.trim() || undefined,
            author: author || undefined,
            tags: selectedTerms.length > 0 ? selectedTerms.join(',') : undefined,
            formato: effectiveFormato || undefined,
            country: isNovel && novelOrigin ? novelOrigin : undefined,
            status: status || undefined,
            year: year || undefined,
            min_score: minScore.trim() !== '' ? minScore.trim().replace(',', '.') : undefined,
            max_score: maxScore.trim() !== '' ? maxScore.trim().replace(',', '.') : undefined,
            streaming: selectedPlatforms.length > 0 ? selectedPlatforms.join(',') : undefined,
            no_sequels: noSequels ? true : undefined,
            not_in_my_list: isAuthenticated && notInMyList ? true : undefined,
            exclude_ids:
                isAuthenticated && notInMyList && myMangaIds.size > 0
                    ? Array.from(myMangaIds).slice(0, 120).join(',')
                    : undefined,
            ordering,
            page,
            page_size: PAGE_SIZE,
        }),
        [
            submittedSearch,
            author,
            selectedTerms,
            effectiveFormato,
            isNovel,
            novelOrigin,
            status,
            year,
            minScore,
            maxScore,
            selectedPlatforms,
            noSequels,
            isAuthenticated,
            notInMyList,
            myMangaIds,
            ordering,
            page,
        ]
    )

    const { data, isLoading, isFetching, isError } = useMangaCatalogQuery(queryParams)
    const mangas = data?.results || []
    const totalCount = data?.count || 0
    const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE))

    useEffect(() => {
        const updateSlots = () => {
            const width = bottomPaginationRef.current?.clientWidth || window.innerWidth
            const availableForPages = Math.max(200, width - 370)
            const calculated = Math.floor(availableForPages / 46)
            setMaxPageSlots(Math.max(5, Math.min(15, calculated)))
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

    const paginationItems = useMemo((): Array<number | 'ellipsis-start' | 'ellipsis-end'> => {
        if (totalPages <= maxPageSlots) {
            return Array.from({ length: totalPages }, (_, i) => i + 1)
        }
        const slots = Math.max(5, maxPageSlots)
        const nearStartThreshold = slots - 2
        if (page <= nearStartThreshold - 1) {
            const items: Array<number | 'ellipsis-start' | 'ellipsis-end'> = []
            for (let p = 1; p <= nearStartThreshold; p++) items.push(p)
            items.push('ellipsis-end', totalPages)
            return items
        }
        const nearEndCount = slots - 2
        if (page >= totalPages - nearEndCount + 2) {
            const items: Array<number | 'ellipsis-start' | 'ellipsis-end'> = [1, 'ellipsis-start']
            for (let p = totalPages - nearEndCount + 1; p <= totalPages; p++) items.push(p)
            return items
        }
        const windowSize = Math.max(3, slots - 4)
        const halfLeft = Math.floor((windowSize - 1) / 2)
        const halfRight = windowSize - 1 - halfLeft
        const startPage = Math.max(2, page - halfLeft)
        const endPage = Math.min(totalPages - 1, page + halfRight)
        const items: Array<number | 'ellipsis-start' | 'ellipsis-end'> = [1, 'ellipsis-start']
        for (let p = startPage; p <= endPage; p++) items.push(p)
        items.push('ellipsis-end', totalPages)
        return items
    }, [page, totalPages, maxPageSlots])

    const hasActiveFilters = Boolean(
        submittedSearch ||
            author ||
            selectedTerms.length > 0 ||
            formato ||
            novelOrigin ||
            status ||
            year ||
            minScore ||
            maxScore ||
            selectedPlatforms.length > 0 ||
            noSequels ||
            (isAuthenticated && notInMyList) ||
            ordering !== 'rank'
    )

    const handleSearchSubmit = (e: React.FormEvent) => {
        e.preventDefault()
        setSubmittedSearch(searchInput.trim())
        setPage(1)
    }

    const handleClearFilters = () => {
        setSearchInput('')
        setSubmittedSearch('')
        setAuthor('')
        setAuthorInput('')
        setAuthorDropdownOpen(false)
        setSelectedTerms([])
        setFormato('')
        setNovelOrigin('')
        setStatus('')
        setYear('')
        setMinScore('')
        setMaxScore('')
        setSelectedPlatforms([])
        setNoSequels(false)
        setNotInMyList(false)
        setOrdering('rank')
        setPage(1)
    }

    const commitPageInput = (raw: string) => {
        const parsed = parseInt(raw.trim(), 10)
        if (!Number.isNaN(parsed)) {
            const clamped = Math.max(1, Math.min(totalPages, parsed))
            setPage(clamped)
            setPageInputStr(String(clamped))
            window.scrollTo({ top: 0, behavior: 'smooth' })
        } else {
            setPageInputStr(String(page))
        }
    }

    const openMangaDetail = (manga: ApiMangaData) => {
        const targetId = manga.anilist_id || manga.id || 0
        setSelectedMangaPreview(manga)
        setSelectedMangaId(targetId)
        navigate(isNovel ? `/novela/${targetId}` : `/manga/${targetId}`)
        window.scrollTo({ top: 0, behavior: 'smooth' })
    }

    const getExistingMangaEntry = (manga: ApiMangaData): UserMangaEntryItem | undefined => {
        if (manga.anilist_id && myMangaMap.has(Number(manga.anilist_id))) {
            return myMangaMap.get(Number(manga.anilist_id))
        }
        if (manga.id && myMangaMap.has(Number(manga.id))) {
            return myMangaMap.get(Number(manga.id))
        }
        return undefined
    }

    const syncLocalMangaEntry = (manga: ApiMangaData, entry: UserMangaEntryItem | null) => {
        setMyMangaIds((prev) => {
            const next = new Set(prev)
            if (entry) {
                if (manga.id) next.add(Number(manga.id))
                if (manga.anilist_id) next.add(Number(manga.anilist_id))
            } else {
                if (manga.id) next.delete(Number(manga.id))
                if (manga.anilist_id) next.delete(Number(manga.anilist_id))
            }
            return next
        })
        setMyMangaMap((prev) => {
            const next = new Map(prev)
            if (entry) {
                if (manga.id) next.set(Number(manga.id), entry)
                if (manga.anilist_id) next.set(Number(manga.anilist_id), entry)
            } else {
                if (manga.id) next.delete(Number(manga.id))
                if (manga.anilist_id) next.delete(Number(manga.anilist_id))
            }
            return next
        })
    }

    const handleOpenQuickMenu = (manga: ApiMangaData, e?: React.MouseEvent) => {
        if (e) e.stopPropagation()
        if (!isAuthenticated) {
            const dialog = document.getElementById('loginDialog') as HTMLDialogElement | null
            dialog?.showModal()
            return
        }
        const keyId = manga.anilist_id || manga.id || 0
        if (quickMenuMangaId === keyId) {
            setQuickMenuMangaId(null)
            return
        }
        const existing = getExistingMangaEntry(manga)
        const itemIsNovel = isNovel || String(manga.format || '').toUpperCase() === 'NOVEL'
        if (existing) {
            setQuickStatus(existing.status)
            setQuickProgress(String(itemIsNovel ? existing.volumes_read ?? 0 : existing.chapters_read ?? 0))
            setQuickScore(existing.score !== null && existing.score !== undefined ? String(existing.score) : '')
        } else {
            const defaultStatus: EstadoListaManga =
                String(manga.status || '').toUpperCase() === 'NOT_YET_RELEASED' ? 'esperando' : 'pendiente'
            setQuickStatus(defaultStatus)
            setQuickProgress('0')
            setQuickScore('')
        }
        setQuickMenuMangaId(keyId)
    }

    const persistQuickManga = async (
        manga: ApiMangaData,
        next: { status: EstadoListaManga; progress: number; score: number | null }
    ) => {
        const keyId = manga.anilist_id || manga.id || 0
        const itemIsNovel = isNovel || String(manga.format || '').toUpperCase() === 'NOVEL'
        const existing = getExistingMangaEntry(manga)
        const safeProg = Math.max(0, next.progress)

        setQuickSaving(true)
        try {
            let saved: UserMangaEntryItem
            if (existing) {
                saved = await updateMyMangaEntry(existing.id, {
                    status: next.status,
                    score: next.score,
                    ...(itemIsNovel ? { volumes_read: safeProg } : { chapters_read: safeProg }),
                })
            } else {
                saved = await upsertMyMangaEntry({
                    manga_id: manga.id,
                    anilist_id: manga.anilist_id,
                    status: next.status,
                    score: next.score,
                    ...(itemIsNovel ? { volumes_read: safeProg } : { chapters_read: safeProg }),
                })
            }
            syncLocalMangaEntry(manga, saved)
            setAddedMangaId(keyId)
            setTimeout(() => setAddedMangaId((prev) => (prev === keyId ? null : prev)), 1800)
        } catch (err) {
            console.error('Error al guardar obra en Mi Lista:', err)
        } finally {
            setQuickSaving(false)
        }
    }

    const handleQuickMangaStatusChange = (manga: ApiMangaData, nextVal: string) => {
        if (nextVal === 'eliminar') {
            const existing = getExistingMangaEntry(manga)
            if (!existing) {
                setQuickMenuMangaId(null)
                return
            }
            setQuickSaving(true)
            deleteMyMangaEntry(existing.id)
                .then(() => {
                    syncLocalMangaEntry(manga, null)
                })
                .catch((err) => console.error('Error al quitar obra de Mi Lista:', err))
                .finally(() => {
                    setQuickSaving(false)
                    setQuickMenuMangaId(null)
                })
            return
        }
        const nextStatus = nextVal as EstadoListaManga
        const itemIsNovel = isNovel || String(manga.format || '').toUpperCase() === 'NOVEL'
        const knownMax = itemIsNovel
            ? manga.volumes && manga.volumes > 0
                ? manga.volumes
                : null
            : manga.chapters && manga.chapters > 0
              ? manga.chapters
              : manga.latest_chapter_num && manga.latest_chapter_num > 0
                ? Math.floor(manga.latest_chapter_num)
                : null
        const nextProg =
            nextStatus === 'leido' && knownMax
                ? knownMax
                : parseInt(quickProgress || '0', 10) || 0
        setQuickStatus(nextStatus)
        if (nextStatus === 'leido' && knownMax) {
            setQuickProgress(String(knownMax))
        }
        const parsedScore = quickScore === '' ? null : Number(quickScore)
        void persistQuickManga(manga, { status: nextStatus, progress: nextProg, score: parsedScore })
    }

    const handleQuickMangaScoreChange = (manga: ApiMangaData, nextVal: string) => {
        setQuickScore(nextVal)
        const parsedScore = nextVal === '' ? null : Number(nextVal)
        const parsedProg = parseInt(quickProgress || '0', 10) || 0
        void persistQuickManga(manga, { status: quickStatus, progress: parsedProg, score: parsedScore })
    }

    const handleQuickMangaProgressCommit = (
        manga: ApiMangaData,
        nextProg: number,
        nextStatusOverride?: EstadoListaManga
    ) => {
        const finalStatus = nextStatusOverride ?? quickStatus
        const parsedScore = quickScore === '' ? null : Number(quickScore)
        void persistQuickManga(manga, { status: finalStatus, progress: nextProg, score: parsedScore })
    }

    if (selectedMangaId) {
        const listPath = '/catalogo/1'
        const detailPrefix = isNovel ? '/novela' : '/manga'
        const fallbackBack = isNovel ? `/novelas/${Math.max(1, page)}` : `/mangas/${Math.max(1, page)}`
        const returnOrigin = getReturnOrigin(fallbackBack)
        return (
            <MangaProfileView
                mangaId={selectedMangaId}
                initialManga={selectedMangaPreview}
                backLabel={returnOrigin.backLabel}
                sectionLabel={returnOrigin.sectionLabel}
                onBack={() => {
                    setSelectedMangaId(null)
                    setSelectedMangaPreview(null)
                    navigate(returnOrigin.path)
                }}
                onSelectManga={(nextId, nextPreview) => {
                    setSelectedMangaId(nextId)
                    setSelectedMangaPreview(nextPreview || null)
                    navigate(`${detailPrefix}/${nextId}`)
                    window.scrollTo({ top: 0, behavior: 'smooth' })
                }}
                onSelectAnime={onSelectAnime}
                onFilterByGenreOrTag={(term) => {
                    setSelectedMangaId(null)
                    setSelectedMangaPreview(null)
                    setSelectedTerms([cleanTaxonomyToken(term)])
                    setPage(1)
                    navigate(listPath)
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
                {/* ---------- Caja de Filtros de Catálogo (Mismo sistema que AnimeCatalog) ---------- */}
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
                                    placeholder={
                                        isNovel
                                            ? 'Buscar novela ligera, título en inglés, autor...'
                                            : 'Buscar manga, manhwa, manhua, título en inglés, autor...'
                                    }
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

                    {/* Grilla Horizontal de 7 Columnas (Idéntica a AnimeCatalog) */}
                    <div className="cat-filter-grid">
                        {/* 1. AUTOR / CREADOR (input con autocompletado en tiempo real) */}
                        <div className="cat-filter-col position-relative" ref={authorDropdownRef}>
                            <label className="cat-filter-label">AUTOR</label>
                            <div className={`cat-author-box ${authorDropdownOpen ? 'open' : ''}`}>
                                <input
                                    type="text"
                                    className="cat-author-input"
                                    placeholder={isNovel ? 'Buscar autor de novela...' : 'Buscar autor...'}
                                    value={authorInput}
                                    onFocus={() => setAuthorDropdownOpen(true)}
                                    onChange={(e) => {
                                        const val = e.target.value
                                        setAuthorInput(val)
                                        setAuthorDropdownOpen(true)
                                        setAuthorHighlightIdx(-1)
                                        if (!val.trim() && author) {
                                            setAuthor('')
                                            setPage(1)
                                        }
                                    }}
                                    onKeyDown={(e) => {
                                        if (e.key === 'ArrowDown') {
                                            e.preventDefault()
                                            setAuthorDropdownOpen(true)
                                            setAuthorHighlightIdx((prev) =>
                                                authorSuggestions.length > 0
                                                    ? (prev + 1) % authorSuggestions.length
                                                    : -1
                                            )
                                        } else if (e.key === 'ArrowUp') {
                                            e.preventDefault()
                                            setAuthorHighlightIdx((prev) =>
                                                authorSuggestions.length > 0
                                                    ? (prev <= 0 ? authorSuggestions.length - 1 : prev - 1)
                                                    : -1
                                            )
                                        } else if (e.key === 'Enter') {
                                            e.preventDefault()
                                            if (
                                                authorHighlightIdx >= 0 &&
                                                authorSuggestions[authorHighlightIdx]
                                            ) {
                                                const picked = authorSuggestions[authorHighlightIdx].name
                                                setAuthorInput(picked)
                                                setAuthor(picked)
                                                setPage(1)
                                                setAuthorDropdownOpen(false)
                                            } else {
                                                const trimmed = authorInput.trim()
                                                setAuthor(trimmed)
                                                setPage(1)
                                                setAuthorDropdownOpen(false)
                                            }
                                        } else if (e.key === 'Escape') {
                                            setAuthorDropdownOpen(false)
                                        }
                                    }}
                                    autoComplete="off"
                                    aria-label="Filtrar por autor"
                                    aria-expanded={authorDropdownOpen}
                                    aria-autocomplete="list"
                                />
                                {(authorInput || author) && (
                                    <button
                                        type="button"
                                        className="cat-author-clear-btn"
                                        title="Limpiar autor"
                                        aria-label="Limpiar autor"
                                        onClick={() => {
                                            setAuthorInput('')
                                            setAuthor('')
                                            setPage(1)
                                            setAuthorDropdownOpen(false)
                                        }}
                                    >
                                        <X size={13} />
                                    </button>
                                )}
                            </div>

                            {authorDropdownOpen && (
                                <div className="cat-author-popover" role="listbox">
                                    {authorLoading && authorSuggestions.length === 0 ? (
                                        <div className="cat-author-empty">
                                            <Loader2 size={13} className="spin me-1" />
                                            Buscando autores...
                                        </div>
                                    ) : authorSuggestions.length === 0 ? (
                                        <div className="cat-author-empty">
                                            {authorInput.trim() ? (
                                                <button
                                                    type="button"
                                                    className="cat-author-option w-100"
                                                    onClick={() => {
                                                        setAuthor(authorInput.trim())
                                                        setPage(1)
                                                        setAuthorDropdownOpen(false)
                                                    }}
                                                >
                                                    <span className="text-truncate">
                                                        Filtrar por &ldquo;{authorInput.trim()}&rdquo;
                                                    </span>
                                                </button>
                                            ) : (
                                                <span>Sin autores disponibles</span>
                                            )}
                                        </div>
                                    ) : (
                                        <>
                                            {authorSuggestions.map((a, idx) => {
                                                const isSel =
                                                    author.toLowerCase() === a.name.toLowerCase()
                                                const isHi = idx === authorHighlightIdx
                                                return (
                                                    <button
                                                        key={a.name}
                                                        type="button"
                                                        role="option"
                                                        aria-selected={isSel}
                                                        className={`cat-author-option ${isSel ? 'selected' : ''} ${isHi ? 'highlighted' : ''}`}
                                                        onMouseEnter={() => setAuthorHighlightIdx(idx)}
                                                        onClick={() => {
                                                            setAuthorInput(a.name)
                                                            setAuthor(a.name)
                                                            setPage(1)
                                                            setAuthorDropdownOpen(false)
                                                        }}
                                                    >
                                                        <span className="cat-author-option-name">
                                                            {isSel && <Check size={12} className="flex-shrink-0" />}
                                                            <span className="text-truncate">{a.name}</span>
                                                        </span>
                                                        {a.count > 0 && (
                                                            <span className="cat-author-count">{a.count}</span>
                                                        )}
                                                    </button>
                                                )
                                            })}
                                        </>
                                    )}
                                </div>
                            )}
                        </div>

                        {/* 2. GÉNEROS Y TAGS (Selector Multi-Taxonomía con Intersección AND) */}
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
                                                    setPage(1)
                                                }}
                                                className="btn btn-link p-0 text-secondary text-decoration-none"
                                                style={{ fontSize: '0.72rem' }}
                                            >
                                                Limpiar ({selectedTerms.length})
                                            </button>
                                        )}
                                    </div>

                                    <div className="position-relative mb-2">
                                        <Search
                                            size={13}
                                            className="position-absolute text-secondary"
                                            style={{ left: 10, top: '50%', transform: 'translateY(-50%)' }}
                                        />
                                        <input
                                            type="text"
                                            placeholder="Buscar género o tag (ej: Isekai, Regression, Dungeon, Villainess, Seinen)..."
                                            value={taxSearch}
                                            onChange={(e) => setTaxSearch(e.target.value)}
                                            className="cat-search-control py-1.5"
                                            style={{ paddingLeft: '2rem', fontSize: '0.78rem' }}
                                        />
                                    </div>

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

                                    <div className="cat-tax-list">
                                        {filteredTaxonomyOptions.length === 0 ? (
                                            <div className="small text-secondary py-2">
                                                No se encontraron etiquetas que coincidan con "{taxSearch}".
                                            </div>
                                        ) : (
                                            filteredTaxonomyOptions.slice(0, 140).map((opt) => {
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
                                                            <span className="cat-tax-option-count">{opt.count}</span>
                                                        )}
                                                    </button>
                                                )
                                            })
                                        )}
                                    </div>
                                </div>
                            )}
                        </div>

                        {/* 3. ESTADO DE PUBLICACIÓN */}
                        <div className="cat-filter-col">
                            <label className="cat-filter-label">ESTADO</label>
                            <select
                                className="cat-select"
                                value={status}
                                onChange={(e) => {
                                    setStatus(e.target.value)
                                    setPage(1)
                                }}
                            >
                                {STATUS_OPTIONS.map((s) => (
                                    <option key={s.id || 'all'} value={s.id}>
                                        {s.label}
                                    </option>
                                ))}
                            </select>
                        </div>

                        {/* 4. AÑO */}
                        <div className="cat-filter-col">
                            <label className="cat-filter-label">AÑO</label>
                            <select
                                className="cat-select"
                                value={year}
                                onChange={(e) => {
                                    setYear(e.target.value)
                                    setPage(1)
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

                        {/* 5. RANGO DE NOTA NUMÉRICO (Mín – Máx, idéntico a AnimeCatalog) */}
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
                                            setPage(1)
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
                                <span className="cat-score-range-sep" aria-hidden="true">
                                    –
                                </span>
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
                                            setPage(1)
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

                        {/* 6. FORMATO / ORIGEN (presente tanto en Manga como en Novelas Ligeras) */}
                        <div className="cat-filter-col">
                            <label className="cat-filter-label">{isNovel ? 'ORIGEN' : 'FORMATO'}</label>
                            {isNovel ? (
                                <select
                                    className="cat-select"
                                    value={novelOrigin}
                                    onChange={(e) => {
                                        setNovelOrigin(e.target.value)
                                        setPage(1)
                                    }}
                                >
                                    {NOVEL_ORIGIN_OPTIONS.map((o) => (
                                        <option key={o.id || 'all'} value={o.id}>
                                            {o.label}
                                        </option>
                                    ))}
                                </select>
                            ) : (
                                <select
                                    className="cat-select"
                                    value={formato}
                                    onChange={(e) => {
                                        setFormato(e.target.value)
                                        setPage(1)
                                    }}
                                >
                                    {MANGA_TYPE_OPTIONS.map((f) => (
                                        <option key={f.id || 'all'} value={f.id}>
                                            {f.label}
                                        </option>
                                    ))}
                                </select>
                            )}
                        </div>

                        {/* 7. ORDENAR POR */}
                        <div className="cat-filter-col">
                            <label className="cat-filter-label">ORDENAR POR</label>
                            <select
                                className="cat-select"
                                value={ordering}
                                onChange={(e) => {
                                    setOrdering(e.target.value)
                                    setPage(1)
                                }}
                            >
                                {ORDERING_OPTIONS.map((o) => (
                                    <option key={o.id} value={o.id}>
                                        {o.label}
                                    </option>
                                ))}
                            </select>
                        </div>
                    </div>

                    {/* Chips activos de Géneros y Taxonomías seleccionadas (Intersección AND) */}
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

                    {/* Fila inferior combinada: Filtros Rápidos (izquierda) + Plataformas Oficiales (derecha) */}
                    <div className="cat-quick-and-streaming-row">
                        <div className="d-flex align-items-center flex-wrap gap-2">
                            <span className="small text-secondary fw-semibold me-1" style={{ fontSize: '0.72rem' }}>
                                Filtros rápidos:
                            </span>

                            {isNovel
                                ? [
                                      { id: 'JP', label: 'Japón (JP)' },
                                      { id: 'KR', label: 'Corea (KR)' },
                                      { id: 'CN', label: 'China (CN)' },
                                  ].map((chip) => (
                                      <button
                                          key={chip.id}
                                          type="button"
                                          onClick={() => {
                                              setNovelOrigin((prev) => (prev === chip.id ? '' : chip.id))
                                              setPage(1)
                                          }}
                                          className={`cat-toggle-chip ${novelOrigin === chip.id ? 'active' : ''}`}
                                      >
                                          <span>{chip.label}</span>
                                      </button>
                                  ))
                                : [
                                      { id: 'MANGA', label: 'Manga (JP)' },
                                      { id: 'MANHWA', label: 'Manhwa (KR)' },
                                      { id: 'MANHUA', label: 'Manhua (CN)' },
                                      { id: 'PORNHWA', label: '🔞 Pornhwa (+18)' },
                                  ].map((chip) => (
                                      <button
                                          key={chip.id}
                                          type="button"
                                          onClick={() => {
                                              setFormato((prev) => (prev === chip.id ? '' : chip.id))
                                              setPage(1)
                                          }}
                                          className={`cat-toggle-chip ${formato === chip.id ? 'active' : ''}`}
                                      >
                                          <span>{chip.label}</span>
                                      </button>
                                  ))}

                            <button
                                type="button"
                                onClick={() => {
                                    setStatus((prev) => (prev === 'RELEASING' ? '' : 'RELEASING'))
                                    setPage(1)
                                }}
                                className={`cat-toggle-chip ${status === 'RELEASING' ? 'active' : ''}`}
                            >
                                <span>En publicación</span>
                            </button>

                            <button
                                type="button"
                                onClick={() => {
                                    setNoSequels((prev) => !prev)
                                    setPage(1)
                                }}
                                className={`cat-toggle-chip ${noSequels ? 'active' : ''}`}
                            >
                                <span>No secuelas</span>
                            </button>

                            {isAuthenticated && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        setNotInMyList((prev) => !prev)
                                        setPage(1)
                                    }}
                                    className={`cat-toggle-chip ${notInMyList ? 'active' : ''}`}
                                >
                                    <span>No en mi lista</span>
                                </button>
                            )}

                            {hasActiveFilters && (
                                <button
                                    type="button"
                                    onClick={handleClearFilters}
                                    className="btn btn-link text-secondary text-decoration-none p-0 ms-2 small"
                                    style={{ fontSize: '0.74rem' }}
                                >
                                    ✕ Limpiar filtros
                                </button>
                            )}
                        </div>

                        <div className="cat-streaming-inline-group">
                            <span className="small text-secondary fw-semibold me-1" style={{ fontSize: '0.72rem' }}>
                                Disponible en:
                            </span>
                            <div className="cat-streaming-icons-row">
                                {visiblePlatforms.map((platform) => {
                                    const isActive = selectedPlatforms.includes(platform.id)
                                    return (
                                        <button
                                            key={platform.id}
                                            type="button"
                                            onClick={() => togglePlatform(platform.id)}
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
                </div>

                {/* ---------- Conteo y Paginación Rápida Superior ---------- */}
                <div className="d-flex justify-content-between align-items-center my-3">
                    <span className="small text-secondary" style={{ fontSize: '0.8rem' }}>
                        Mostrando <strong className="text-white">{mangas.length}</strong> de{' '}
                        <strong className="text-white">{totalCount}</strong>{' '}
                        {isNovel ? 'novelas ligeras clasificadas' : 'obras clasificadas'}
                    </span>

                    {totalPages > 1 && (
                        <div className="d-flex align-items-center gap-2">
                            <button
                                type="button"
                                disabled={page <= 1 || isFetching}
                                onClick={() => setPage((p) => Math.max(1, p - 1))}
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
                                    onChange={(e) => setPageInputStr(e.target.value.replace(/[^\d]/g, ''))}
                                    onFocus={(e) => e.currentTarget.select()}
                                    onBlur={() => commitPageInput(pageInputStr)}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                            e.preventDefault()
                                            commitPageInput(pageInputStr)
                                            e.currentTarget.blur()
                                        } else if (e.key === 'Escape') {
                                            setPageInputStr(String(page))
                                            e.currentTarget.blur()
                                        }
                                    }}
                                    className="cat-top-page-input font-mono"
                                    style={{
                                        width: `${Math.max(34, String(pageInputStr || page).length * 9 + 18)}px`,
                                    }}
                                />
                                <span className="cat-top-page-sep">/</span>
                                <span className="cat-top-page-total">{totalPages}</span>
                            </div>
                            <button
                                type="button"
                                disabled={page >= totalPages || isFetching}
                                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                                className="cat-nav-btn"
                                title="Página siguiente"
                            >
                                <ChevronRight size={13} />
                            </button>
                        </div>
                    )}
                </div>

                <div className="cat-divider mb-4" />

                {/* ---------- Grilla Adaptativa Óptima (5 columnas en desktop, idéntica a AnimeCatalog) ---------- */}
                {isLoading ? (
                    <div className="text-center py-5">
                        <Loader2
                            size={32}
                            className="text-secondary mb-3"
                            style={{ animation: 'spin 1s linear infinite' }}
                        />
                        <p className="small text-secondary">
                            {isNovel
                                ? 'Cargando novelas ligeras clasificadas...'
                                : 'Cargando catálogo de manga clasificado...'}
                        </p>
                    </div>
                ) : isError ? (
                    <div
                        className="p-5 text-center rounded-4"
                        style={{ background: 'var(--cat-surface)', border: '1px dashed var(--cat-border)' }}
                    >
                        <p className="text-danger mb-2 small">
                            Hubo un problema al cargar el catálogo.
                        </p>
                        <button type="button" onClick={handleClearFilters} className="cat-btn-search py-1.5 px-3">
                            Restablecer Filtros
                        </button>
                    </div>
                ) : mangas.length === 0 ? (
                    <div
                        className="p-5 text-center rounded-4"
                        style={{ background: 'var(--cat-surface)', border: '1px dashed var(--cat-border)' }}
                    >
                        <BookOpen size={32} className="text-secondary mb-2 opacity-50" />
                        <h3 className="h6 fw-bold text-white mb-1">
                            No se encontraron obras con la combinación de filtros seleccionada
                        </h3>
                        <p className="small mb-3 text-secondary">
                            Prueba quitando alguna etiqueta de la intersección o relajando el rango de nota.
                        </p>
                        <button type="button" onClick={handleClearFilters} className="cat-btn-search py-1.5 px-3">
                            Limpiar todos los filtros
                        </button>
                    </div>
                ) : (
                    <div className="cat-grid">
                        {mangas.map((manga) => {
                            const keyId = manga.anilist_id || manga.id || 0
                            const inMyList = myMangaIds.has(keyId) || (manga.id ? myMangaIds.has(manga.id) : false)
                            const justAdded = addedMangaId === keyId
                            const firstAuthor = manga.authors_data?.[0]?.name
                            const displayTitle = getMangaDisplayTitle(manga)
                            const topRightBadge = manga.start_year
                                ? `${manga.subtype_display} · ${manga.start_year}`
                                : manga.subtype_display

                            const targetDetailId = manga.anilist_id || manga.id
                            const itemIsNovel = mode === 'novel' || (manga.format || '').toUpperCase() === 'NOVEL'
                            const detailHref = itemIsNovel
                                ? `/novela/${targetDetailId}`
                                : `/manga/${targetDetailId}`

                            const isQuickOpen = quickMenuMangaId === keyId
                            const itemOngoing =
                                String(manga.status || '').toUpperCase() === 'RELEASING' ||
                                String(manga.status || '').toUpperCase() === 'HIATUS'
                            const totalUnits = itemIsNovel
                                ? manga.volumes && manga.volumes > 0
                                    ? manga.volumes
                                    : null
                                : manga.chapters && manga.chapters > 0
                                  ? manga.chapters
                                  : manga.latest_chapter_num && manga.latest_chapter_num > 0
                                    ? Math.floor(manga.latest_chapter_num)
                                    : null
                            const totalUnitsLabel = totalUnits
                                ? itemOngoing && (itemIsNovel || !manga.chapters)
                                    ? `${totalUnits}+`
                                    : String(totalUnits)
                                : '?'
                            const quickProgNum = Math.max(0, parseInt(quickProgress || '0', 10) || 0)
                            const quickPct = totalUnits ? Math.min(100, Math.round((quickProgNum / totalUnits) * 100)) : 0

                            return (
                                <article
                                    key={keyId}
                                    ref={isQuickOpen ? quickMenuCardRef : undefined}
                                    className={`cat-anime-card ${isQuickOpen ? 'is-quick-open' : ''}`}
                                >
                                    <a
                                        href={detailHref}
                                        className="cat-poster-wrapper text-decoration-none d-block"
                                        onClick={(e) => handleSpaLinkClick(e, () => openMangaDetail(manga))}
                                        title={`Ver perfil completo de ${displayTitle}`}
                                    >
                                        <img
                                            src={manga.image_url}
                                            alt={displayTitle}
                                            loading="lazy"
                                            className="cat-poster-img"
                                        />

                                        {manga.rank && manga.rank > 0 && (
                                            <div
                                                className="cat-rank-badge"
                                                title={`Puesto #${manga.rank} en el Ranking Unificado`}
                                            >
                                                <Award size={10} className="text-warning" />
                                                <span>#{manga.rank}</span>
                                            </div>
                                        )}

                                        <div className="cat-season-badge">{topRightBadge}</div>

                                        <div className="cat-score-badge">
                                            <Star size={11} fill="currentColor" />
                                            <span>{manga.score ? Number(manga.score).toFixed(2) : 'N/A'}</span>
                                        </div>
                                    </a>

                                    <div className="cat-card-body">
                                        <div>
                                            <a
                                                href={detailHref}
                                                onClick={(e) => handleSpaLinkClick(e, () => openMangaDetail(manga))}
                                                className="cat-card-title text-decoration-none d-block"
                                                title={displayTitle}
                                            >
                                                {displayTitle}
                                            </a>

                                            <div className="cat-card-studio">
                                                <PenTool size={11} className="text-secondary shrink-0" />
                                                <span>{firstAuthor || manga.status_display}</span>
                                            </div>
                                        </div>

                                        <div className="cat-card-actions">
                                            <button
                                                type="button"
                                                onClick={(e) => handleOpenQuickMenu(manga, e)}
                                                className={`cat-btn-add flex-grow-1 ${inMyList ? 'in-list' : ''}`}
                                                title={
                                                    inMyList
                                                        ? 'Editar estado, progreso o nota en Mi Lista'
                                                        : 'Añadir a Mi Lista'
                                                }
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
                                        </div>
                                    </div>

                                    {/* Menú rápido inline con auto-guardado al cambiar estado, progreso o nota */}
                                    {isQuickOpen && (
                                        <div
                                            className="cat-quick-add-sheet"
                                            onClick={(e) => e.stopPropagation()}
                                        >
                                            <div className="cat-quick-add-header">
                                                <span className="cat-quick-add-title" title={displayTitle}>
                                                    {displayTitle}
                                                </span>
                                                <button
                                                    type="button"
                                                    className="cat-quick-add-close"
                                                    onClick={() => setQuickMenuMangaId(null)}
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
                                                        onChange={(e) => handleQuickMangaStatusChange(manga, e.target.value)}
                                                    >
                                                        <option value="leyendo">🟢 Leyendo</option>
                                                        <option value="leido">🔵 Leído</option>
                                                        <option value="pendiente">⚪ Pendiente</option>
                                                        <option value="esperando">⏳ Esperando</option>
                                                        <option value="dropeado">🔴 Dropeado</option>
                                                        {inMyList && <option value="eliminar">🗑️ Quitar de Mi Lista</option>}
                                                    </select>
                                                </div>

                                                <div className="anime-mylist-field">
                                                    <div className="d-flex align-items-center justify-content-between">
                                                        <label className="anime-mylist-label mb-0">
                                                            {itemIsNovel ? 'Volúmenes' : 'Capítulos'}
                                                        </label>
                                                        {totalUnits !== null && (
                                                            <span className="anime-mylist-pct">{quickPct}%</span>
                                                        )}
                                                    </div>
                                                    <div className="anime-mylist-stepper cat-quick-stepper">
                                                        <button
                                                            type="button"
                                                            className="anime-mylist-step-btn"
                                                            disabled={quickProgNum <= 0}
                                                            onClick={() => {
                                                                const nextP = Math.max(0, quickProgNum - 1)
                                                                setQuickProgress(String(nextP))
                                                                handleQuickMangaProgressCommit(manga, nextP)
                                                            }}
                                                            aria-label={itemIsNovel ? 'Restar volumen' : 'Restar capítulo'}
                                                        >
                                                            −
                                                        </button>
                                                        <div className="anime-mylist-ep-center">
                                                            <input
                                                                type="text"
                                                                inputMode="numeric"
                                                                pattern="[0-9]*"
                                                                value={quickProgress}
                                                                onChange={(e) =>
                                                                    setQuickProgress(e.target.value.replace(/[^0-9]/g, ''))
                                                                }
                                                                onBlur={() =>
                                                                    handleQuickMangaProgressCommit(
                                                                        manga,
                                                                        parseInt(quickProgress || '0', 10) || 0
                                                                    )
                                                                }
                                                                onKeyDown={(e) => {
                                                                    if (e.key === 'Enter') {
                                                                        handleQuickMangaProgressCommit(
                                                                            manga,
                                                                            parseInt(quickProgress || '0', 10) || 0
                                                                        )
                                                                        e.currentTarget.blur()
                                                                    }
                                                                }}
                                                                className="anime-mylist-ep-input"
                                                            />
                                                            <span className="anime-mylist-ep-total">
                                                                / {totalUnitsLabel}
                                                            </span>
                                                        </div>
                                                        <button
                                                            type="button"
                                                            className="anime-mylist-step-btn is-plus"
                                                            onClick={() => {
                                                                const nextP = quickProgNum + 1
                                                                setQuickProgress(String(nextP))
                                                                let nextSt: EstadoListaManga = quickStatus
                                                                if (totalUnits && !itemOngoing && nextP >= totalUnits) {
                                                                    nextSt = 'leido'
                                                                    setQuickStatus('leido')
                                                                } else if (quickStatus === 'pendiente') {
                                                                    nextSt = 'leyendo'
                                                                    setQuickStatus('leyendo')
                                                                }
                                                                handleQuickMangaProgressCommit(manga, nextP, nextSt)
                                                            }}
                                                            aria-label={itemIsNovel ? 'Sumar volumen' : 'Sumar capítulo'}
                                                        >
                                                            +
                                                        </button>
                                                    </div>
                                                    {totalUnits !== null && (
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
                                                        onChange={(e) => handleQuickMangaScoreChange(manga, e.target.value)}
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
                                                        setQuickMenuMangaId(null)
                                                    } else {
                                                        const parsedProg = parseInt(quickProgress || '0', 10) || 0
                                                        const parsedScore = quickScore === '' ? null : Number(quickScore)
                                                        void persistQuickManga(manga, {
                                                            status: quickStatus,
                                                            progress: parsedProg,
                                                            score: parsedScore,
                                                        }).then(() => setQuickMenuMangaId(null))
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

                {/* ---------- Paginación Inferior Dinámica Numerada (Idéntica a AnimeCatalog) ---------- */}
                {totalPages > 1 && (
                    <div
                        ref={bottomPaginationRef}
                        className="cat-bottom-pagination-bar py-4 mt-3 border-top border-dark"
                    >
                        <button
                            type="button"
                            disabled={page <= 1 || isFetching}
                            onClick={() => {
                                setPage((p) => Math.max(1, p - 1))
                                window.scrollTo({ top: 0, behavior: 'smooth' })
                            }}
                            className="cat-page-Step-btn"
                        >
                            <ChevronLeft size={15} />
                            <span className="d-none d-sm-inline">Página Anterior</span>
                        </button>

                        <div className="cat-bottom-pages-strip">
                            {paginationItems.map((item) => {
                                if (item === 'ellipsis-start' || item === 'ellipsis-end') {
                                    return (
                                        <span key={item} className="cat-page-ellipsis" aria-hidden="true">
                                            …
                                        </span>
                                    )
                                }

                                const isCurrent = item === page
                                if (isCurrent) {
                                    return (
                                        <div
                                            key={`current-${item}`}
                                            className="cat-page-current-input-wrap"
                                            title={`Página actual (${page} de ${totalPages}). Escribe un número y presiona Enter para ir`}
                                        >
                                            <input
                                                type="text"
                                                inputMode="numeric"
                                                aria-label={`Página actual, ${page} de ${totalPages}`}
                                                value={pageInputStr}
                                                onChange={(e) => {
                                                    setPageInputStr(e.target.value.replace(/[^\d]/g, ''))
                                                }}
                                                onFocus={(e) => e.currentTarget.select()}
                                                onBlur={() => commitPageInput(pageInputStr)}
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Enter') {
                                                        e.preventDefault()
                                                        commitPageInput(pageInputStr)
                                                        e.currentTarget.blur()
                                                    } else if (e.key === 'Escape') {
                                                        setPageInputStr(String(page))
                                                        e.currentTarget.blur()
                                                    }
                                                }}
                                                className="cat-page-current-input font-mono"
                                                style={{
                                                    width: `${Math.max(40, String(pageInputStr || page).length * 10 + 22)}px`,
                                                }}
                                            />
                                        </div>
                                    )
                                }

                                return (
                                    <button
                                        key={item}
                                        type="button"
                                        disabled={isFetching}
                                        onClick={() => {
                                            setPage(item)
                                            window.scrollTo({ top: 0, behavior: 'smooth' })
                                        }}
                                        className="cat-page-num-btn font-mono"
                                        title={`Ir a la página ${item}`}
                                    >
                                        {item}
                                    </button>
                                )
                            })}
                        </div>

                        <button
                            type="button"
                            disabled={page >= totalPages || isFetching}
                            onClick={() => {
                                setPage((p) => Math.min(totalPages, p + 1))
                                window.scrollTo({ top: 0, behavior: 'smooth' })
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
