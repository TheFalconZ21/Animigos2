import React, { useState, useEffect, useRef, useMemo } from 'react'
import { Search, X, Star, ArrowRight, Loader2, Tv, BookOpen } from 'lucide-react'
import { fetchCatalogAnimes } from '../services/catalogApi'
import { fetchCatalogMangas, getMangaDisplayTitle, type ApiMangaData } from '../services/mangaApi'
import type { ApiAnimeData } from '../services/userListApi'
import { resolveMediaUrl } from '../utils/mediaUrl'
import './navbar-search.css'

interface NavbarSearchProps {
    onSelectAnime?: (malId: number) => void
    onSelectManga?: (mangaId: number, isNovel?: boolean) => void
    onSearchSubmit?: (query: string) => void
}

type SearchOption =
    | { kind: 'anime'; key: string; data: ApiAnimeData }
    | { kind: 'manga'; key: string; data: ApiMangaData; isNovel: boolean }

export const NavbarSearch: React.FC<NavbarSearchProps> = ({
    onSelectAnime,
    onSelectManga,
    onSearchSubmit,
}) => {
    const [query, setQuery] = useState('')
    const [animeResults, setAnimeResults] = useState<ApiAnimeData[]>([])
    const [mangaResults, setMangaResults] = useState<ApiMangaData[]>([])
    const [isLoading, setIsLoading] = useState(false)
    const [isOpen, setIsOpen] = useState(false)
    const [selectedIndex, setSelectedIndex] = useState<number>(-1)

    const inputRef = useRef<HTMLInputElement | null>(null)
    const containerRef = useRef<HTMLDivElement | null>(null)

    const flatOptions = useMemo<SearchOption[]>(() => {
        const out: SearchOption[] = []
        for (const a of animeResults) {
            out.push({ kind: 'anime', key: `anime-${a.mal_id}`, data: a })
        }
        for (const m of mangaResults) {
            const isNovel = (m.format || '').toUpperCase() === 'NOVEL'
            out.push({
                kind: 'manga',
                key: `manga-${m.anilist_id || m.id}`,
                data: m,
                isNovel,
            })
        }
        return out
    }, [animeResults, mangaResults])

    // Atajo global Ctrl+K / Cmd+K para enfocar el buscador desde cualquier vista
    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
                e.preventDefault()
                inputRef.current?.focus()
                inputRef.current?.select()
            }
        }
        window.addEventListener('keydown', handleKeyDown)
        return () => window.removeEventListener('keydown', handleKeyDown)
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

    // Búsqueda dual en paralelo (Anime + Manga/Manhwa/Manhua/Novelas) con debounce
    useEffect(() => {
        const cleanQuery = query.trim()
        if (cleanQuery.length < 2) {
            setAnimeResults([])
            setMangaResults([])
            setIsLoading(false)
            setIsOpen(false)
            return
        }

        let cancelled = false
        setIsLoading(true)
        const timer = setTimeout(async () => {
            try {
                const [animesRes, mangasRes] = await Promise.allSettled([
                    fetchCatalogAnimes({ q: cleanQuery, page_size: 5 }),
                    fetchCatalogMangas({
                        q: cleanQuery,
                        include_novels: true,
                        page: 1,
                        page_size: 5,
                        ordering: 'popularity',
                    }),
                ])
                if (cancelled) return
                setAnimeResults(animesRes.status === 'fulfilled' ? animesRes.value.results || [] : [])
                setMangaResults(mangasRes.status === 'fulfilled' ? mangasRes.value.results || [] : [])
                setIsOpen(true)
                setSelectedIndex(-1)
            } catch {
                if (!cancelled) {
                    setAnimeResults([])
                    setMangaResults([])
                }
            } finally {
                if (!cancelled) setIsLoading(false)
            }
        }, 220)

        return () => {
            cancelled = true
            clearTimeout(timer)
        }
    }, [query])

    const handleSelectOption = (option: SearchOption) => {
        if (option.kind === 'anime') {
            onSelectAnime?.(option.data.mal_id)
        } else {
            const targetId = option.data.anilist_id || option.data.id || 0
            if (targetId) onSelectManga?.(targetId, option.isNovel)
        }
        setIsOpen(false)
        setQuery('')
    }

    const handleSubmitSearch = (searchQuery: string) => {
        const trimmed = searchQuery.trim()
        if (!trimmed) return
        onSearchSubmit?.(trimmed)
        setIsOpen(false)
        setQuery('')
    }

    const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (!isOpen && e.key === 'ArrowDown' && flatOptions.length > 0) {
            setIsOpen(true)
            return
        }

        if (e.key === 'ArrowDown') {
            e.preventDefault()
            setSelectedIndex((prev) => (prev < flatOptions.length - 1 ? prev + 1 : 0))
        } else if (e.key === 'ArrowUp') {
            e.preventDefault()
            setSelectedIndex((prev) => (prev > 0 ? prev - 1 : flatOptions.length - 1))
        } else if (e.key === 'Enter') {
            e.preventDefault()
            if (selectedIndex >= 0 && selectedIndex < flatOptions.length) {
                handleSelectOption(flatOptions[selectedIndex])
            } else {
                handleSubmitSearch(query)
            }
        } else if (e.key === 'Escape') {
            setIsOpen(false)
            inputRef.current?.blur()
        }
    }

    const totalCount = flatOptions.length

    return (
        <div className="navbar-search-wrapper" ref={containerRef}>
            <div className={`navbar-search-input-box ${isOpen ? 'is-focused' : ''}`}>
                <Search size={14} className="navbar-search-icon" />

                <input
                    ref={inputRef}
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onFocus={() => {
                        if (query.trim().length >= 2 && totalCount > 0) {
                            setIsOpen(true)
                        }
                    }}
                    onKeyDown={handleKeyDown}
                    placeholder="Buscar anime, manga o novela..."
                    className="navbar-search-input"
                    aria-label="Buscar animes, mangas y novelas en el catálogo"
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
                            setIsOpen(false)
                            inputRef.current?.focus()
                        }}
                        className="navbar-search-clear-btn"
                        title="Limpiar búsqueda"
                    >
                        <X size={13} />
                    </button>
                ) : (
                    <span className="navbar-search-shortcut d-none d-md-inline-flex" title="Atajo de teclado">
                        Ctrl K
                    </span>
                )}
            </div>

            {isOpen && (
                <div className="navbar-search-dropdown">
                    <div className="navbar-search-dropdown-header">
                        <span>Búsqueda Global</span>
                        <span>{totalCount} coincidencias</span>
                    </div>

                    {totalCount === 0 ? (
                        <div className="navbar-search-empty">
                            No se encontraron obras para “{query}”.
                            <div className="mt-2">
                                <button
                                    type="button"
                                    onClick={() => handleSubmitSearch(query)}
                                    className="btn btn-sm btn-outline-secondary py-1 px-2.5"
                                    style={{ fontSize: '0.72rem' }}
                                >
                                    Buscar en el Catálogo completo
                                </button>
                            </div>
                        </div>
                    ) : (
                        <>
                            <div className="navbar-search-dropdown-list">
                                {animeResults.length > 0 && (
                                    <>
                                        <div className="navbar-search-group-label">
                                            <Tv size={11} /> Animes ({animeResults.length})
                                        </div>
                                        {animeResults.map((anime, idx) => {
                                            const isSelected = idx === selectedIndex
                                            return (
                                                <button
                                                    key={`anime-${anime.mal_id}`}
                                                    type="button"
                                                    className={`navbar-search-item ${isSelected ? 'is-selected' : ''}`}
                                                    onClick={() => handleSelectOption({ kind: 'anime', key: `anime-${anime.mal_id}`, data: anime })}
                                                    onMouseEnter={() => setSelectedIndex(idx)}
                                                >
                                                    <img
                                                        src={anime.image_url ? resolveMediaUrl(anime.image_url) : '/placeholder-anime.png'}
                                                        alt={anime.title}
                                                        className="navbar-search-thumb"
                                                        loading="lazy"
                                                    />
                                                    <div className="navbar-search-item-info">
                                                        <div className="navbar-search-item-title">{anime.title}</div>
                                                        <div className="navbar-search-item-meta">
                                                            {anime.score && Number(anime.score) > 0 ? (
                                                                <span className="navbar-search-badge-score">
                                                                    <Star size={11} fill="currentColor" />
                                                                    {Number(anime.score).toFixed(2)}
                                                                </span>
                                                            ) : null}
                                                            {anime.type && <span className="navbar-search-badge-type">{anime.type}</span>}
                                                            {anime.season_year ? <span>{anime.season_year}</span> : null}
                                                        </div>
                                                    </div>
                                                </button>
                                            )
                                        })}
                                    </>
                                )}

                                {mangaResults.length > 0 && (
                                    <>
                                        <div className="navbar-search-group-label">
                                            <BookOpen size={11} /> Manga y Novelas ({mangaResults.length})
                                        </div>
                                        {mangaResults.map((manga, idx) => {
                                            const globalIdx = animeResults.length + idx
                                            const isSelected = globalIdx === selectedIndex
                                            const isNovel = (manga.format || '').toUpperCase() === 'NOVEL'
                                            const displayTitle = getMangaDisplayTitle(manga)
                                            return (
                                                <button
                                                    key={`manga-${manga.anilist_id || manga.id}`}
                                                    type="button"
                                                    className={`navbar-search-item ${isSelected ? 'is-selected' : ''}`}
                                                    onClick={() =>
                                                        handleSelectOption({
                                                            kind: 'manga',
                                                            key: `manga-${manga.anilist_id || manga.id}`,
                                                            data: manga,
                                                            isNovel,
                                                        })
                                                    }
                                                    onMouseEnter={() => setSelectedIndex(globalIdx)}
                                                >
                                                    <img
                                                        src={manga.image_url ? resolveMediaUrl(manga.image_url) : '/placeholder-anime.png'}
                                                        alt={displayTitle}
                                                        className="navbar-search-thumb"
                                                        loading="lazy"
                                                    />
                                                    <div className="navbar-search-item-info">
                                                        <div className="navbar-search-item-title">{displayTitle}</div>
                                                        <div className="navbar-search-item-meta">
                                                            {manga.score && Number(manga.score) > 0 ? (
                                                                <span className="navbar-search-badge-score">
                                                                    <Star size={11} fill="currentColor" />
                                                                    {Number(manga.score).toFixed(2)}
                                                                </span>
                                                            ) : null}
                                                            <span className="navbar-search-badge-type is-manga">
                                                                {isNovel ? 'Novela Ligera' : manga.subtype_display || manga.format || 'Manga'}
                                                            </span>
                                                            {manga.start_year ? <span>{manga.start_year}</span> : null}
                                                        </div>
                                                    </div>
                                                </button>
                                            )
                                        })}
                                    </>
                                )}
                            </div>

                            <div className="navbar-search-dropdown-footer">
                                <button
                                    type="button"
                                    className="navbar-search-view-all-btn"
                                    onClick={() => handleSubmitSearch(query)}
                                >
                                    <span>Ver todos los resultados para “{query}”</span>
                                    <ArrowRight size={13} />
                                </button>
                                <span className="text-secondary small font-mono" style={{ fontSize: '0.66rem' }}>
                                    ↑↓ · ↵
                                </span>
                            </div>
                        </>
                    )}
                </div>
            )}
        </div>
    )
}
