import React, { useState, useEffect, useMemo } from 'react'
import {
    BookOpen,
    ChevronLeft,
    ChevronRight,
    Flame,
    Loader2,
    PenTool,
    Search,
    SlidersHorizontal,
    Star,
    X,
} from 'lucide-react'
import { useMangaCatalogQuery, useMangaTaxonomiesQuery } from '../../hooks/useManga'
import { useThemeAccent } from '../../hooks/useThemeAccent'
import type { ApiMangaData } from '../../services/mangaApi'
import { navigate } from '../../utils/navigation'
import { MangaProfileView } from './MangaProfileView'
import '../catalogo/catalogo.css'
import './manga.css'

interface MangaCatalogProps {
    initialMangaId?: number | null
    initialPage?: number
    initialSearch?: string
    onSelectAnime?: (malId: number) => void
}

const SUBTYPE_PILLS = [
    { id: '', label: 'Todo el Catálogo' },
    { id: 'MANGA', label: 'Manga (JP)' },
    { id: 'MANHWA', label: 'Manhwa (KR)' },
    { id: 'MANHUA', label: 'Manhua (CN)' },
    { id: 'NOVEL', label: 'Novela Ligera' },
    { id: 'ONE_SHOT', label: 'One-Shot' },
]

const STATUS_OPTIONS = [
    { id: '', label: 'Todos los Estados' },
    { id: 'RELEASING', label: 'En publicación' },
    { id: 'FINISHED', label: 'Finalizado' },
    { id: 'HIATUS', label: 'En pausa' },
    { id: 'NOT_YET_RELEASED', label: 'Próximamente' },
]

const ORDERING_OPTIONS = [
    { id: '-popularity', label: 'Más Populares' },
    { id: '-trending', label: 'En Tendencia Ahora' },
    { id: '-score', label: 'Mejor Puntuación' },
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
    initialMangaId = null,
    initialPage = 1,
    initialSearch = '',
    onSelectAnime,
}) => {
    const { acento } = useThemeAccent()

    const [selectedMangaId, setSelectedMangaId] = useState<number | null>(initialMangaId)
    const [selectedMangaPreview, setSelectedMangaPreview] = useState<ApiMangaData | null>(null)

    const [searchInput, setSearchInput] = useState(initialSearch)
    const [debouncedQuery, setDebouncedQuery] = useState(initialSearch)
    const [formato, setFormato] = useState('')
    const [genre, setGenre] = useState('')
    const [tag, setTag] = useState('')
    const [status, setStatus] = useState('')
    const [year, setYear] = useState('')
    const [minScore, setMinScore] = useState('')
    const [ordering, setOrdering] = useState('-popularity')
    const [page, setPage] = useState(initialPage)

    useEffect(() => {
        setSelectedMangaId(initialMangaId)
    }, [initialMangaId])

    useEffect(() => {
        if (!initialMangaId) {
            setPage(initialPage)
        }
    }, [initialPage, initialMangaId])

    useEffect(() => {
        if (initialSearch !== undefined && initialSearch !== searchInput) {
            setSearchInput(initialSearch)
            setDebouncedQuery(initialSearch)
        }
    }, [initialSearch])

    useEffect(() => {
        const timer = window.setTimeout(() => {
            setDebouncedQuery(searchInput.trim())
        }, 340)
        return () => window.clearTimeout(timer)
    }, [searchInput])

    const { data: taxonomies } = useMangaTaxonomiesQuery()
    const genresList = taxonomies?.genres?.length ? taxonomies.genres : FALLBACK_GENRES
    const yearsList = useMemo(() => {
        if (taxonomies?.years?.length) return taxonomies.years
        const list: number[] = []
        for (let y = 2026; y >= 1975; y--) list.push(y)
        return list
    }, [taxonomies?.years])

    const pageSize = 25
    const { data, isLoading, isFetching, isError } = useMangaCatalogQuery({
        q: debouncedQuery || undefined,
        formato: formato || undefined,
        genre: genre || undefined,
        tag: tag || undefined,
        status: status || undefined,
        year: year || undefined,
        min_score: minScore || undefined,
        ordering,
        page,
        page_size: pageSize,
    })

    const hasActiveFilters = Boolean(
        debouncedQuery || formato || genre || tag || status || year || minScore || ordering !== '-popularity'
    )

    const resetFilters = () => {
        setSearchInput('')
        setDebouncedQuery('')
        setFormato('')
        setGenre('')
        setTag('')
        setStatus('')
        setYear('')
        setMinScore('')
        setOrdering('-popularity')
        setPage(1)
        navigate('/mangas/1', { replace: true })
    }

    const changePage = (nextPage: number) => {
        const safe = Math.max(1, nextPage)
        setPage(safe)
        navigate(`/mangas/${safe}`)
        window.scrollTo({ top: 0, behavior: 'smooth' })
    }

    const openMangaDetail = (manga: ApiMangaData) => {
        setSelectedMangaPreview(manga)
        setSelectedMangaId(manga.anilist_id)
        navigate(`/manga/${manga.anilist_id}`)
        window.scrollTo({ top: 0, behavior: 'smooth' })
    }

    if (selectedMangaId) {
        return (
            <MangaProfileView
                mangaId={selectedMangaId}
                initialManga={
                    selectedMangaPreview && selectedMangaPreview.anilist_id === selectedMangaId
                        ? selectedMangaPreview
                        : null
                }
                onBack={() => {
                    setSelectedMangaId(null)
                    navigate(`/mangas/${page}`)
                }}
                onSelectManga={(nextId, preview) => {
                    setSelectedMangaPreview(preview || null)
                    setSelectedMangaId(nextId)
                    navigate(`/manga/${nextId}`)
                }}
                onSelectAnime={onSelectAnime}
                onFilterByGenreOrTag={(term, isTag) => {
                    setSelectedMangaId(null)
                    if (isTag) {
                        setTag(term)
                        setGenre('')
                    } else {
                        setGenre(term)
                        setTag('')
                    }
                    setPage(1)
                    navigate('/mangas/1')
                }}
            />
        )
    }

    const mangas = data?.results || []
    const totalCount = data?.count || 0
    const totalPages = Math.max(1, Math.ceil(totalCount / pageSize))

    const getSubtypeClass = (subtype: string) => {
        if (subtype === 'MANHWA') return 'is-manhwa'
        if (subtype === 'MANHUA') return 'is-manhua'
        if (subtype === 'NOVEL') return 'is-novel'
        if (subtype === 'ONE_SHOT') return 'is-oneshot'
        return ''
    }

    return (
        <div
            className="cat-root py-3 px-2 px-md-4"
            style={{ '--cat-acento': acento } as React.CSSProperties}
        >
            <div className="container-xxl d-flex flex-column gap-3">
                {/* Barra Superior de Subtipos Editoriales */}
                <div className="d-flex align-items-center justify-content-between flex-wrap gap-2">
                    <div className="d-flex align-items-center flex-wrap gap-1.5">
                        {SUBTYPE_PILLS.map((pill) => {
                            const active = formato === pill.id
                            return (
                                <button
                                    key={pill.id || 'all'}
                                    type="button"
                                    onClick={() => {
                                        setFormato(pill.id)
                                        setPage(1)
                                        navigate('/mangas/1', { replace: true })
                                    }}
                                    className={`cat-toggle-chip ${active ? 'active' : ''}`}
                                >
                                    {pill.id === '' && <BookOpen size={13} />}
                                    <span>{pill.label}</span>
                                </button>
                            )
                        })}
                    </div>

                    <div className="d-flex align-items-center gap-2">
                        <button
                            type="button"
                            onClick={() => {
                                setOrdering((prev) => (prev === '-trending' ? '-popularity' : '-trending'))
                                setPage(1)
                            }}
                            className={`cat-toggle-chip ${ordering === '-trending' ? 'active' : ''}`}
                        >
                            <Flame size={13} />
                            <span>En Tendencia</span>
                        </button>
                    </div>
                </div>

                {/* Panel Principal de Búsqueda y Filtros */}
                <section className="cat-filter-card">
                    <div className="cat-filter-header-row">
                        <div className="cat-filter-title mb-0">
                            <SlidersHorizontal size={14} style={{ color: acento }} />
                            <span>EXPLORADOR DE MANGA, MANHWA Y NOVELAS LIGERAS</span>
                        </div>

                        {hasActiveFilters && (
                            <button
                                type="button"
                                onClick={resetFilters}
                                className="cat-toggle-chip"
                                title="Restablecer todos los filtros"
                            >
                                <X size={13} />
                                <span>Limpiar filtros</span>
                            </button>
                        )}
                    </div>

                    {/* Buscador por texto */}
                    <form
                        onSubmit={(e) => {
                            e.preventDefault()
                            setDebouncedQuery(searchInput.trim())
                            setPage(1)
                        }}
                        className="d-flex align-items-center gap-2 mb-3"
                    >
                        <div className="position-relative flex-grow-1">
                            <Search
                                size={15}
                                style={{
                                    position: 'absolute',
                                    left: '0.75rem',
                                    top: '50%',
                                    transform: 'translateY(-50%)',
                                    color: '#71717a',
                                    pointerEvents: 'none',
                                }}
                            />
                            <input
                                type="search"
                                value={searchInput}
                                onChange={(e) => {
                                    setSearchInput(e.target.value)
                                    setPage(1)
                                }}
                                placeholder="Buscar manga, manhwa o novela ligera (ej. Berserk, Vagabond, Solo Leveling, One Piece...)"
                                className="cat-search-control"
                            />
                        </div>
                        <button type="submit" className="cat-btn-search">
                            Buscar
                        </button>
                    </form>

                    {/* Selectores de filtrado */}
                    <div className="manga-filter-grid">
                        <div className="cat-filter-col">
                            <label className="cat-filter-label">Género</label>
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
                            <label className="cat-filter-label">Estado</label>
                            <select
                                className="cat-select"
                                value={status}
                                onChange={(e) => {
                                    setStatus(e.target.value)
                                    setPage(1)
                                }}
                            >
                                {STATUS_OPTIONS.map((st) => (
                                    <option key={st.id || 'all'} value={st.id}>
                                        {st.label}
                                    </option>
                                ))}
                            </select>
                        </div>

                        <div className="cat-filter-col">
                            <label className="cat-filter-label">Año de Inicio</label>
                            <select
                                className="cat-select"
                                value={year}
                                onChange={(e) => {
                                    setYear(e.target.value)
                                    setPage(1)
                                }}
                            >
                                <option value="">Cualquier Año</option>
                                {yearsList.map((y) => (
                                    <option key={y} value={y}>
                                        {y}
                                    </option>
                                ))}
                            </select>
                        </div>

                        <div className="cat-filter-col">
                            <label className="cat-filter-label">Nota Mínima</label>
                            <select
                                className="cat-select"
                                value={minScore}
                                onChange={(e) => {
                                    setMinScore(e.target.value)
                                    setPage(1)
                                }}
                            >
                                {MIN_SCORE_OPTIONS.map((sc) => (
                                    <option key={sc.id || 'any'} value={sc.id}>
                                        {sc.label}
                                    </option>
                                ))}
                            </select>
                        </div>

                        <div className="cat-filter-col">
                            <label className="cat-filter-label">Ordenar por</label>
                            <select
                                className="cat-select"
                                value={ordering}
                                onChange={(e) => {
                                    setOrdering(e.target.value)
                                    setPage(1)
                                }}
                            >
                                {ORDERING_OPTIONS.map((ord) => (
                                    <option key={ord.id} value={ord.id}>
                                        {ord.label}
                                    </option>
                                ))}
                            </select>
                        </div>
                    </div>

                    {tag && (
                        <div className="mt-2 pt-2 border-top border-secondary border-opacity-10 d-flex align-items-center gap-2">
                            <span className="small text-secondary" style={{ fontSize: '0.75rem' }}>
                                Tag activo:
                            </span>
                            <button
                                type="button"
                                onClick={() => setTag('')}
                                className="cat-toggle-chip active"
                            >
                                <span>{tag}</span>
                                <X size={12} />
                            </button>
                        </div>
                    )}
                </section>

                {/* Barra de estado de resultados */}
                <div className="d-flex align-items-center justify-content-between flex-wrap gap-2 px-1">
                    <div className="small text-secondary d-flex align-items-center gap-2">
                        <span>
                            Mostrando <strong className="text-white">{mangas.length}</strong> de{' '}
                            <strong className="text-white">{totalCount.toLocaleString()}</strong> obras
                        </span>
                        {isFetching && <Loader2 size={14} className="spin" style={{ color: acento }} />}
                    </div>

                    <div className="small text-secondary" style={{ fontSize: '0.75rem' }}>
                        Página <strong className="text-white">{page}</strong> de{' '}
                        <strong className="text-white">{totalPages}</strong>
                    </div>
                </div>

                {/* Grilla de Mangas */}
                {isLoading ? (
                    <div className="d-flex flex-column align-items-center justify-content-center py-5">
                        <Loader2 size={34} className="spin mb-3" style={{ color: acento }} />
                        <p className="text-secondary small mb-0">Cargando catálogo de manga...</p>
                    </div>
                ) : isError ? (
                    <div className="manga-section-card text-center py-5">
                        <p className="text-light fw-semibold mb-2">
                            No se pudo conectar con el servicio de catálogo de manga.
                        </p>
                        <p className="text-secondary small mb-0">
                            Verifica que el servidor backend esté activo en <code>/api/mangas/</code>.
                        </p>
                    </div>
                ) : mangas.length === 0 ? (
                    <div className="manga-section-card text-center py-5">
                        <BookOpen size={32} className="mb-2 opacity-50" />
                        <p className="text-light fw-semibold mb-1">
                            No encontramos mangas con esos filtros
                        </p>
                        <p className="text-secondary small mb-3">
                            Prueba ajustando la búsqueda, el formato o el rango de puntuación.
                        </p>
                        <button type="button" onClick={resetFilters} className="cat-btn-search">
                            Ver todo el catálogo
                        </button>
                    </div>
                ) : (
                    <div className="cat-grid">
                        {mangas.map((manga) => {
                            const numScore =
                                manga.score !== null && manga.score !== undefined && manga.score !== ''
                                    ? Number(manga.score)
                                    : null
                            const firstAuthor = manga.authors_data?.[0]?.name
                            const pubInfo = manga.chapters
                                ? `${manga.chapters} caps${manga.volumes ? ` · ${manga.volumes} vols` : ''}`
                                : manga.volumes
                                  ? `${manga.volumes} vols`
                                  : manga.status_display

                            return (
                                <article key={manga.anilist_id} className="cat-anime-card">
                                    <div
                                        className="cat-poster-wrapper"
                                        onClick={() => openMangaDetail(manga)}
                                        role="button"
                                        tabIndex={0}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter' || e.key === ' ') {
                                                e.preventDefault()
                                                openMangaDetail(manga)
                                            }
                                        }}
                                    >
                                        <img
                                            src={manga.image_url}
                                            alt={manga.title}
                                            loading="lazy"
                                            className="cat-poster-img"
                                        />

                                        <span className={`manga-subtype-badge ${getSubtypeClass(manga.subtype)}`}>
                                            {manga.subtype_display}
                                        </span>

                                        {manga.start_year && (
                                            <span className="cat-season-badge">{manga.start_year}</span>
                                        )}

                                        {numScore !== null && (
                                            <span className="cat-score-badge">
                                                <Star size={10} fill="#fcd34d" stroke="#fcd34d" />
                                                <span>{numScore.toFixed(2)}</span>
                                            </span>
                                        )}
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

                                            <div className="cat-card-studio" title={firstAuthor || pubInfo}>
                                                {firstAuthor ? (
                                                    <>
                                                        <PenTool size={10} />
                                                        <span className="text-truncate">{firstAuthor}</span>
                                                    </>
                                                ) : (
                                                    <>
                                                        <BookOpen size={10} />
                                                        <span className="text-truncate">{pubInfo}</span>
                                                    </>
                                                )}
                                            </div>
                                        </div>

                                        <div>
                                            <div
                                                className="d-flex align-items-center justify-content-between text-secondary mb-1"
                                                style={{ fontSize: '10.5px' }}
                                            >
                                                <span className="d-inline-flex align-items-center gap-1 text-truncate">
                                                    <span
                                                        className={`manga-status-dot ${
                                                            manga.status === 'RELEASING'
                                                                ? 'is-releasing'
                                                                : manga.status === 'FINISHED'
                                                                  ? 'is-finished'
                                                                  : manga.status === 'HIATUS'
                                                                    ? 'is-hiatus'
                                                                    : 'is-other'
                                                        }`}
                                                    />
                                                    <span>{pubInfo}</span>
                                                </span>
                                            </div>

                                            {manga.genres && manga.genres.length > 0 && (
                                                <div className="manga-genre-pills">
                                                    {manga.genres.slice(0, 2).map((g) => (
                                                        <span key={g} className="manga-genre-mini-pill">
                                                            {g}
                                                        </span>
                                                    ))}
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                </article>
                            )
                        })}
                    </div>
                )}

                {/* Paginación */}
                {mangas.length > 0 && (page > 1 || Boolean(data?.next)) && (
                    <div className="d-flex align-items-center justify-content-center gap-2 py-3">
                        <button
                            type="button"
                            disabled={page <= 1}
                            onClick={() => changePage(page - 1)}
                            className="cat-toggle-chip"
                            style={{ opacity: page <= 1 ? 0.45 : 1 }}
                        >
                            <ChevronLeft size={15} />
                            <span>Anterior</span>
                        </button>

                        <span className="px-3 py-1 rounded-pill small fw-bold text-white" style={{ background: '#18181f' }}>
                            Página {page}
                        </span>

                        <button
                            type="button"
                            disabled={!data?.next}
                            onClick={() => changePage(page + 1)}
                            className="cat-toggle-chip"
                            style={{ opacity: !data?.next ? 0.45 : 1 }}
                        >
                            <span>Siguiente</span>
                            <ChevronRight size={15} />
                        </button>
                    </div>
                )}
            </div>
        </div>
    )
}
