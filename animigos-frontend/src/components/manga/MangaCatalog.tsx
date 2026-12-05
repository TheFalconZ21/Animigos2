import React, { useEffect, useMemo, useState } from 'react'
import {
    BookOpen,
    ChevronLeft,
    ChevronRight,
    Flame,
    Loader2,
    Search,
    SlidersHorizontal,
    Tag,
    X,
} from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { useMangaCatalogQuery, useMangaTaxonomiesQuery } from '../../hooks/useManga'
import { useMyMangaList } from '../../hooks/useMyMangaList'
import { useThemeAccent } from '../../hooks/useThemeAccent'
import type { ApiMangaData } from '../../services/mangaApi'
import { ESTADO_MANGA_COLOR, ESTADO_MANGA_LABEL } from '../../services/mangaListApi'
import { navigate } from '../../utils/navigation'
import { MediaCard } from '../shared/MediaCard'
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
    const { isAuthenticated } = useAuth()
    const { entriesByAnilistId, agregarManga } = useMyMangaList()

    const [selectedMangaId, setSelectedMangaId] = useState<number | null>(initialMangaId)
    const [selectedMangaPreview, setSelectedMangaPreview] = useState<ApiMangaData | null>(null)
    const [addedMangaId, setAddedMangaId] = useState<number | null>(null)

    const [searchInput, setSearchInput] = useState(initialSearch)
    const [debouncedQuery, setDebouncedQuery] = useState(initialSearch)
    const [formato, setFormato] = useState('')
    const [genre, setGenre] = useState('')
    const [tag, setTag] = useState('')
    const [status, setStatus] = useState('')
    const [year, setYear] = useState('')
    const [minScore, setMinScore] = useState('')
    const [ordering, setOrdering] = useState('-popularity')
    const [notInMyList, setNotInMyList] = useState(false)
    const [page, setPage] = useState(initialPage)
    const [pageInputStr, setPageInputStr] = useState(String(initialPage))

    useEffect(() => {
        setSelectedMangaId(initialMangaId)
    }, [initialMangaId])

    useEffect(() => {
        if (!initialMangaId) {
            setPage(initialPage)
            setPageInputStr(String(initialPage))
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
        }, 320)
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
        debouncedQuery ||
            formato ||
            genre ||
            tag ||
            status ||
            year ||
            minScore ||
            notInMyList ||
            ordering !== '-popularity'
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
        setNotInMyList(false)
        setOrdering('-popularity')
        setPage(1)
        setPageInputStr('1')
        navigate('/mangas/1', { replace: true })
    }

    const totalCount = data?.count || 0
    const totalPages = Math.max(1, Math.ceil(totalCount / pageSize))

    const changePage = (nextPage: number) => {
        const safe = Math.max(1, Math.min(totalPages || 9999, nextPage))
        setPage(safe)
        setPageInputStr(String(safe))
        navigate(`/mangas/${safe}`)
        window.scrollTo({ top: 0, behavior: 'smooth' })
    }

    const commitPageInput = (raw: string) => {
        const parsed = parseInt(raw, 10)
        if (!Number.isFinite(parsed) || parsed < 1) {
            setPageInputStr(String(page))
            return
        }
        changePage(parsed)
    }

    const paginationItems = useMemo<(number | 'ellipsis-start' | 'ellipsis-end')[]>(() => {
        if (totalPages <= 7) {
            return Array.from({ length: totalPages }, (_, i) => i + 1)
        }
        const items: (number | 'ellipsis-start' | 'ellipsis-end')[] = [1]
        const start = Math.max(2, page - 1)
        const end = Math.min(totalPages - 1, page + 1)
        if (start > 2) items.push('ellipsis-start')
        for (let i = start; i <= end; i++) items.push(i)
        if (end < totalPages - 1) items.push('ellipsis-end')
        items.push(totalPages)
        return items
    }, [page, totalPages])

    const openMangaDetail = (manga: ApiMangaData) => {
        setSelectedMangaPreview(manga)
        setSelectedMangaId(manga.anilist_id)
        navigate(`/manga/${manga.anilist_id}`)
        window.scrollTo({ top: 0, behavior: 'smooth' })
    }

    const handleQuickAdd = async (manga: ApiMangaData, e: React.MouseEvent) => {
        e.stopPropagation()
        if (!isAuthenticated) {
            const dialog = document.getElementById('loginDialog') as HTMLDialogElement | null
            dialog?.showModal()
            return
        }
        if (entriesByAnilistId.has(manga.anilist_id)) return
        try {
            await agregarManga({
                anilist_id: manga.anilist_id,
                mal_id: manga.mal_id ?? null,
                status: 'pendiente',
                title: manga.title,
                image_url: manga.image_url,
                chapters: manga.chapters ?? null,
                volumes: manga.volumes ?? null,
                format: manga.format,
                country_of_origin: manga.country_of_origin,
                manga,
            })
            setAddedMangaId(manga.anilist_id)
            window.setTimeout(() => {
                setAddedMangaId((prev) => (prev === manga.anilist_id ? null : prev))
            }, 1800)
        } catch (err) {
            console.error('Error al añadir manga a Mi Lista:', err)
        }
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
                    setPageInputStr('1')
                    navigate('/mangas/1')
                }}
            />
        )
    }

    const rawMangas = data?.results || []
    const mangas = notInMyList
        ? rawMangas.filter((m) => !entriesByAnilistId.has(m.anilist_id))
        : rawMangas

    const getSubtypeClass = (subtype: string) => {
        if (subtype === 'MANHWA') return 'is-manhwa'
        if (subtype === 'MANHUA') return 'is-manhua'
        if (subtype === 'NOVEL') return 'is-novel'
        if (subtype === 'ONE_SHOT') return 'is-oneshot'
        return ''
    }

    return (
        <section
            className="cat-root py-4 px-3 px-md-4"
            style={{ '--cat-acento': acento } as React.CSSProperties}
        >
            <div className="container" style={{ maxWidth: '1280px' }}>
                {/* Panel Principal de Búsqueda y Filtros (Unificado con AnimeCatalog) */}
                <div className="cat-filter-card mb-3">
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
                            setPageInputStr('1')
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
                                    setPageInputStr('1')
                                }}
                                placeholder="Buscar manga, manhwa o novela ligera (ej. Berserk, Vagabond, Solo Leveling, Re:Zero...)"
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
                            <label className="cat-filter-label">GÉNERO</label>
                            <select
                                className="cat-select"
                                value={genre}
                                onChange={(e) => {
                                    setGenre(e.target.value)
                                    setPage(1)
                                    setPageInputStr('1')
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
                                    setPageInputStr('1')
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
                            <label className="cat-filter-label">AÑO</label>
                            <select
                                className="cat-select"
                                value={year}
                                onChange={(e) => {
                                    setYear(e.target.value)
                                    setPage(1)
                                    setPageInputStr('1')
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
                            <label className="cat-filter-label">NOTA MÍNIMA</label>
                            <select
                                className="cat-select"
                                value={minScore}
                                onChange={(e) => {
                                    setMinScore(e.target.value)
                                    setPage(1)
                                    setPageInputStr('1')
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
                            <label className="cat-filter-label">ORDENAR POR</label>
                            <select
                                className="cat-select"
                                value={ordering}
                                onChange={(e) => {
                                    setOrdering(e.target.value)
                                    setPage(1)
                                    setPageInputStr('1')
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
                        <div className="d-flex flex-wrap align-items-center gap-1.5 mt-2">
                            <span
                                className="small text-secondary fw-semibold d-inline-flex align-items-center gap-1 me-1"
                                style={{ fontSize: '0.72rem' }}
                            >
                                <Tag size={12} style={{ color: 'var(--cat-acento)' }} />
                                Etiqueta activa:
                            </span>
                            <span className="cat-active-term-chip">
                                <span>{tag}</span>
                                <button
                                    type="button"
                                    className="cat-active-term-remove"
                                    onClick={() => setTag('')}
                                    aria-label={`Quitar ${tag}`}
                                >
                                    <X size={12} />
                                </button>
                            </span>
                        </div>
                    )}

                    {/* Fila combinada: Píldoras Editoriales (izquierda) + Filtros Rápidos (derecha) */}
                    <div className="cat-quick-and-streaming-row">
                        <div className="d-flex flex-wrap align-items-center gap-1.5">
                            {SUBTYPE_PILLS.map((pill) => {
                                const active = formato === pill.id
                                return (
                                    <button
                                        key={pill.id || 'all'}
                                        type="button"
                                        onClick={() => {
                                            setFormato(pill.id)
                                            setPage(1)
                                            setPageInputStr('1')
                                            navigate('/mangas/1', { replace: true })
                                        }}
                                        className={`cat-toggle-chip ${active ? 'active' : ''}`}
                                    >
                                        {pill.id === '' && <BookOpen size={12} />}
                                        <span>{pill.label}</span>
                                    </button>
                                )
                            })}
                        </div>

                        <div className="d-flex flex-wrap align-items-center gap-2">
                            <button
                                type="button"
                                onClick={() => {
                                    setOrdering((prev) => (prev === '-trending' ? '-popularity' : '-trending'))
                                    setPage(1)
                                    setPageInputStr('1')
                                }}
                                className={`cat-toggle-chip ${ordering === '-trending' ? 'active' : ''}`}
                            >
                                <Flame size={12} />
                                <span>En Tendencia</span>
                            </button>

                            {isAuthenticated && (
                                <button
                                    type="button"
                                    onClick={() => setNotInMyList((prev) => !prev)}
                                    className={`cat-toggle-chip ${notInMyList ? 'active' : ''}`}
                                >
                                    <span>No en mi lista</span>
                                </button>
                            )}
                        </div>
                    </div>
                </div>

                {/* Conteo de Obras y Paginación Superior Rápida (idéntica a AnimeCatalog) */}
                <div className="d-flex justify-content-between align-items-center my-3">
                    <span className="small text-secondary d-inline-flex align-items-center gap-2" style={{ fontSize: '0.8rem' }}>
                        <span>
                            Mostrando <strong className="text-white">{mangas.length}</strong> de{' '}
                            <strong className="text-white">{totalCount.toLocaleString()}</strong> obras clasificadas
                        </span>
                        {isFetching && <Loader2 size={14} className="spin" style={{ color: acento }} />}
                    </span>

                    {totalPages > 1 && (
                        <div className="d-flex align-items-center gap-2">
                            <button
                                type="button"
                                disabled={page <= 1 || isFetching}
                                onClick={() => changePage(page - 1)}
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
                                disabled={!data?.next || page >= totalPages || isFetching}
                                onClick={() => changePage(page + 1)}
                                className="cat-nav-btn"
                                title="Página siguiente"
                            >
                                <ChevronRight size={13} />
                            </button>
                        </div>
                    )}
                </div>

                <div className="cat-divider mb-4" />

                {/* Grilla Adaptativa Unificada (MediaCard) */}
                {isLoading ? (
                    <div className="text-center py-5">
                        <Loader2 size={32} className="spin mb-3" style={{ color: acento }} />
                        <p className="small text-secondary mb-0">Cargando catálogo de manga y novelas...</p>
                    </div>
                ) : isError ? (
                    <div
                        className="p-5 text-center rounded-4"
                        style={{ background: 'var(--cat-surface)', border: '1px dashed var(--cat-border)' }}
                    >
                        <p className="text-danger mb-2 small">
                            No se pudo conectar con el catálogo de manga (/api/mangas/).
                        </p>
                        <button type="button" onClick={resetFilters} className="cat-btn-search py-1.5 px-3">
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
                            No encontramos obras con la combinación de filtros seleccionada
                        </h3>
                        <p className="small mb-3 text-secondary">
                            Prueba ajustando la búsqueda, el formato editorial o limpiando los filtros activos.
                        </p>
                        <button type="button" onClick={resetFilters} className="cat-btn-search py-1.5 px-3">
                            Ver todo el catálogo
                        </button>
                    </div>
                ) : (
                    <div className="cat-grid">
                        {mangas.map((manga) => {
                            const firstAuthor = manga.authors_data?.[0]?.name
                            const pubInfo = manga.chapters
                                ? `${manga.chapters} caps${manga.volumes ? ` · ${manga.volumes} vols` : ''}`
                                : manga.volumes
                                  ? `${manga.volumes} vols`
                                  : manga.status_display
                            const myEntry = entriesByAnilistId.get(manga.anilist_id)
                            const inList = Boolean(myEntry)
                            const statusLabel = myEntry ? ESTADO_MANGA_LABEL[myEntry.status] : null
                            const statusColor = myEntry ? ESTADO_MANGA_COLOR[myEntry.status] : undefined

                            const statusDotClass =
                                manga.status === 'RELEASING'
                                    ? 'is-releasing'
                                    : manga.status === 'FINISHED'
                                      ? 'is-finished'
                                      : manga.status === 'HIATUS'
                                        ? 'is-hiatus'
                                        : 'is-other'

                            return (
                                <MediaCard
                                    key={manga.anilist_id}
                                    title={manga.title}
                                    imageUrl={manga.image_url}
                                    score={manga.score}
                                    topLeftBadge={{
                                        label: manga.subtype_display,
                                        className: getSubtypeClass(manga.subtype),
                                    }}
                                    topRightBadge={manga.start_year || null}
                                    subtitle={firstAuthor || pubInfo}
                                    subtitleIcon={firstAuthor ? 'author' : 'book'}
                                    metaRow={
                                        <div
                                            className="d-flex align-items-center justify-content-between text-secondary"
                                            style={{ fontSize: '10.5px' }}
                                        >
                                            <span className="d-inline-flex align-items-center gap-1 text-truncate">
                                                <span className={`manga-status-dot ${statusDotClass}`} />
                                                <span>{pubInfo}</span>
                                            </span>
                                        </div>
                                    }
                                    inList={inList}
                                    listStatusLabel={statusLabel}
                                    listStatusColor={statusColor}
                                    justAdded={addedMangaId === manga.anilist_id}
                                    onOpenDetail={() => openMangaDetail(manga)}
                                    onQuickAdd={(e) => handleQuickAdd(manga, e)}
                                />
                            )
                        })}
                    </div>
                )}

                {/* Paginación Inferior Dinámica Unificada */}
                {totalPages > 1 && mangas.length > 0 && (
                    <div className="cat-bottom-pagination-bar py-4 mt-3 border-top border-dark">
                        <button
                            type="button"
                            disabled={page <= 1 || isFetching}
                            onClick={() => changePage(page - 1)}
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

                                if (item === page) {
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
                                        onClick={() => changePage(item)}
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
                            disabled={!data?.next || page >= totalPages || isFetching}
                            onClick={() => changePage(page + 1)}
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

export default MangaCatalog
