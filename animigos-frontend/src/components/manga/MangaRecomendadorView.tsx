import React, { useEffect, useMemo, useState } from 'react'
import {
    BookOpen,
    Check,
    ChevronDown,
    Info,
    Plus,
    RefreshCw,
    SlidersHorizontal,
    Sparkles,
    Star,
    Tag,
    Wand2,
    X,
} from 'lucide-react'
import {
    fetchMangaRecommendations,
    upsertMyMangaEntry,
    type MangaRecommendationItem,
} from '../../services/mangaApi'
import { ProfesorDoki, type DokiExpression } from '../doki/ProfesorDoki'
import '../recomendador/recomendador.css'

interface MangaRecomendadorViewProps {
    mode?: 'manga' | 'novel'
    onOpenMangaDetail: (mangaId: number) => void
}

const ORIGIN_OPTIONS = [
    { id: 'ALL', label: '✨ Cualquier origen' },
    { id: 'MANGA', label: '🇯🇵 Manga' },
    { id: 'MANHWA', label: '🇰🇷 Manhwa' },
    { id: 'MANHUA', label: '🇨🇳 Manhua' },
    { id: 'PORNHWA', label: '🔞 Pornhwa (+18)' },
]

const GENRE_OPTIONS = [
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

const TROPE_OPTIONS = [
    'Isekai',
    'Reincarnation',
    'Martial Arts',
    'Dungeon',
    'Time Manipulation',
    'Revenge',
    'Found Family',
    'Anti-Hero',
    'School',
    'Villainess',
    'Survival',
    'Cultivation',
]

const STATUS_OPTIONS = [
    { id: '', label: '✨ Cualquier estado' },
    { id: 'FINISHED', label: 'Finalizados (para maratonear)' },
    { id: 'RELEASING', label: 'En publicación activa' },
]

export const MangaRecomendadorView: React.FC<MangaRecomendadorViewProps> = ({
    mode = 'manga',
    onOpenMangaDetail,
}) => {
    const isNovel = mode === 'novel'
    const acento = isNovel ? '#f59e0b' : '#e8508f'

    const [formato, setFormato] = useState('ALL')
    const [selectedGenres, setSelectedGenres] = useState<string[]>([])
    const [selectedTropes, setSelectedTropes] = useState<string[]>([])
    const [statusPref, setStatusPref] = useState('')
    const [expandedFilter, setExpandedFilter] = useState<'format' | 'genre' | 'trope' | 'status' | null>(null)
    const [results, setResults] = useState<MangaRecommendationItem[]>([])
    const [loading, setLoading] = useState(false)
    const [offset, setOffset] = useState(0)
    const [addedIds, setAddedIds] = useState<number[]>([])

    const toggleItem = (arr: string[], val: string, setter: (v: string[]) => void) => {
        setter(arr.includes(val) ? arr.filter((x) => x !== val) : [...arr, val])
    }

    const runRecommend = async (opts?: {
        nextFormato?: string
        nextGenres?: string[]
        nextTropes?: string[]
        nextStatus?: string
    }) => {
        setLoading(true)
        try {
            const effFormato = isNovel ? 'NOVEL' : (opts?.nextFormato ?? formato)
            const effGenres = opts?.nextGenres ?? selectedGenres
            const effTropes = opts?.nextTropes ?? selectedTropes
            const effStatus = opts?.nextStatus ?? statusPref

            const res = await fetchMangaRecommendations({
                formato: effFormato,
                include_adult: effFormato === 'PORNHWA',
                genres: effGenres,
                tropes: effTropes,
                status: effStatus,
                limit: 20,
            })
            setResults(res.results)
            setOffset(0)
        } catch (err) {
            console.error(err)
        } finally {
            setLoading(false)
        }
    }

    useEffect(() => {
        setFormato('ALL')
        setSelectedGenres([])
        setSelectedTropes([])
        setStatusPref('')
        setExpandedFilter(null)
        runRecommend({
            nextFormato: isNovel ? 'NOVEL' : 'ALL',
            nextGenres: [],
            nextTropes: [],
            nextStatus: '',
        })
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [mode])

    const isSurpriseMode =
        formato === 'ALL' &&
        selectedGenres.length === 0 &&
        selectedTropes.length === 0 &&
        !statusPref

    const handleSurpriseReset = () => {
        setFormato('ALL')
        setSelectedGenres([])
        setSelectedTropes([])
        setStatusPref('')
        setExpandedFilter(null)
        runRecommend({
            nextFormato: isNovel ? 'NOVEL' : 'ALL',
            nextGenres: [],
            nextTropes: [],
            nextStatus: '',
        })
    }

    const rotateNextFive = () => {
        if (results.length <= 5) {
            runRecommend()
            return
        }
        setOffset((prev) => (prev + 5 >= results.length ? 0 : prev + 5))
    }

    const visibleFive = useMemo(() => {
        if (results.length <= 5) return results
        const slice = results.slice(offset, offset + 5)
        if (slice.length < 5) {
            return [...slice, ...results.slice(0, 5 - slice.length)]
        }
        return slice
    }, [results, offset])

    const handleAddToList = async (m: MangaRecommendationItem) => {
        const keyId = m.id || m.anilist_id || 0
        if (!keyId || addedIds.includes(keyId)) return
        try {
            await upsertMyMangaEntry({
                manga_id: m.id,
                anilist_id: m.anilist_id ?? undefined,
                status: 'pendiente',
            })
            setAddedIds((prev) => [...prev, keyId])
        } catch (err) {
            const msg = err instanceof Error ? err.message : ''
            if (msg.includes('sesión') || msg.includes('credenciales') || msg.includes('401')) {
                const dialog = document.getElementById('loginDialog') as HTMLDialogElement | null
                dialog?.showModal()
            }
            console.error(err)
        }
    }

    const dokiGuide = useMemo<{ expression: DokiExpression; text: React.ReactNode }>(() => {
        if (loading) {
            return {
                expression: 'pensando',
                text: (
                    <>
                        Buscando tus <strong>5 mejores {isNovel ? 'novelas ligeras' : 'lecturas'}</strong>{' '}
                        combinando géneros, tropos y el ranking unificado...
                    </>
                ),
            }
        }
        if (!isSurpriseMode) {
            return {
                expression: 'idea_encontrada',
                text: (
                    <>
                        ¡Excelente combinación! He filtrado estas <strong>5 alternativas</strong> según
                        tus preferencias de {isNovel ? 'novela ligera' : 'manga, manhwa y manhua'}.
                        Pulsa <strong>"Otras 5 alternativas"</strong> para rotar resultados.
                    </>
                ),
            }
        }
        return {
            expression: 'explicando',
            text: (
                <>
                    Ajusta abajo los filtros de{' '}
                    <strong>{isNovel ? 'géneros, tropos y estado' : 'origen, géneros, tropos y estado'}</strong>{' '}
                    para encontrar tu próxima obsesión, o déjame elegir por ti con{' '}
                    <strong>"Sorpréndeme"</strong>.
                </>
            ),
        }
    }, [loading, isSurpriseMode, isNovel])

    const activeFormatLabel =
        ORIGIN_OPTIONS.find((o) => o.id === formato)?.label || '✨ Cualquier origen'
    const activeStatusLabel =
        STATUS_OPTIONS.find((s) => s.id === statusPref)?.label || '✨ Cualquier estado'

    return (
        <section
            className="ml-root py-4 px-3 px-md-5"
            style={{ '--rec-accent': acento, '--ml-acento': acento } as React.CSSProperties}
        >
            <div className="recomendador-page container" style={{ maxWidth: '1240px' }}>
                <header className="rec-calibrated-header mb-4">
                    <div className="d-flex flex-wrap align-items-center justify-content-between gap-3 mb-3">
                        <h1 className="rec-main-heading mb-0">
                            {isNovel ? 'Recomendador de Novelas Ligeras' : 'Recomendador de Manga'}
                        </h1>
                        <button
                            type="button"
                            className="rec-recalibrate-btn"
                            onClick={() => runRecommend()}
                            disabled={loading}
                        >
                            <Sparkles size={15} /> Actualizar recomendaciones
                        </button>
                    </div>

                    <ProfesorDoki
                        expression={dokiGuide.expression}
                        dialogue={dokiGuide.text}
                        size="md"
                        className="mb-0"
                    />
                </header>

                {/* Barra de Preferencias igual al Recomendador de Anime */}
                <section className="rec-preferences-bar mb-4">
                    <div className="rec-preferences-top d-flex flex-wrap align-items-center justify-content-between gap-3 mb-3">
                        <div className="d-flex align-items-center gap-2">
                            <SlidersHorizontal size={16} style={{ color: acento }} />
                            <span className="rec-pref-section-label">
                                Preferencias de recomendación
                            </span>
                        </div>

                        <div className="d-flex align-items-center gap-2 flex-wrap">
                            <button
                                type="button"
                                className={`rec-surprise-btn ${isSurpriseMode ? 'active' : ''}`}
                                style={
                                    isSurpriseMode
                                        ? {
                                              backgroundColor: acento,
                                              borderColor: acento,
                                              color: '#fff',
                                          }
                                        : undefined
                                }
                                onClick={handleSurpriseReset}
                            >
                                <Wand2 size={15} /> Sorpréndeme
                            </button>

                            <button
                                type="button"
                                className="rec-rotate-btn"
                                onClick={rotateNextFive}
                                disabled={loading}
                            >
                                <RefreshCw size={14} className={loading ? 'rec-spin' : ''} />
                                Otras 5 alternativas
                            </button>
                        </div>
                    </div>

                    <div className="position-relative">
                        <div className="rec-collapsible-filters-bar">
                            {!isNovel && (
                                <button
                                    type="button"
                                    onClick={() =>
                                        setExpandedFilter((prev) => (prev === 'format' ? null : 'format'))
                                    }
                                    className={`rec-filter-trigger-btn ${
                                        expandedFilter === 'format' ? 'is-open' : ''
                                    } ${formato !== 'ALL' ? 'is-customized' : ''}`}
                                    aria-expanded={expandedFilter === 'format'}
                                >
                                    <BookOpen size={14} className="rec-trigger-icon" />
                                    <span className="rec-trigger-title">Origen:</span>
                                    <span className="rec-trigger-badge">{activeFormatLabel}</span>
                                    <ChevronDown
                                        size={14}
                                        className={`rec-trigger-chevron ${
                                            expandedFilter === 'format' ? 'rotated' : ''
                                        }`}
                                    />
                                </button>
                            )}

                            <button
                                type="button"
                                onClick={() =>
                                    setExpandedFilter((prev) => (prev === 'genre' ? null : 'genre'))
                                }
                                className={`rec-filter-trigger-btn ${
                                    expandedFilter === 'genre' ? 'is-open' : ''
                                } ${selectedGenres.length > 0 ? 'is-customized' : ''}`}
                                aria-expanded={expandedFilter === 'genre'}
                            >
                                <Tag size={14} className="rec-trigger-icon" />
                                <span className="rec-trigger-title">Géneros:</span>
                                <span className="rec-trigger-badge">
                                    {selectedGenres.length > 0
                                        ? selectedGenres.slice(0, 2).join(', ') +
                                          (selectedGenres.length > 2
                                              ? ` +${selectedGenres.length - 2}`
                                              : '')
                                        : '✨ Todos'}
                                </span>
                                <ChevronDown
                                    size={14}
                                    className={`rec-trigger-chevron ${
                                        expandedFilter === 'genre' ? 'rotated' : ''
                                    }`}
                                />
                            </button>

                            <button
                                type="button"
                                onClick={() =>
                                    setExpandedFilter((prev) => (prev === 'trope' ? null : 'trope'))
                                }
                                className={`rec-filter-trigger-btn ${
                                    expandedFilter === 'trope' ? 'is-open' : ''
                                } ${selectedTropes.length > 0 ? 'is-customized' : ''}`}
                                aria-expanded={expandedFilter === 'trope'}
                            >
                                <Sparkles size={14} className="rec-trigger-icon" />
                                <span className="rec-trigger-title">Tropos:</span>
                                <span className="rec-trigger-badge">
                                    {selectedTropes.length > 0
                                        ? selectedTropes.slice(0, 2).join(', ') +
                                          (selectedTropes.length > 2
                                              ? ` +${selectedTropes.length - 2}`
                                              : '')
                                        : '✨ Cualquiera'}
                                </span>
                                <ChevronDown
                                    size={14}
                                    className={`rec-trigger-chevron ${
                                        expandedFilter === 'trope' ? 'rotated' : ''
                                    }`}
                                />
                            </button>

                            <button
                                type="button"
                                onClick={() =>
                                    setExpandedFilter((prev) => (prev === 'status' ? null : 'status'))
                                }
                                className={`rec-filter-trigger-btn ${
                                    expandedFilter === 'status' ? 'is-open' : ''
                                } ${statusPref ? 'is-customized' : ''}`}
                                aria-expanded={expandedFilter === 'status'}
                            >
                                <SlidersHorizontal size={14} className="rec-trigger-icon" />
                                <span className="rec-trigger-title">Estado:</span>
                                <span className="rec-trigger-badge">{activeStatusLabel}</span>
                                <ChevronDown
                                    size={14}
                                    className={`rec-trigger-chevron ${
                                        expandedFilter === 'status' ? 'rotated' : ''
                                    }`}
                                />
                            </button>
                        </div>

                        <div
                            className={`rec-filter-dropdown-drawer ${
                                expandedFilter ? 'is-expanded' : ''
                            }`}
                        >
                            {expandedFilter === 'format' && !isNovel && (
                                <div className="rec-dropdown-content-inner">
                                    <div className="d-flex align-items-center justify-content-between mb-2">
                                        <span className="rec-dropdown-header-label">
                                            <BookOpen size={13} style={{ color: acento }} /> Selecciona el
                                            origen deseado:
                                        </span>
                                        <button
                                            type="button"
                                            onClick={() => setExpandedFilter(null)}
                                            className="rec-dropdown-close-btn"
                                        >
                                            <X size={14} />
                                        </button>
                                    </div>
                                    <div className="rec-chips-row">
                                        {ORIGIN_OPTIONS.map((opt) => {
                                            const active = formato === opt.id
                                            return (
                                                <button
                                                    key={opt.id}
                                                    type="button"
                                                    className={`rec-pref-chip ${active ? 'active' : ''}`}
                                                    style={
                                                        active
                                                            ? {
                                                                  borderColor: acento,
                                                                  backgroundColor: `color-mix(in srgb, ${acento} 20%, transparent)`,
                                                                  color: '#ffffff',
                                                              }
                                                            : undefined
                                                    }
                                                    onClick={() => {
                                                        setFormato(opt.id)
                                                        setExpandedFilter(null)
                                                        runRecommend({ nextFormato: opt.id })
                                                    }}
                                                >
                                                    {opt.label}
                                                </button>
                                            )
                                        })}
                                    </div>
                                </div>
                            )}

                            {expandedFilter === 'genre' && (
                                <div className="rec-dropdown-content-inner">
                                    <div className="d-flex align-items-center justify-content-between mb-2">
                                        <span className="rec-dropdown-header-label">
                                            <Tag size={13} style={{ color: acento }} /> Selecciona uno o
                                            más géneros:
                                        </span>
                                        <div className="d-flex align-items-center gap-2">
                                            <button
                                                type="button"
                                                className="rec-year-apply-btn"
                                                style={{ borderColor: acento }}
                                                onClick={() => {
                                                    setExpandedFilter(null)
                                                    runRecommend()
                                                }}
                                            >
                                                Aplicar
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => setExpandedFilter(null)}
                                                className="rec-dropdown-close-btn"
                                            >
                                                <X size={14} />
                                            </button>
                                        </div>
                                    </div>
                                    <div className="rec-chips-row">
                                        {GENRE_OPTIONS.map((g) => {
                                            const active = selectedGenres.includes(g)
                                            return (
                                                <button
                                                    key={g}
                                                    type="button"
                                                    className={`rec-pref-chip ${active ? 'active' : ''}`}
                                                    style={
                                                        active
                                                            ? {
                                                                  borderColor: acento,
                                                                  backgroundColor: `color-mix(in srgb, ${acento} 20%, transparent)`,
                                                                  color: '#ffffff',
                                                              }
                                                            : undefined
                                                    }
                                                    onClick={() =>
                                                        toggleItem(selectedGenres, g, setSelectedGenres)
                                                    }
                                                >
                                                    {g}
                                                </button>
                                            )
                                        })}
                                    </div>
                                </div>
                            )}

                            {expandedFilter === 'trope' && (
                                <div className="rec-dropdown-content-inner">
                                    <div className="d-flex align-items-center justify-content-between mb-2">
                                        <span className="rec-dropdown-header-label">
                                            <Sparkles size={13} style={{ color: acento }} /> Selecciona
                                            tropos y temáticas:
                                        </span>
                                        <div className="d-flex align-items-center gap-2">
                                            <button
                                                type="button"
                                                className="rec-year-apply-btn"
                                                style={{ borderColor: acento }}
                                                onClick={() => {
                                                    setExpandedFilter(null)
                                                    runRecommend()
                                                }}
                                            >
                                                Aplicar
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => setExpandedFilter(null)}
                                                className="rec-dropdown-close-btn"
                                            >
                                                <X size={14} />
                                            </button>
                                        </div>
                                    </div>
                                    <div className="rec-chips-row">
                                        {TROPE_OPTIONS.map((t) => {
                                            const active = selectedTropes.includes(t)
                                            return (
                                                <button
                                                    key={t}
                                                    type="button"
                                                    className={`rec-pref-chip ${active ? 'active' : ''}`}
                                                    style={
                                                        active
                                                            ? {
                                                                  borderColor: acento,
                                                                  backgroundColor: `color-mix(in srgb, ${acento} 20%, transparent)`,
                                                                  color: '#ffffff',
                                                              }
                                                            : undefined
                                                    }
                                                    onClick={() =>
                                                        toggleItem(selectedTropes, t, setSelectedTropes)
                                                    }
                                                >
                                                    {t}
                                                </button>
                                            )
                                        })}
                                    </div>
                                </div>
                            )}

                            {expandedFilter === 'status' && (
                                <div className="rec-dropdown-content-inner">
                                    <div className="d-flex align-items-center justify-content-between mb-2">
                                        <span className="rec-dropdown-header-label">
                                            <SlidersHorizontal size={13} style={{ color: acento }} />{' '}
                                            Estado de publicación:
                                        </span>
                                        <button
                                            type="button"
                                            onClick={() => setExpandedFilter(null)}
                                            className="rec-dropdown-close-btn"
                                        >
                                            <X size={14} />
                                        </button>
                                    </div>
                                    <div className="rec-chips-row">
                                        {STATUS_OPTIONS.map((st) => {
                                            const active = statusPref === st.id
                                            return (
                                                <button
                                                    key={st.id || 'all'}
                                                    type="button"
                                                    className={`rec-pref-chip ${active ? 'active' : ''}`}
                                                    style={
                                                        active
                                                            ? {
                                                                  borderColor: acento,
                                                                  backgroundColor: `color-mix(in srgb, ${acento} 20%, transparent)`,
                                                                  color: '#ffffff',
                                                              }
                                                            : undefined
                                                    }
                                                    onClick={() => {
                                                        setStatusPref(st.id)
                                                        setExpandedFilter(null)
                                                        runRecommend({ nextStatus: st.id })
                                                    }}
                                                >
                                                    {st.label}
                                                </button>
                                            )
                                        })}
                                    </div>
                                </div>
                            )}
                        </div>
                    </div>
                </section>

                {/* Resultados (5 alternativas) con la grilla exacta .rec-five-grid */}
                <section className="rec-results-section mb-5">
                    <div className="d-flex align-items-center justify-content-between flex-wrap gap-2 mb-3">
                        <h2 className="rec-section-title mb-0">
                            5 Alternativas para ti
                            {!isSurpriseMode && (
                                <span className="rec-active-filter-pill ms-2">
                                    {!isNovel && formato !== 'ALL' ? formato : ''}
                                    {selectedGenres.length > 0 ? ` · ${selectedGenres.join(', ')}` : ''}
                                    {selectedTropes.length > 0 ? ` · ${selectedTropes.join(', ')}` : ''}
                                </span>
                            )}
                        </h2>
                    </div>

                    {loading ? (
                        <div className="rec-loading-box py-5 text-center">
                            <div
                                className="spinner-border mb-3"
                                style={{ color: acento }}
                                role="status"
                            />
                            <p className="mb-0 text-secondary">
                                Calculando tus 5 mejores recomendaciones...
                            </p>
                        </div>
                    ) : visibleFive.length === 0 ? (
                        <div className="rec-empty-box p-5 text-center">
                            <p className="mb-3 text-secondary">
                                No encontramos suficientes obras con esa combinación exacta.
                            </p>
                            <button
                                type="button"
                                className="rec-surprise-btn active"
                                style={{ backgroundColor: acento, borderColor: acento, color: '#fff' }}
                                onClick={handleSurpriseReset}
                            >
                                <Wand2 size={15} /> Volver a "Sorpréndeme"
                            </button>
                        </div>
                    ) : (
                        <div className="rec-five-grid">
                            {visibleFive.map((m, index) => {
                                const keyId = m.id || m.anilist_id || index
                                const inList = addedIds.includes(keyId)
                                const openDetail = () =>
                                    onOpenMangaDetail(m.anilist_id || m.id || 0)

                                return (
                                    <article key={keyId} className="rec-anime-card">
                                        <div
                                            className="rec-anime-poster-wrap rec-card-clickable"
                                            onClick={openDetail}
                                            role="button"
                                            tabIndex={0}
                                            onKeyDown={(e) => e.key === 'Enter' && openDetail()}
                                            title={`Ver detalles de ${m.title}`}
                                        >
                                            <img
                                                src={m.image_url}
                                                alt={m.title}
                                                className="rec-anime-poster"
                                                loading="lazy"
                                            />
                                            <span className="rec-rank-badge">#{index + 1}</span>
                                            <span
                                                className="rec-affinity-badge"
                                                style={{ backgroundColor: acento }}
                                            >
                                                {m.match_percent}% Match
                                            </span>
                                            <span className="rec-format-badge">
                                                <BookOpen size={11} /> {m.subtype_display}
                                            </span>
                                            <div className="rec-poster-hover-overlay">
                                                <Info size={18} />
                                                <span>Ver detalles</span>
                                            </div>
                                        </div>

                                        <div className="rec-anime-body">
                                            <div className="d-flex align-items-center justify-content-between gap-2 mb-1">
                                                <span className="rec-anime-studio">
                                                    {m.authors_data?.[0]?.name || m.subtype_display}
                                                </span>
                                                {m.score && (
                                                    <span className="rec-anime-score">
                                                        <Star size={12} fill="#facc15" color="#facc15" />{' '}
                                                        {Number(m.score).toFixed(2)}
                                                    </span>
                                                )}
                                            </div>

                                            <h3
                                                className="rec-anime-title rec-clickable-title"
                                                title={`Ver detalles de ${m.title}`}
                                                onClick={openDetail}
                                                role="button"
                                                tabIndex={0}
                                                onKeyDown={(e) => e.key === 'Enter' && openDetail()}
                                            >
                                                {m.title}
                                            </h3>

                                            <div className="rec-anime-meta mb-2">
                                                {m.start_year && <span>{m.start_year}</span>}
                                                <span>
                                                    {m.start_year ? ' · ' : ''}
                                                    {m.chapters
                                                        ? `${m.chapters} caps`
                                                        : m.status_display}
                                                </span>
                                            </div>

                                            {m.match_reasons?.[0] && (
                                                <div
                                                    className="rec-match-reason-box mb-2"
                                                    onClick={openDetail}
                                                    style={{ cursor: 'pointer' }}
                                                    title="Ver detalles"
                                                >
                                                    <span>{m.match_reasons[0]}</span>
                                                </div>
                                            )}

                                            <div className="rec-tags-wrap mb-3">
                                                {(m.genres || []).slice(0, 3).map((g) => (
                                                    <span key={g} className="rec-genre-pill">
                                                        {g}
                                                    </span>
                                                ))}
                                            </div>

                                            <div className="mt-auto pt-1">
                                                <button
                                                    type="button"
                                                    className={`rec-add-list-btn w-100 ${
                                                        inList ? 'added' : ''
                                                    }`}
                                                    style={
                                                        !inList
                                                            ? { borderColor: acento }
                                                            : undefined
                                                    }
                                                    onClick={() => handleAddToList(m)}
                                                    disabled={inList}
                                                >
                                                    {inList ? (
                                                        <>
                                                            <Check size={14} /> En Mi Lista
                                                        </>
                                                    ) : (
                                                        <>
                                                            <Plus size={14} /> Agregar a Mi Lista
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
                </section>
            </div>
        </section>
    )
}
