import React, { useState, useEffect, useMemo } from 'react'
import {
    Award,
    BookOpen,
    Check,
    ChevronLeft,
    ChevronRight,
    Loader2,
    PenTool,
    Plus,
    Search,
    SlidersHorizontal,
    Star,
} from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { useMangaCatalogQuery, useMangaTaxonomiesQuery } from '../../hooks/useManga'
import { useThemeAccent } from '../../hooks/useThemeAccent'
import {
    fetchMyMangaList,
    upsertMyMangaEntry,
    type ApiMangaData,
} from '../../services/mangaApi'
import { navigate } from '../../utils/navigation'
import { MangaProfileView } from './MangaProfileView'
import '../catalogo/catalogo.css'
import './manga.css'

interface MangaCatalogProps {
    mode?: 'manga' | 'novel'
    initialMangaId?: number | null
    initialPage?: number
    initialSearch?: string
    onSelectAnime?: (malId: number) => void
}

const FORMAT_OPTIONS = [
    { id: '', label: 'Todos (Manga · Manhwa · Manhua)' },
    { id: 'MANGA', label: 'Manga (JP)' },
    { id: 'MANHWA', label: 'Manhwa (KR)' },
    { id: 'MANHUA', label: 'Manhua (CN)' },
    { id: 'ONE_SHOT', label: 'One-Shot' },
    { id: 'PORNHWA', label: '🔞 Pornhwa (+18)' },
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
    { id: '-score', label: 'Mejor Puntuación' },
    { id: '-popularity', label: 'Más Populares' },
    { id: '-trending', label: 'En Tendencia' },
    { id: '-favourites', label: 'Más Favoritos' },
    { id: '-start_year', label: 'Más Recientes' },
    { id: 'title', label: 'Título (A–Z)' },
]

const MIN_SCORE_OPTIONS = [
    { id: '', label: 'Cualquier Nota' },
    { id: '8.5', label: '★ 8.5+ Obra Maestra' },
    { id: '8', label: '★ 8.0+ Sobresaliente' },
    { id: '7.5', label: '★ 7.5+ Muy Bueno' },
    { id: '7', label: '★ 7.0+ Recomendado' },
]

const FALLBACK_GENRES = [
    'Action',
    'Adventure',
    'Comedy',
    'Drama',
    'Fantasy',
    'Horror',
    'Mystery',
    'Psychological',
    'Romance',
    'Sci-Fi',
    'Slice of Life',
    'Sports',
    'Supernatural',
    'Thriller',
]

export const MangaCatalog: React.FC<MangaCatalogProps> = ({
    mode = 'manga',
    initialMangaId = null,
    initialPage = 1,
    initialSearch = '',
    onSelectAnime,
}) => {
    const isNovel = mode === 'novel'
    const { acento } = useThemeAccent()
    const { isAuthenticated } = useAuth()

    const [selectedMangaId, setSelectedMangaId] = useState<number | null>(initialMangaId)
    const [selectedMangaPreview, setSelectedMangaPreview] = useState<ApiMangaData | null>(null)

    const [searchInput, setSearchInput] = useState(initialSearch)
    const [submittedSearch, setSubmittedSearch] = useState(initialSearch)
    const [formato, setFormato] = useState('')
    const [genre, setGenre] = useState('')
    const [tag, setTag] = useState('')
    const [status, setStatus] = useState('')
    const [year, setYear] = useState('')
    const [minScore, setMinScore] = useState('')
    const [ordering, setOrdering] = useState('rank')
    const [page, setPage] = useState(initialPage)
    const [pageInputStr, setPageInputStr] = useState(String(initialPage))

    const [myMangaIds, setMyMangaIds] = useState<Set<number>>(new Set())
    const [addedMangaId, setAddedMangaId] = useState<number | null>(null)

    useEffect(() => {
        setSelectedMangaId(initialMangaId)
    }, [initialMangaId])

    useEffect(() => {
        setPageInputStr(String(page))
    }, [page])

    useEffect(() => {
        if (initialSearch !== undefined && initialSearch !== searchInput) {
            setSearchInput(initialSearch)
            setSubmittedSearch(initialSearch)
        }
    }, [initialSearch])

    useEffect(() => {
        if (!isAuthenticated) {
            setMyMangaIds(new Set())
            return
        }
        let active = true
        fetchMyMangaList()
            .then((res) => {
                if (!active) return
                const ids = new Set<number>()
                res.entries.forEach((e) => {
                    if (e.manga_id) ids.add(Number(e.manga_id))
                    if (e.anilist_id) ids.add(Number(e.anilist_id))
                })
                setMyMangaIds(ids)
            })
            .catch(() => {})
        return () => {
            active = false
        }
    }, [isAuthenticated])

    const { data: taxonomies } = useMangaTaxonomiesQuery()
    const genresList = useMemo(
        () => (taxonomies?.genres && taxonomies.genres.length > 0 ? taxonomies.genres : FALLBACK_GENRES),
        [taxonomies?.genres]
    )
    const yearsList = useMemo(() => {
        if (taxonomies?.years && taxonomies.years.length > 0) return taxonomies.years
        const arr: number[] = []
        for (let y = 2026; y >= 1970; y--) arr.push(y)
        return arr
    }, [taxonomies?.years])

    const effectiveFormato = isNovel ? 'NOVEL' : formato
    const queryParams = useMemo(
        () => ({
            q: submittedSearch.trim() || undefined,
            formato: effectiveFormato || undefined,
            genre: genre || undefined,
            tag: tag || undefined,
            status: status || undefined,
            year: year || undefined,
            min_score: minScore || undefined,
            ordering,
            page,
            page_size: 25,
        }),
        [submittedSearch, effectiveFormato, genre, tag, status, year, minScore, ordering, page]
    )

    const { data, isLoading, isFetching, isError } = useMangaCatalogQuery(queryParams)
    const mangas = data?.results || []
    const totalCount = data?.count || 0
    const totalPages = Math.max(1, Math.ceil(totalCount / 25))

    const hasActiveFilters = Boolean(
        submittedSearch || formato || genre || tag || status || year || minScore || ordering !== 'rank'
    )

    const handleSearchSubmit = (e: React.FormEvent) => {
        e.preventDefault()
        setSubmittedSearch(searchInput.trim())
        setPage(1)
    }

    const handleClearFilters = () => {
        setSearchInput('')
        setSubmittedSearch('')
        setFormato('')
        setGenre('')
        setTag('')
        setStatus('')
        setYear('')
        setMinScore('')
        setOrdering('rank')
        setPage(1)
    }

    const commitPageInput = (raw: string) => {
        const parsed = parseInt(raw, 10)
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
        navigate(`/manga/${targetId}`)
        window.scrollTo({ top: 0, behavior: 'smooth' })
    }

    const handleQuickAdd = async (manga: ApiMangaData, e: React.MouseEvent) => {
        e.stopPropagation()
        if (!isAuthenticated) {
            const dialog = document.getElementById('loginDialog') as HTMLDialogElement | null
            dialog?.showModal()
            return
        }
        const keyId = manga.anilist_id || manga.id || 0
        if (myMangaIds.has(keyId)) return
        try {
            await upsertMyMangaEntry({
                manga_id: manga.id,
                anilist_id: manga.anilist_id,
                status: 'pendiente',
            })
            setMyMangaIds((prev) => {
                const next = new Set(prev)
                if (manga.id) next.add(Number(manga.id))
                if (manga.anilist_id) next.add(Number(manga.anilist_id))
                return next
            })
            setAddedMangaId(keyId)
            setTimeout(() => setAddedMangaId(null), 2200)
        } catch (err) {
            console.error(err)
        }
    }

    if (selectedMangaId) {
        const listPath = isNovel ? '/novelas' : '/mangas'
        const detailPrefix = isNovel ? '/novela' : '/manga'
        return (
            <MangaProfileView
                mangaId={selectedMangaId}
                initialManga={selectedMangaPreview}
                onBack={() => {
                    setSelectedMangaId(null)
                    setSelectedMangaPreview(null)
                    navigate(listPath)
                }}
                onSelectManga={(nextId, nextPreview) => {
                    setSelectedMangaId(nextId)
                    setSelectedMangaPreview(nextPreview || null)
                    navigate(`${detailPrefix}/${nextId}`)
                    window.scrollTo({ top: 0, behavior: 'smooth' })
                }}
                onSelectAnime={onSelectAnime}
                onFilterByGenreOrTag={(term, isTag) => {
                    setSelectedMangaId(null)
                    setSelectedMangaPreview(null)
                    if (isTag) {
                        setTag(term)
                        setGenre('')
                    } else {
                        setGenre(term)
                        setTag('')
                    }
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
                {/* ---------- Caja de Filtros de Catálogo (Idéntica a AnimeCatalog) ---------- */}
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
                                    placeholder="Buscar manga, manhwa, manhua, autor..."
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
                        {!isNovel && (
                            <div className="cat-filter-col">
                                <label className="cat-filter-label">TIPO / ORIGEN</label>
                                <select
                                    className="cat-select"
                                    value={formato}
                                    onChange={(e) => {
                                        setFormato(e.target.value)
                                        setPage(1)
                                    }}
                                >
                                    {FORMAT_OPTIONS.map((f) => (
                                        <option key={f.id || 'all'} value={f.id}>
                                            {f.label}
                                        </option>
                                    ))}
                                </select>
                            </div>
                        )}

                        <div className="cat-filter-col">
                            <label className="cat-filter-label">GÉNERO</label>
                            <select
                                className="cat-select"
                                value={genre}
                                onChange={(e) => {
                                    setGenre(e.target.value)
                                    setPage(1)
                                }}
                            >
                                <option value="">Todos los Géneros</option>
                                {genresList.map((g) => (
                                    <option key={g} value={g}>
                                        {g}
                                    </option>
                                ))}
                            </select>
                        </div>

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

                        <div className="cat-filter-col">
                            <label className="cat-filter-label">NOTA</label>
                            <select
                                className="cat-select"
                                value={minScore}
                                onChange={(e) => {
                                    setMinScore(e.target.value)
                                    setPage(1)
                                }}
                            >
                                {MIN_SCORE_OPTIONS.map((o) => (
                                    <option key={o.id || 'any'} value={o.id}>
                                        {o.label}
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

                    {/* Fila inferior de Filtros Rápidos */}
                    <div className="cat-quick-and-streaming-row">
                        <div className="d-flex align-items-center flex-wrap gap-2">
                            <span className="small text-secondary fw-semibold me-1" style={{ fontSize: '0.72rem' }}>
                                Filtros rápidos:
                            </span>
                            {!isNovel &&
                                [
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

                            {tag && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        setTag('')
                                        setPage(1)
                                    }}
                                    className="cat-toggle-chip active"
                                >
                                    <span>Tag: {tag} ✕</span>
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
                    </div>
                </div>

                {/* ---------- Conteo y Paginación Rápida Superior ---------- */}
                <div className="d-flex justify-content-between align-items-center my-3">
                    <span className="small text-secondary" style={{ fontSize: '0.8rem' }}>
                        Mostrando <strong className="text-white">{mangas.length}</strong> de{' '}
                        <strong className="text-white">{totalCount}</strong> obras clasificadas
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
                                    value={pageInputStr}
                                    onChange={(e) => setPageInputStr(e.target.value.replace(/[^\d]/g, ''))}
                                    onFocus={(e) => e.currentTarget.select()}
                                    onBlur={() => commitPageInput(pageInputStr)}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                            e.preventDefault()
                                            commitPageInput(pageInputStr)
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
                        <p className="small text-secondary">Cargando catálogo de manga clasificado...</p>
                    </div>
                ) : isError ? (
                    <div
                        className="p-5 text-center rounded-4"
                        style={{ background: 'var(--cat-surface)', border: '1px dashed var(--cat-border)' }}
                    >
                        <p className="text-danger mb-2 small">
                            Hubo un problema al cargar el catálogo de manga.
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
                            Prueba ajustando el tipo, género o la nota mínima.
                        </p>
                        <button type="button" onClick={handleClearFilters} className="cat-btn-search py-1.5 px-3">
                            Ver todo el catálogo
                        </button>
                    </div>
                ) : (
                    <div className="cat-grid">
                        {mangas.map((manga) => {
                            const keyId = manga.anilist_id || manga.id || 0
                            const inMyList = myMangaIds.has(keyId) || (manga.id ? myMangaIds.has(manga.id) : false)
                            const justAdded = addedMangaId === keyId
                            const firstAuthor = manga.authors_data?.[0]?.name
                            const topRightBadge = manga.start_year
                                ? `${manga.subtype_display} · ${manga.start_year}`
                                : manga.subtype_display

                            return (
                                <article key={keyId} className="cat-anime-card">
                                    <div
                                        className="cat-poster-wrapper"
                                        onClick={() => openMangaDetail(manga)}
                                        title={`Ver perfil completo de ${manga.title}`}
                                    >
                                        <img
                                            src={manga.image_url}
                                            alt={manga.title}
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
                                    </div>

                                    <div className="cat-card-body">
                                        <div>
                                            <button
                                                type="button"
                                                onClick={() => openMangaDetail(manga)}
                                                className="cat-card-title"
                                                title={manga.title}
                                            >
                                                {manga.title}
                                            </button>

                                            <div className="cat-card-studio">
                                                <PenTool size={11} className="text-secondary shrink-0" />
                                                <span>{firstAuthor || manga.status_display}</span>
                                            </div>
                                        </div>

                                        <div className="cat-card-actions">
                                            <button
                                                type="button"
                                                onClick={(e) => handleQuickAdd(manga, e)}
                                                className={`cat-btn-add flex-grow-1 ${inMyList ? 'in-list' : ''}`}
                                                disabled={inMyList}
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
                                </article>
                            )
                        })}
                    </div>
                )}

                {/* ---------- Paginación Inferior ---------- */}
                {totalPages > 1 && (
                    <div className="cat-bottom-pagination-bar mt-4 pt-3">
                        <button
                            type="button"
                            disabled={page <= 1 || isFetching}
                            onClick={() => {
                                setPage((p) => Math.max(1, p - 1))
                                window.scrollTo({ top: 0, behavior: 'smooth' })
                            }}
                            className="cat-page-Step-btn"
                        >
                            <ChevronLeft size={14} />
                            <span>Anterior</span>
                        </button>

                        <span className="small text-secondary font-mono">
                            Página <strong className="text-white">{page}</strong> de{' '}
                            <strong className="text-white">{totalPages}</strong>
                        </span>

                        <button
                            type="button"
                            disabled={page >= totalPages || isFetching}
                            onClick={() => {
                                setPage((p) => Math.min(totalPages, p + 1))
                                window.scrollTo({ top: 0, behavior: 'smooth' })
                            }}
                            className="cat-page-Step-btn"
                        >
                            <span>Siguiente</span>
                            <ChevronRight size={14} />
                        </button>
                    </div>
                )}
            </div>
        </section>
    )
}
