import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
    ArrowRight,
    BookOpen,
    Check,
    Film,
    Loader2,
    PenTool,
    Plus,
    Search,
    Star,
    X,
} from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { useMyList } from '../hooks/useMyList'
import { useMyMangaList } from '../hooks/useMyMangaList'
import { fetchCatalogAnimes } from '../services/catalogApi'
import {
    fetchCatalogMangas,
    searchMangaStaff,
    type ApiMangaData,
    type StaffSearchItem,
} from '../services/mangaApi'
import type { ApiAnimeData } from '../services/userListApi'
import { resolveMediaUrl } from '../utils/mediaUrl'
import { navigate } from '../utils/navigation'
import './navbar-search.css'

interface NavbarSearchProps {
    onSelectAnime?: (malId: number) => void
    onSelectManga?: (anilistId: number) => void
    onSelectStaff?: (staffId: number) => void
    onSearchSubmit?: (query: string) => void
    onMangaSearchSubmit?: (query: string) => void
}

type UnifiedSearchItem =
    | { kind: 'anime'; data: ApiAnimeData }
    | { kind: 'manga'; data: ApiMangaData }
    | { kind: 'staff'; data: StaffSearchItem }

const FALLBACK_THUMB =
    "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 2 3'%3E%3Crect width='2' height='3' fill='%23181920'/%3E%3Ctext x='1' y='1.7' font-size='0.8' text-anchor='middle' fill='%2371717a'%3E%E2%98%85%3C/text%3E%3C/svg%3E"

export const NavbarSearch: React.FC<NavbarSearchProps> = ({
    onSelectAnime,
    onSelectManga,
    onSelectStaff,
    onSearchSubmit,
    onMangaSearchSubmit,
}) => {
    const { isAuthenticated } = useAuth()
    const { filas: animeFilas, actualizar: actualizarAnime } = useMyList()
    const { entriesByAnilistId: mangaMap, incrementarCapitulo } = useMyMangaList()

    const [query, setQuery] = useState('')
    const [animeResults, setAnimeResults] = useState<ApiAnimeData[]>([])
    const [mangaResults, setMangaResults] = useState<ApiMangaData[]>([])
    const [staffResults, setStaffResults] = useState<StaffSearchItem[]>([])
    const [isLoading, setIsLoading] = useState(false)
    const [isOpen, setIsOpen] = useState(false)
    const [selectedIndex, setSelectedIndex] = useState<number>(-1)
    const [bumpedKey, setBumpedKey] = useState<string | null>(null)

    const inputRef = useRef<HTMLInputElement | null>(null)
    const containerRef = useRef<HTMLDivElement | null>(null)

    const animeEntryMap = useMemo(() => {
        const m = new Map<number, (typeof animeFilas)[number]>()
        for (const f of animeFilas) m.set(Number(f.malId), f)
        return m
    }, [animeFilas])

    const flatItems = useMemo<UnifiedSearchItem[]>(() => {
        const list: UnifiedSearchItem[] = []
        for (const a of animeResults) list.push({ kind: 'anime', data: a })
        for (const m of mangaResults) list.push({ kind: 'manga', data: m })
        for (const s of staffResults) list.push({ kind: 'staff', data: s })
        return list
    }, [animeResults, mangaResults, staffResults])

    // Atajo global Ctrl+K / Cmd+K desde cualquier vista
    useEffect(() => {
        const handleGlobalShortcut = (e: KeyboardEvent) => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
                e.preventDefault()
                setIsOpen(true)
                inputRef.current?.focus()
                inputRef.current?.select()
            }
        }
        window.addEventListener('keydown', handleGlobalShortcut)
        return () => window.removeEventListener('keydown', handleGlobalShortcut)
    }, [])

    // Click outside para cerrar el dropdown
    useEffect(() => {
        const handleClickOutside = (ev: MouseEvent) => {
            if (containerRef.current && !containerRef.current.contains(ev.target as Node)) {
                setIsOpen(false)
            }
        }
        document.addEventListener('mousedown', handleClickOutside)
        return () => document.removeEventListener('mousedown', handleClickOutside)
    }, [])

    // Búsqueda paralela con debounce (Anime + Manga/Novelas + Mangakas/Staff)
    useEffect(() => {
        const cleanQuery = query.trim()
        if (cleanQuery.length < 2) {
            setAnimeResults([])
            setMangaResults([])
            setStaffResults([])
            setIsLoading(false)
            return
        }

        let cancelled = false
        setIsLoading(true)
        const timer = window.setTimeout(async () => {
            try {
                const [animesRes, mangasRes, staffRes] = await Promise.all([
                    fetchCatalogAnimes({ q: cleanQuery, page_size: 4 }).catch(() => ({ results: [] })),
                    fetchCatalogMangas({ q: cleanQuery, page_size: 4 }).catch(() => ({ results: [] })),
                    searchMangaStaff(cleanQuery, 3).catch(() => []),
                ])
                if (cancelled) return
                setAnimeResults(animesRes.results || [])
                setMangaResults(mangasRes.results || [])
                setStaffResults(staffRes || [])
                setIsOpen(true)
                setSelectedIndex(-1)
            } finally {
                if (!cancelled) setIsLoading(false)
            }
        }, 230)

        return () => {
            cancelled = true
            window.clearTimeout(timer)
        }
    }, [query])

    const closeSearch = () => {
        setIsOpen(false)
        setQuery('')
    }

    const handleSelectUnified = (item: UnifiedSearchItem) => {
        if (item.kind === 'anime') {
            if (onSelectAnime) onSelectAnime(item.data.mal_id)
            else navigate(`/anime/${item.data.mal_id}`)
        } else if (item.kind === 'manga') {
            if (onSelectManga) onSelectManga(item.data.anilist_id)
            else navigate(`/manga/${item.data.anilist_id}`)
        } else {
            if (onSelectStaff) onSelectStaff(item.data.id)
            else navigate(`/staff/${item.data.id}`)
        }
        closeSearch()
    }

    const handleSubmitAnimeCatalog = (searchQuery: string) => {
        const trimmed = searchQuery.trim()
        if (!trimmed) return
        onSearchSubmit?.(trimmed)
        closeSearch()
    }

    const handleSubmitMangaCatalog = (searchQuery: string) => {
        const trimmed = searchQuery.trim()
        if (!trimmed) return
        if (onMangaSearchSubmit) onMangaSearchSubmit(trimmed)
        else navigate('/mangas/1')
        closeSearch()
    }

    const handleQuickIncrementAnime = async (anime: ApiAnimeData, e: React.MouseEvent) => {
        e.stopPropagation()
        const entry = animeEntryMap.get(anime.mal_id)
        if (!entry) return
        const maxEps = anime.episodes || entry.anime.episodes || 9999
        const nextEp = Math.min(maxEps, (entry.episodiosVistos || 0) + 1)
        const done = Boolean(anime.episodes && nextEp >= anime.episodes)
        await actualizarAnime(anime.mal_id, {
            episodiosVistos: nextEp,
            estado: done ? 'visto' : entry.estado === 'pendiente' ? 'viendo' : entry.estado,
        })
        const key = `anime-${anime.mal_id}`
        setBumpedKey(key)
        window.setTimeout(() => setBumpedKey((prev) => (prev === key ? null : prev)), 1400)
    }

    const handleQuickIncrementManga = async (manga: ApiMangaData, e: React.MouseEvent) => {
        e.stopPropagation()
        await incrementarCapitulo(manga.anilist_id, 1)
        const key = `manga-${manga.anilist_id}`
        setBumpedKey(key)
        window.setTimeout(() => setBumpedKey((prev) => (prev === key ? null : prev)), 1400)
    }

    const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (!isOpen && e.key === 'ArrowDown' && flatItems.length > 0) {
            setIsOpen(true)
            return
        }

        if (e.key === 'ArrowDown') {
            if (flatItems.length === 0) return
            e.preventDefault()
            setSelectedIndex((prev) => (prev < flatItems.length - 1 ? prev + 1 : 0))
        } else if (e.key === 'ArrowUp') {
            if (flatItems.length === 0) return
            e.preventDefault()
            setSelectedIndex((prev) => (prev > 0 ? prev - 1 : flatItems.length - 1))
        } else if (e.key === 'Enter') {
            e.preventDefault()
            if (selectedIndex >= 0 && selectedIndex < flatItems.length) {
                handleSelectUnified(flatItems[selectedIndex])
            } else if (animeResults.length === 0 && mangaResults.length > 0) {
                handleSubmitMangaCatalog(query)
            } else {
                handleSubmitAnimeCatalog(query)
            }
        } else if (e.key === 'Escape') {
            setIsOpen(false)
            inputRef.current?.blur()
        }
    }

    const animeOffset = 0
    const mangaOffset = animeResults.length
    const staffOffset = animeResults.length + mangaResults.length

    return (
        <div className="navbar-search-wrapper" ref={containerRef}>
            <div className={`navbar-search-input-box ${isOpen ? 'is-focused' : ''}`}>
                <Search size={14} className="navbar-search-icon" />

                <input
                    ref={inputRef}
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onFocus={() => setIsOpen(true)}
                    onKeyDown={handleKeyDown}
                    placeholder="Buscar anime, manga, novela o mangaka..."
                    className="navbar-search-input"
                    aria-label="Buscador global de anime, manga y autores (Ctrl+K)"
                />

                {isLoading ? (
                    <Loader2 size={13} className="text-secondary animate-spin flex-shrink-0" />
                ) : query ? (
                    <button
                        type="button"
                        onClick={() => {
                            setQuery('')
                            setAnimeResults([])
                            setMangaResults([])
                            setStaffResults([])
                            inputRef.current?.focus()
                        }}
                        className="navbar-search-clear-btn"
                        title="Limpiar búsqueda"
                    >
                        <X size={13} />
                    </button>
                ) : (
                    <span
                        className="navbar-search-shortcut d-none d-md-inline-flex"
                        title="Atajo global de búsqueda rápida (Ctrl+K / Cmd+K)"
                    >
                        Ctrl K
                    </span>
                )}
            </div>

            {isOpen && (
                <div className="navbar-search-dropdown">
                    <div className="navbar-search-dropdown-header">
                        <span>Búsqueda Global Animigos</span>
                        <span>
                            {query.trim().length < 2
                                ? '↑↓ Navegar · Esc Cerrar'
                                : `${flatItems.length} coincidencias`}
                        </span>
                    </div>

                    {query.trim().length < 2 ? (
                        <div className="navbar-search-empty py-3">
                            Escribe al menos 2 letras para buscar en paralelo{' '}
                            <strong className="text-white">Animes</strong>,{' '}
                            <strong className="text-white">Manga / Novelas</strong> y{' '}
                            <strong className="text-white">Mangakas / Staff</strong>.
                        </div>
                    ) : flatItems.length === 0 && !isLoading ? (
                        <div className="navbar-search-empty">
                            No se encontraron resultados para “{query}”.
                            <div className="d-flex justify-content-center gap-2 mt-2">
                                <button
                                    type="button"
                                    onClick={() => handleSubmitAnimeCatalog(query)}
                                    className="btn btn-sm btn-outline-secondary py-1 px-2.5"
                                    style={{ fontSize: '0.72rem' }}
                                >
                                    Catálogo Anime
                                </button>
                                <button
                                    type="button"
                                    onClick={() => handleSubmitMangaCatalog(query)}
                                    className="btn btn-sm btn-outline-secondary py-1 px-2.5"
                                    style={{ fontSize: '0.72rem' }}
                                >
                                    Área de Manga
                                </button>
                            </div>
                        </div>
                    ) : (
                        <>
                            <div className="navbar-search-dropdown-list">
                                {/* Grupo 1: Animes */}
                                {animeResults.length > 0 && (
                                    <>
                                        <div className="navbar-search-group-label">
                                            <Film size={11} />
                                            <span>Animes ({animeResults.length})</span>
                                        </div>
                                        {animeResults.map((anime, i) => {
                                            const globalIdx = animeOffset + i
                                            const isSelected = globalIdx === selectedIndex
                                            const myAnime = isAuthenticated
                                                ? animeEntryMap.get(anime.mal_id)
                                                : undefined
                                            const bumped = bumpedKey === `anime-${anime.mal_id}`

                                            return (
                                                <div
                                                    key={`anime-${anime.mal_id}`}
                                                    role="button"
                                                    tabIndex={0}
                                                    className={`navbar-search-item ${isSelected ? 'is-selected' : ''}`}
                                                    onClick={() =>
                                                        handleSelectUnified({ kind: 'anime', data: anime })
                                                    }
                                                    onMouseEnter={() => setSelectedIndex(globalIdx)}
                                                >
                                                    <img
                                                        src={
                                                            anime.image_url
                                                                ? resolveMediaUrl(anime.image_url)
                                                                : FALLBACK_THUMB
                                                        }
                                                        alt={anime.title}
                                                        className="navbar-search-thumb"
                                                        loading="lazy"
                                                        onError={(e) => {
                                                            if (e.currentTarget.src !== FALLBACK_THUMB) {
                                                                e.currentTarget.src = FALLBACK_THUMB
                                                            }
                                                        }}
                                                    />

                                                    <div className="navbar-search-item-info">
                                                        <div className="navbar-search-item-title">
                                                            {anime.title}
                                                        </div>
                                                        <div className="navbar-search-item-meta">
                                                            {anime.score && Number(anime.score) > 0 ? (
                                                                <span className="navbar-search-badge-score">
                                                                    <Star size={10} fill="currentColor" />
                                                                    {Number(anime.score).toFixed(2)}
                                                                </span>
                                                            ) : null}
                                                            {anime.type && (
                                                                <span className="navbar-search-badge-type">
                                                                    {anime.type}
                                                                </span>
                                                            )}
                                                            {anime.season_year ? (
                                                                <span>{anime.season_year}</span>
                                                            ) : null}
                                                            {myAnime && (
                                                                <span className="text-info">
                                                                    · Ep {myAnime.episodiosVistos}/
                                                                    {anime.episodes || '?'}
                                                                </span>
                                                            )}
                                                        </div>
                                                    </div>

                                                    {myAnime && (
                                                        <button
                                                            type="button"
                                                            className="navbar-search-quick-step"
                                                            onClick={(e) =>
                                                                void handleQuickIncrementAnime(anime, e)
                                                            }
                                                            title={`Sumar 1 episodio visto a ${anime.title}`}
                                                        >
                                                            {bumped ? (
                                                                <>
                                                                    <Check size={11} />
                                                                    <span>Ep {myAnime.episodiosVistos}</span>
                                                                </>
                                                            ) : (
                                                                <>
                                                                    <Plus size={11} />
                                                                    <span>1 ep</span>
                                                                </>
                                                            )}
                                                        </button>
                                                    )}
                                                </div>
                                            )
                                        })}
                                    </>
                                )}

                                {/* Grupo 2: Manga y Novelas Ligeras */}
                                {mangaResults.length > 0 && (
                                    <>
                                        <div className="navbar-search-group-label">
                                            <BookOpen size={11} />
                                            <span>Manga / Novelas ({mangaResults.length})</span>
                                        </div>
                                        {mangaResults.map((manga, i) => {
                                            const globalIdx = mangaOffset + i
                                            const isSelected = globalIdx === selectedIndex
                                            const myManga = isAuthenticated
                                                ? mangaMap.get(manga.anilist_id)
                                                : undefined
                                            const bumped = bumpedKey === `manga-${manga.anilist_id}`

                                            return (
                                                <div
                                                    key={`manga-${manga.anilist_id}`}
                                                    role="button"
                                                    tabIndex={0}
                                                    className={`navbar-search-item ${isSelected ? 'is-selected' : ''}`}
                                                    onClick={() =>
                                                        handleSelectUnified({ kind: 'manga', data: manga })
                                                    }
                                                    onMouseEnter={() => setSelectedIndex(globalIdx)}
                                                >
                                                    <img
                                                        src={manga.image_url || FALLBACK_THUMB}
                                                        alt={manga.title}
                                                        className="navbar-search-thumb"
                                                        loading="lazy"
                                                        onError={(e) => {
                                                            if (e.currentTarget.src !== FALLBACK_THUMB) {
                                                                e.currentTarget.src = FALLBACK_THUMB
                                                            }
                                                        }}
                                                    />

                                                    <div className="navbar-search-item-info">
                                                        <div className="navbar-search-item-title">
                                                            {manga.title}
                                                        </div>
                                                        <div className="navbar-search-item-meta">
                                                            {manga.score && Number(manga.score) > 0 ? (
                                                                <span className="navbar-search-badge-score">
                                                                    <Star size={10} fill="currentColor" />
                                                                    {Number(manga.score).toFixed(2)}
                                                                </span>
                                                            ) : null}
                                                            <span className="navbar-search-badge-type">
                                                                {manga.subtype_display}
                                                            </span>
                                                            {manga.start_year ? (
                                                                <span>{manga.start_year}</span>
                                                            ) : null}
                                                            {myManga && (
                                                                <span className="text-info">
                                                                    · Cap {myManga.chapters_read}/
                                                                    {manga.chapters || '?'}
                                                                </span>
                                                            )}
                                                        </div>
                                                    </div>

                                                    {myManga && (
                                                        <button
                                                            type="button"
                                                            className="navbar-search-quick-step"
                                                            onClick={(e) =>
                                                                void handleQuickIncrementManga(manga, e)
                                                            }
                                                            title={`Sumar 1 capítulo leído a ${manga.title}`}
                                                        >
                                                            {bumped ? (
                                                                <>
                                                                    <Check size={11} />
                                                                    <span>Cap {myManga.chapters_read}</span>
                                                                </>
                                                            ) : (
                                                                <>
                                                                    <Plus size={11} />
                                                                    <span>1 cap</span>
                                                                </>
                                                            )}
                                                        </button>
                                                    )}
                                                </div>
                                            )
                                        })}
                                    </>
                                )}

                                {/* Grupo 3: Mangakas / Staff */}
                                {staffResults.length > 0 && (
                                    <>
                                        <div className="navbar-search-group-label">
                                            <PenTool size={11} />
                                            <span>Mangakas / Staff ({staffResults.length})</span>
                                        </div>
                                        {staffResults.map((person, i) => {
                                            const globalIdx = staffOffset + i
                                            const isSelected = globalIdx === selectedIndex
                                            return (
                                                <button
                                                    key={`staff-${person.id}`}
                                                    type="button"
                                                    className={`navbar-search-item ${isSelected ? 'is-selected' : ''}`}
                                                    onClick={() =>
                                                        handleSelectUnified({ kind: 'staff', data: person })
                                                    }
                                                    onMouseEnter={() => setSelectedIndex(globalIdx)}
                                                >
                                                    <img
                                                        src={person.image_url || FALLBACK_THUMB}
                                                        alt={person.name}
                                                        className="navbar-search-thumb"
                                                        loading="lazy"
                                                        onError={(e) => {
                                                            if (e.currentTarget.src !== FALLBACK_THUMB) {
                                                                e.currentTarget.src = FALLBACK_THUMB
                                                            }
                                                        }}
                                                    />
                                                    <div className="navbar-search-item-info">
                                                        <div className="navbar-search-item-title">
                                                            {person.name}
                                                        </div>
                                                        <div className="navbar-search-item-meta">
                                                            <span className="navbar-search-badge-type">
                                                                {person.role_display}
                                                            </span>
                                                            {person.native_name && (
                                                                <span>{person.native_name}</span>
                                                            )}
                                                        </div>
                                                    </div>
                                                </button>
                                            )
                                        })}
                                    </>
                                )}
                            </div>

                            <div className="navbar-search-dropdown-footer">
                                <div className="d-flex align-items-center gap-3">
                                    <button
                                        type="button"
                                        className="navbar-search-view-all-btn"
                                        onClick={() => handleSubmitAnimeCatalog(query)}
                                    >
                                        <span>Animes</span>
                                        <ArrowRight size={12} />
                                    </button>
                                    <button
                                        type="button"
                                        className="navbar-search-view-all-btn"
                                        onClick={() => handleSubmitMangaCatalog(query)}
                                    >
                                        <span>Manga y Novelas</span>
                                        <ArrowRight size={12} />
                                    </button>
                                </div>
                                <span
                                    className="text-secondary small font-mono"
                                    style={{ fontSize: '0.66rem' }}
                                >
                                    ↵ Enter
                                </span>
                            </div>
                        </>
                    )}
                </div>
            )}
        </div>
    )
}
