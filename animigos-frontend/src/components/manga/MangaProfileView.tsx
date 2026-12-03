import React, { useState, useMemo, useEffect } from 'react'
import {
    ArrowLeft,
    BookOpen,
    Calendar,
    ExternalLink,
    Eye,
    EyeOff,
    Film,
    Heart,
    Layers,
    Loader2,
    PenTool,
    Star,
    Tag,
    Users,
} from 'lucide-react'
import { useMangaDetailQuery } from '../../hooks/useManga'
import { useThemeAccent } from '../../hooks/useThemeAccent'
import type { ApiMangaData, MangaAuthorItem, MangaRelationItem } from '../../services/mangaApi'
import { AnimeStaffView } from '../catalogo/AnimeStaffView'
import { navigate } from '../../utils/navigation'
import '../catalogo/catalogo.css'
import './manga.css'

interface MangaProfileViewProps {
    mangaId: number
    initialManga?: ApiMangaData | null
    onBack?: () => void
    onSelectManga?: (nextMangaId: number, initial?: ApiMangaData) => void
    onSelectAnime?: (malId: number) => void
    onFilterByGenreOrTag?: (term: string, isTag?: boolean) => void
    backLabel?: string
}

export const MangaProfileView: React.FC<MangaProfileViewProps> = ({
    mangaId,
    initialManga = null,
    onBack,
    onSelectManga,
    onSelectAnime,
    onFilterByGenreOrTag,
    backLabel = 'Volver al catálogo de Manga',
}) => {
    const { acento } = useThemeAccent()
    const { data: fetchedManga, isLoading } = useMangaDetailQuery(mangaId)
    const manga = fetchedManga || initialManga

    const [selectedAuthor, setSelectedAuthor] = useState<MangaAuthorItem | null>(null)
    const [showSpoilers, setShowSpoilers] = useState(false)
    const [revealedSynSpoilers, setRevealedSynSpoilers] = useState<Record<number, boolean>>({})

    useEffect(() => {
        setSelectedAuthor(null)
        setShowSpoilers(false)
        setRevealedSynSpoilers({})
    }, [mangaId])

    const { visibleTags, spoilerCount } = useMemo(() => {
        const raw = manga?.tags_data || []
        let spoilers = 0
        const filtered = raw.filter((t) => {
            if (!t?.name) return false
            if (t.spoiler) {
                spoilers += 1
                return showSpoilers
            }
            return true
        })
        return { visibleTags: filtered.slice(0, 24), spoilerCount: spoilers }
    }, [manga?.tags_data, showSpoilers])

    const animeAdaptations = useMemo(
        () => (fetchedManga?.relations_data || []).filter((r) => r.media_type === 'ANIME' && r.mal_id),
        [fetchedManga?.relations_data]
    )

    const mangaRelations = useMemo(
        () => (fetchedManga?.relations_data || []).filter((r) => r.media_type === 'MANGA'),
        [fetchedManga?.relations_data]
    )

    if (selectedAuthor) {
        return (
            <div
                className="cat-root py-3 px-2 px-md-4"
                style={{ '--cat-acento': acento } as React.CSSProperties}
            >
                <div className="container-xxl">
                    <AnimeStaffView
                        staffId={selectedAuthor.id}
                        animeTitle={manga?.title || 'Manga'}
                        initialStaff={{
                            id: selectedAuthor.id,
                            name: selectedAuthor.name,
                            native_name: selectedAuthor.native_name,
                            image_url: selectedAuthor.image_url || '',
                            role: selectedAuthor.role || 'Story & Art',
                            role_display: selectedAuthor.role_display,
                            category: 'author',
                        }}
                        onBack={() => setSelectedAuthor(null)}
                        onSelectAnime={(malId) => {
                            if (onSelectAnime) {
                                onSelectAnime(malId)
                            } else {
                                navigate(`/anime/${malId}`)
                            }
                        }}
                        onSelectManga={(nextMangaId) => {
                            setSelectedAuthor(null)
                            if (onSelectManga) {
                                onSelectManga(nextMangaId)
                            } else {
                                navigate(`/manga/${nextMangaId}`)
                            }
                        }}
                    />
                </div>
            </div>
        )
    }

    if (isLoading && !manga) {
        return (
            <div
                className="cat-root d-flex flex-column align-items-center justify-content-center py-5"
                style={{ '--cat-acento': acento, minHeight: '65vh' } as React.CSSProperties}
            >
                <Loader2 size={36} className="spin mb-3" style={{ color: acento }} />
                <p className="text-secondary small mb-0">Sincronizando ficha completa del manga...</p>
            </div>
        )
    }

    if (!manga) {
        return (
            <div
                className="cat-root py-5 text-center"
                style={{ '--cat-acento': acento } as React.CSSProperties}
            >
                <p className="text-light fw-semibold mb-3">No se encontró la ficha solicitada.</p>
                {onBack && (
                    <button type="button" onClick={onBack} className="cat-btn-search">
                        {backLabel}
                    </button>
                )}
            </div>
        )
    }

    const numericScore =
        manga.score !== null && manga.score !== undefined && manga.score !== ''
            ? Number(manga.score)
            : null

    const synopsisText = manga.synopsis_display || manga.synopsis_es || manga.synopsis || ''

    const renderSynopsisWithSpoilers = (raw: string) => {
        if (!raw) {
            return <p className="text-secondary small mb-0">Sin sinopsis registrada para esta obra.</p>
        }
        const parts = raw.split(/(\[spoiler\][\s\S]*?\[\/spoiler\])/gi)
        return (
            <div className="text-light" style={{ fontSize: '0.88rem', lineHeight: 1.7, whiteSpace: 'pre-line' }}>
                {parts.map((part, idx) => {
                    if (part.toLowerCase().startsWith('[spoiler]') && part.toLowerCase().endsWith('[/spoiler]')) {
                        const content = part.slice(9, -10)
                        const isRev = Boolean(revealedSynSpoilers[idx])
                        return (
                            <span
                                key={idx}
                                onClick={() =>
                                    setRevealedSynSpoilers((prev) => ({ ...prev, [idx]: !prev[idx] }))
                                }
                                title={isRev ? 'Clic para ocultar spoiler' : 'Spoiler oculto — clic para revelar'}
                                className={`manga-spoiler-inline ${isRev ? 'is-revealed' : ''}`}
                            >
                                {content}
                            </span>
                        )
                    }
                    return <React.Fragment key={idx}>{part}</React.Fragment>
                })}
            </div>
        )
    }

    const handleRelationClick = (rel: MangaRelationItem) => {
        if (rel.media_type === 'ANIME' && rel.mal_id) {
            if (onSelectAnime) {
                onSelectAnime(rel.mal_id)
            } else {
                navigate(`/anime/${rel.mal_id}`)
            }
            window.scrollTo({ top: 0, behavior: 'smooth' })
            return
        }
        if (rel.media_type === 'MANGA' && rel.anilist_id) {
            if (onSelectManga) {
                onSelectManga(rel.anilist_id)
            } else {
                navigate(`/manga/${rel.anilist_id}`)
            }
            window.scrollTo({ top: 0, behavior: 'smooth' })
        }
    }

    const statusDotClass =
        manga.status === 'RELEASING'
            ? 'is-releasing'
            : manga.status === 'FINISHED'
              ? 'is-finished'
              : manga.status === 'HIATUS'
                ? 'is-hiatus'
                : 'is-other'

    const authors = fetchedManga?.authors_data || manga.authors_data || []
    const characters = fetchedManga?.characters_data || []
    const readingLinks = fetchedManga?.external_links || []

    return (
        <div
            className="cat-root py-3 px-2 px-md-4"
            style={{ '--cat-acento': acento } as React.CSSProperties}
        >
            <div className="container-xxl d-flex flex-column gap-3">
                {/* Botón superior de retorno */}
                <div>
                    <button
                        type="button"
                        onClick={() => {
                            if (onBack) onBack()
                            else navigate('/mangas')
                        }}
                        className="cat-toggle-chip"
                    >
                        <ArrowLeft size={14} />
                        <span>{backLabel}</span>
                    </button>
                </div>

                {/* Cabecera Hero */}
                <section className="manga-hero-card">
                    <div
                        className="manga-hero-banner"
                        style={{
                            backgroundImage: manga.banner_url
                                ? `url(${manga.banner_url})`
                                : manga.image_url
                                  ? `url(${manga.image_url})`
                                  : undefined,
                            filter: manga.banner_url ? 'none' : 'blur(18px) scale(1.08)',
                        }}
                    />

                    <div className="manga-hero-content">
                        <img
                            src={manga.image_url}
                            alt={manga.title}
                            className="manga-hero-poster"
                        />

                        <div className="flex-grow-1 min-w-0">
                            <div className="d-flex flex-wrap align-items-center gap-2 mb-2">
                                <span
                                    className="px-2.5 py-1 rounded-pill fw-bold text-uppercase"
                                    style={{
                                        fontSize: '0.7rem',
                                        backgroundColor: acento,
                                        color: '#0b0b10',
                                        letterSpacing: '0.05em',
                                    }}
                                >
                                    {manga.subtype_display || 'Manga'}
                                </span>

                                <span className="cat-toggle-chip" style={{ cursor: 'default' }}>
                                    <span className={`manga-status-dot ${statusDotClass}`} />
                                    <span>{manga.status_display}</span>
                                </span>

                                {manga.start_year && (
                                    <span className="cat-toggle-chip" style={{ cursor: 'default' }}>
                                        <Calendar size={12} />
                                        <span>
                                            {manga.start_year}
                                            {manga.end_year && manga.end_year !== manga.start_year
                                                ? ` – ${manga.end_year}`
                                                : manga.status === 'RELEASING'
                                                  ? ' – Presente'
                                                  : ''}
                                        </span>
                                    </span>
                                )}
                            </div>

                            <h1 className="fw-bold text-white mb-1" style={{ fontSize: 'clamp(1.35rem, 2.6vw, 2rem)' }}>
                                {manga.title}
                            </h1>

                            {(manga.title_english || manga.title_native) && (
                                <div className="text-secondary small d-flex flex-wrap gap-2 mb-2">
                                    {manga.title_english && manga.title_english !== manga.title && (
                                        <span>{manga.title_english}</span>
                                    )}
                                    {manga.title_native && (
                                        <span className="opacity-75">· {manga.title_native}</span>
                                    )}
                                </div>
                            )}

                            {/* Géneros accionables */}
                            {manga.genres && manga.genres.length > 0 && (
                                <div className="d-flex flex-wrap gap-1.5 mt-2">
                                    {manga.genres.map((g) => (
                                        <button
                                            key={g}
                                            type="button"
                                            onClick={() => onFilterByGenreOrTag?.(g, false)}
                                            className="cat-toggle-chip"
                                            title={`Filtrar catálogo de manga por ${g}`}
                                        >
                                            {g}
                                        </button>
                                    ))}
                                </div>
                            )}
                        </div>
                    </div>
                </section>

                {/* Franja de métricas editoriales */}
                <section className="manga-stats-strip">
                    <div className="manga-stat-box">
                        <span className="manga-stat-label">Puntuación Media</span>
                        <span className="manga-stat-value">
                            <Star size={16} fill="#fcd34d" stroke="#fcd34d" />
                            <span>{numericScore ? numericScore.toFixed(2) : 'S/C'}</span>
                        </span>
                    </div>

                    <div className="manga-stat-box">
                        <span className="manga-stat-label">Capítulos</span>
                        <span className="manga-stat-value">
                            <BookOpen size={15} style={{ color: acento }} />
                            <span>
                                {manga.chapters
                                    ? manga.chapters.toLocaleString()
                                    : manga.status === 'RELEASING'
                                      ? 'En emisión'
                                      : '—'}
                            </span>
                        </span>
                    </div>

                    <div className="manga-stat-box">
                        <span className="manga-stat-label">Volúmenes / Tomos</span>
                        <span className="manga-stat-value">
                            <Layers size={15} style={{ color: acento }} />
                            <span>{manga.volumes ? manga.volumes.toLocaleString() : '—'}</span>
                        </span>
                    </div>

                    <div className="manga-stat-box">
                        <span className="manga-stat-label">Lectores</span>
                        <span className="manga-stat-value">
                            <Users size={15} className="text-info" />
                            <span>{(manga.popularity || 0).toLocaleString()}</span>
                        </span>
                    </div>

                    <div className="manga-stat-box">
                        <span className="manga-stat-label">Favoritos</span>
                        <span className="manga-stat-value">
                            <Heart size={15} className="text-danger" />
                            <span>{(manga.favourites || 0).toLocaleString()}</span>
                        </span>
                    </div>
                </section>

                {/* Sinopsis */}
                <section className="manga-section-card">
                    <div className="manga-section-title">
                        <BookOpen size={16} style={{ color: acento }} />
                        <span>Sinopsis</span>
                    </div>
                    {renderSynopsisWithSpoilers(synopsisText)}
                </section>

                {/* Plataformas Oficiales de Lectura */}
                {readingLinks.length > 0 && (
                    <section className="manga-section-card">
                        <div className="manga-section-title">
                            <ExternalLink size={16} style={{ color: acento }} />
                            <span>Plataformas Oficiales y Sitios de Lectura</span>
                        </div>
                        <div className="d-flex flex-wrap gap-2">
                            {readingLinks.map((lk) => (
                                <a
                                    key={lk.url}
                                    href={lk.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="manga-reading-link"
                                    style={{
                                        borderColor: lk.color ? `${lk.color}66` : undefined,
                                    }}
                                >
                                    {lk.icon ? (
                                        <img
                                            src={lk.icon}
                                            alt={lk.site}
                                            style={{ width: 16, height: 16, borderRadius: 4, objectFit: 'contain' }}
                                        />
                                    ) : (
                                        <BookOpen size={14} style={{ color: lk.color || acento }} />
                                    )}
                                    <span>{lk.site}</span>
                                    {lk.language && (
                                        <span className="text-secondary" style={{ fontSize: '0.68rem' }}>
                                            ({lk.language})
                                        </span>
                                    )}
                                    <ExternalLink size={12} className="opacity-75" />
                                </a>
                            ))}
                        </div>
                    </section>
                )}

                {/* Autores y Mangakas (conectados con AnimeStaffView) */}
                {authors.length > 0 && (
                    <section className="manga-section-card">
                        <div className="manga-section-title">
                            <PenTool size={16} style={{ color: acento }} />
                            <span>Autores y Equipo Creativo ({authors.length})</span>
                        </div>
                        <div className="manga-author-grid">
                            {authors.map((author) => (
                                <button
                                    key={author.id}
                                    type="button"
                                    onClick={() => {
                                        setSelectedAuthor(author)
                                        window.scrollTo({ top: 0, behavior: 'smooth' })
                                    }}
                                    className="manga-author-card"
                                >
                                    {author.image_url ? (
                                        <img
                                            src={author.image_url}
                                            alt={author.name}
                                            loading="lazy"
                                            className="manga-author-avatar"
                                        />
                                    ) : (
                                        <div className="manga-author-avatar d-flex align-items-center justify-content-center text-secondary">
                                            <PenTool size={18} />
                                        </div>
                                    )}
                                    <div className="min-w-0">
                                        <div className="fw-bold text-white text-truncate" style={{ fontSize: '0.84rem' }}>
                                            {author.name}
                                        </div>
                                        {author.native_name && (
                                            <div className="text-secondary text-truncate" style={{ fontSize: '0.72rem' }}>
                                                {author.native_name}
                                            </div>
                                        )}
                                        <div
                                            className="fw-semibold mt-0.5 text-truncate"
                                            style={{ fontSize: '0.72rem', color: acento }}
                                        >
                                            {author.role_display}
                                        </div>
                                    </div>
                                </button>
                            ))}
                        </div>
                    </section>
                )}

                {/* Adaptaciones al Anime (navegación cruzada directa a /anime/:mal_id) */}
                {animeAdaptations.length > 0 && (
                    <section className="manga-section-card">
                        <div className="manga-section-title">
                            <Film size={16} style={{ color: acento }} />
                            <span>Adaptaciones al Anime en Animigos ({animeAdaptations.length})</span>
                        </div>
                        <div className="manga-relations-grid">
                            {animeAdaptations.map((rel) => (
                                <button
                                    key={`anime-${rel.anilist_id}`}
                                    type="button"
                                    onClick={() => handleRelationClick(rel)}
                                    className="manga-relation-card"
                                >
                                    <img
                                        src={rel.image_url}
                                        alt={rel.title}
                                        loading="lazy"
                                        className="manga-relation-poster"
                                    />
                                    <div className="min-w-0 d-flex flex-column justify-content-center">
                                        <div className="d-flex align-items-center gap-1.5 mb-1">
                                            <span
                                                className="px-2 py-0.5 rounded-pill fw-bold"
                                                style={{
                                                    fontSize: '0.65rem',
                                                    backgroundColor: 'rgba(56, 189, 248, 0.16)',
                                                    color: '#38bdf8',
                                                }}
                                            >
                                                Anime · {rel.format_display}
                                            </span>
                                            {rel.year && (
                                                <span className="text-secondary" style={{ fontSize: '0.7rem' }}>
                                                    {rel.year}
                                                </span>
                                            )}
                                        </div>
                                        <div className="fw-bold text-white text-truncate" style={{ fontSize: '0.84rem' }}>
                                            {rel.title}
                                        </div>
                                        <div className="text-secondary small" style={{ fontSize: '0.73rem' }}>
                                            {rel.relation_type_display}
                                            {rel.score ? ` · ★ ${rel.score.toFixed(2)}` : ''}
                                        </div>
                                    </div>
                                </button>
                            ))}
                        </div>
                    </section>
                )}

                {/* Otras obras impresas de la franquicia */}
                {mangaRelations.length > 0 && (
                    <section className="manga-section-card">
                        <div className="manga-section-title">
                            <Layers size={16} style={{ color: acento }} />
                            <span>Obras Relacionadas de la Franquicia ({mangaRelations.length})</span>
                        </div>
                        <div className="manga-relations-grid">
                            {mangaRelations.map((rel) => (
                                <button
                                    key={`manga-${rel.anilist_id}`}
                                    type="button"
                                    onClick={() => handleRelationClick(rel)}
                                    className="manga-relation-card"
                                >
                                    <img
                                        src={rel.image_url}
                                        alt={rel.title}
                                        loading="lazy"
                                        className="manga-relation-poster"
                                    />
                                    <div className="min-w-0 d-flex flex-column justify-content-center">
                                        <div className="d-flex align-items-center gap-1.5 mb-1">
                                            <span
                                                className="px-2 py-0.5 rounded-pill fw-bold"
                                                style={{
                                                    fontSize: '0.65rem',
                                                    backgroundColor: 'rgba(168, 85, 247, 0.16)',
                                                    color: '#c084fc',
                                                }}
                                            >
                                                {rel.format_display}
                                            </span>
                                            {rel.year && (
                                                <span className="text-secondary" style={{ fontSize: '0.7rem' }}>
                                                    {rel.year}
                                                </span>
                                            )}
                                        </div>
                                        <div className="fw-bold text-white text-truncate" style={{ fontSize: '0.84rem' }}>
                                            {rel.title}
                                        </div>
                                        <div className="text-secondary small" style={{ fontSize: '0.73rem' }}>
                                            {rel.relation_type_display}
                                            {rel.score ? ` · ★ ${rel.score.toFixed(2)}` : ''}
                                        </div>
                                    </div>
                                </button>
                            ))}
                        </div>
                    </section>
                )}

                {/* Personajes Principales y Secundarios */}
                {characters.length > 0 && (
                    <section className="manga-section-card">
                        <div className="manga-section-title">
                            <Users size={16} style={{ color: acento }} />
                            <span>Personajes ({characters.length})</span>
                        </div>
                        <div className="manga-char-grid">
                            {characters.map((ch) => (
                                <div key={ch.id} className="manga-char-card">
                                    <img
                                        src={ch.image_url}
                                        alt={ch.name}
                                        loading="lazy"
                                        className="manga-char-avatar"
                                    />
                                    <div className="min-w-0">
                                        <div className="fw-bold text-white text-truncate" style={{ fontSize: '0.8rem' }}>
                                            {ch.name}
                                        </div>
                                        <div className="text-secondary" style={{ fontSize: '0.7rem' }}>
                                            {ch.role_display}
                                        </div>
                                        {ch.favourites > 0 && (
                                            <div className="text-secondary d-flex align-items-center gap-1" style={{ fontSize: '0.68rem' }}>
                                                <Heart size={10} className="text-danger" />
                                                <span>{ch.favourites.toLocaleString()}</span>
                                            </div>
                                        )}
                                    </div>
                                </div>
                            ))}
                        </div>
                    </section>
                )}

                {/* Tags Temáticos con filtro de Spoilers */}
                {(visibleTags.length > 0 || spoilerCount > 0) && (
                    <section className="manga-section-card">
                        <div className="d-flex align-items-center justify-content-between flex-wrap gap-2 mb-3">
                            <div className="manga-section-title mb-0">
                                <Tag size={16} style={{ color: acento }} />
                                <span>Temas y Tropos Narrativos</span>
                            </div>

                            {spoilerCount > 0 && (
                                <button
                                    type="button"
                                    onClick={() => setShowSpoilers((prev) => !prev)}
                                    className="cat-toggle-chip"
                                >
                                    {showSpoilers ? <EyeOff size={13} /> : <Eye size={13} />}
                                    <span>
                                        {showSpoilers
                                            ? 'Ocultar spoilers'
                                            : `Mostrar spoilers (${spoilerCount})`}
                                    </span>
                                </button>
                            )}
                        </div>

                        <div className="d-flex flex-wrap gap-1.5">
                            {visibleTags.map((t) => (
                                <button
                                    key={t.name}
                                    type="button"
                                    onClick={() => onFilterByGenreOrTag?.(t.name, true)}
                                    className="cat-toggle-chip"
                                    style={
                                        t.spoiler
                                            ? { borderColor: 'rgba(244, 63, 94, 0.45)', color: '#fda4af' }
                                            : undefined
                                    }
                                >
                                    <span>{t.name}</span>
                                    {t.rank > 0 && (
                                        <span className="opacity-50" style={{ fontSize: '0.66rem' }}>
                                            {t.rank}%
                                        </span>
                                    )}
                                </button>
                            ))}
                        </div>
                    </section>
                )}

                {isLoading && (
                    <div className="d-flex align-items-center justify-content-center gap-2 py-2 text-secondary small">
                        <Loader2 size={14} className="spin" />
                        <span>Cargando personajes, autores y relaciones...</span>
                    </div>
                )}
            </div>
        </div>
    )
}
