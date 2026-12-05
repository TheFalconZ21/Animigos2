import React, { useEffect, useMemo, useState } from 'react'
import {
    ArrowLeft,
    BookOpen,
    Briefcase,
    Calendar,
    ExternalLink,
    Eye,
    EyeOff,
    Film,
    GitFork,
    Heart,
    Loader2,
    PenTool,
    Plus,
    Tag,
    Trash2,
    Users,
} from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { useMangaDetailQuery } from '../../hooks/useManga'
import { useMyList } from '../../hooks/useMyList'
import { useMyMangaList } from '../../hooks/useMyMangaList'
import { useThemeAccent } from '../../hooks/useThemeAccent'
import type { ApiMangaData, MangaAuthorItem, MangaRelationItem } from '../../services/mangaApi'
import {
    ESTADO_MANGA_LABEL,
    type EstadoMangaLista,
} from '../../services/mangaListApi'
import { getTagDescription } from '../../shared/tagDescriptions'
import { navigate } from '../../utils/navigation'
import { AnimeStaffView } from '../catalogo/AnimeStaffView'
import { ESCALA_NOTAS } from '../mi-lista/mi-lista-data'
import { MangaReaderModal } from './reader/MangaReaderModal'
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

const ANIME_STATUS_LABELS: Record<string, string> = {
    visto: 'Visto',
    viendo: 'Viendo',
    pendiente: 'Pendiente',
    esperando: 'Esperando estreno',
    dropeado: 'Dropeado',
}

export const MangaProfileView: React.FC<MangaProfileViewProps> = ({
    mangaId,
    initialManga = null,
    onBack,
    onSelectManga,
    onSelectAnime,
    onFilterByGenreOrTag,
    backLabel = 'Volver al Catálogo de Manga',
}) => {
    const { acento } = useThemeAccent()
    const { isAuthenticated } = useAuth()
    const { data: fetchedManga, isLoading } = useMangaDetailQuery(mangaId)
    const manga = fetchedManga || initialManga

    const {
        entriesByAnilistId,
        agregarManga,
        actualizarManga,
        quitarManga,
    } = useMyMangaList()
    const { filas: animeListEntries } = useMyList()

    const animeStatusMap = useMemo(() => {
        const m = new Map<number, string>()
        for (const f of animeListEntries) {
            m.set(Number(f.malId), ANIME_STATUS_LABELS[f.estado] || f.estado)
        }
        return m
    }, [animeListEntries])

    const myEntry = manga ? entriesByAnilistId.get(manga.anilist_id) : undefined

    const [activeTab, setActiveTab] = useState<'details' | 'characters'>('details')
    const [selectedAuthor, setSelectedAuthor] = useState<MangaAuthorItem | null>(null)
    const [showSpoilers, setShowSpoilers] = useState(false)
    const [hoveredTag, setHoveredTag] = useState<string | null>(null)
    const [revealedSynSpoilers, setRevealedSynSpoilers] = useState<Record<number, boolean>>({})
    const [savingList, setSavingList] = useState(false)
    const [readerOpen, setReaderOpen] = useState(false)

    const [localCh, setLocalCh] = useState<string>('0')
    const [localVol, setLocalVol] = useState<string>('0')

    useEffect(() => {
        setActiveTab('details')
        setSelectedAuthor(null)
        setShowSpoilers(false)
        setHoveredTag(null)
        setRevealedSynSpoilers({})
    }, [mangaId])

    useEffect(() => {
        setLocalCh(String(myEntry?.chapters_read ?? 0))
        setLocalVol(String(myEntry?.volumes_read ?? 0))
    }, [myEntry?.chapters_read, myEntry?.volumes_read])

    const { mainTags, secondaryTags, spoilerCount } = useMemo(() => {
        const raw = manga?.tags_data || []
        let spoilers = 0
        const visible = raw.filter((t) => {
            if (!t?.name) return false
            if (t.spoiler) {
                spoilers += 1
                return showSpoilers
            }
            return true
        })
        const main = visible.filter((t) => (t.rank ?? 0) >= 72).slice(0, 16)
        const sec = visible.filter((t) => (t.rank ?? 0) < 72).slice(0, 18)
        return { mainTags: main, secondaryTags: sec, spoilerCount: spoilers }
    }, [manga?.tags_data, showSpoilers])

    const animeAdaptations = useMemo(
        () => (fetchedManga?.relations_data || []).filter((r) => r.media_type === 'ANIME' && r.mal_id),
        [fetchedManga?.relations_data]
    )

    const mangaRelations = useMemo(
        () => (fetchedManga?.relations_data || []).filter((r) => r.media_type === 'MANGA'),
        [fetchedManga?.relations_data]
    )

    const requireAuth = (): boolean => {
        if (isAuthenticated) return true
        const dialog = document.getElementById('loginDialog') as HTMLDialogElement | null
        dialog?.showModal()
        return false
    }

    const handleAddToMyList = async (statusVal: EstadoMangaLista) => {
        if (!manga || !requireAuth()) return
        setSavingList(true)
        try {
            await agregarManga({
                anilist_id: manga.anilist_id,
                mal_id: manga.mal_id ?? null,
                status: statusVal,
                chapters_read: statusVal === 'leido' && manga.chapters ? manga.chapters : 0,
                volumes_read: statusVal === 'leido' && manga.volumes ? manga.volumes : 0,
                title: manga.title,
                image_url: manga.image_url,
                chapters: manga.chapters ?? null,
                volumes: manga.volumes ?? null,
                format: manga.format,
                country_of_origin: manga.country_of_origin,
                manga,
            })
        } finally {
            setSavingList(false)
        }
    }

    const handleUpdateStatus = async (nextStatus: EstadoMangaLista) => {
        if (!manga || !myEntry) return
        const updates: { status: EstadoMangaLista; chapters_read?: number; volumes_read?: number } = {
            status: nextStatus,
        }
        if (nextStatus === 'leido') {
            if (manga.chapters) updates.chapters_read = manga.chapters
            if (manga.volumes) updates.volumes_read = manga.volumes
        }
        await actualizarManga(manga.anilist_id, updates)
    }

    const handleStepChapters = async (delta: number) => {
        if (!manga || !myEntry) return
        const maxCh = manga.chapters || 99999
        const next = Math.max(0, Math.min(maxCh, (myEntry.chapters_read || 0) + delta))
        setLocalCh(String(next))
        const nextStatus: EstadoMangaLista =
            manga.chapters && next >= manga.chapters
                ? 'leido'
                : myEntry.status === 'pendiente' && next > 0
                  ? 'leyendo'
                  : myEntry.status
        await actualizarManga(manga.anilist_id, { chapters_read: next, status: nextStatus })
    }

    const handleCommitChapters = async () => {
        if (!manga || !myEntry) return
        const maxCh = manga.chapters || 99999
        const parsed = Math.max(0, Math.min(maxCh, parseInt(localCh, 10) || 0))
        setLocalCh(String(parsed))
        const nextStatus: EstadoMangaLista =
            manga.chapters && parsed >= manga.chapters
                ? 'leido'
                : myEntry.status === 'pendiente' && parsed > 0
                  ? 'leyendo'
                  : myEntry.status
        await actualizarManga(manga.anilist_id, { chapters_read: parsed, status: nextStatus })
    }

    const handleStepVolumes = async (delta: number) => {
        if (!manga || !myEntry) return
        const maxVol = manga.volumes || 9999
        const next = Math.max(0, Math.min(maxVol, (myEntry.volumes_read || 0) + delta))
        setLocalVol(String(next))
        await actualizarManga(manga.anilist_id, { volumes_read: next })
    }

    const handleCommitVolumes = async () => {
        if (!manga || !myEntry) return
        const maxVol = manga.volumes || 9999
        const parsed = Math.max(0, Math.min(maxVol, parseInt(localVol, 10) || 0))
        setLocalVol(String(parsed))
        await actualizarManga(manga.anilist_id, { volumes_read: parsed })
    }

    const handleUpdateScore = async (raw: string) => {
        if (!manga || !myEntry) return
        const parsed = raw === '' ? null : Math.max(1, Math.min(10, parseInt(raw, 10)))
        await actualizarManga(manga.anilist_id, { score: parsed })
    }

    const handleToggleFavorite = async () => {
        if (!manga || !myEntry) return
        await actualizarManga(manga.anilist_id, { is_favorite: !myEntry.is_favorite })
    }

    const handleRemoveFromMyList = async () => {
        if (!manga || !myEntry) return
        setSavingList(true)
        try {
            await quitarManga(manga.anilist_id)
        } finally {
            setSavingList(false)
        }
    }

    const handleReaderChapterProgress = async (chapterNum: number) => {
        if (!manga || !isAuthenticated) return
        if (!myEntry) {
            await agregarManga({
                anilist_id: manga.anilist_id,
                mal_id: manga.mal_id ?? null,
                status: manga.chapters && chapterNum >= manga.chapters ? 'leido' : 'leyendo',
                chapters_read: chapterNum,
                title: manga.title,
                image_url: manga.image_url,
                chapters: manga.chapters ?? null,
                volumes: manga.volumes ?? null,
                format: manga.format,
                country_of_origin: manga.country_of_origin,
                manga,
            })
            return
        }
        if (chapterNum > (myEntry.chapters_read || 0)) {
            const done = Boolean(manga.chapters && chapterNum >= manga.chapters)
            await actualizarManga(manga.anilist_id, {
                chapters_read: chapterNum,
                status: done ? 'leido' : myEntry.status === 'pendiente' ? 'leyendo' : myEntry.status,
            })
        }
    }

    if (selectedAuthor) {
        return (
            <section
                className="cat-root py-4 px-3 px-md-4"
                style={{ '--cat-acento': acento, '--ml-acento': acento } as React.CSSProperties}
            >
                <div className="container" style={{ maxWidth: '1240px' }}>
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
                            if (onSelectAnime) onSelectAnime(malId)
                            else navigate(`/anime/${malId}`)
                        }}
                        onSelectManga={(nextMangaId) => {
                            setSelectedAuthor(null)
                            if (onSelectManga) onSelectManga(nextMangaId)
                            else navigate(`/manga/${nextMangaId}`)
                        }}
                    />
                </div>
            </section>
        )
    }

    if (isLoading && !manga) {
        return (
            <section
                className="cat-root d-flex flex-column align-items-center justify-content-center py-5"
                style={{ '--cat-acento': acento, minHeight: '65vh' } as React.CSSProperties}
            >
                <Loader2 size={36} className="spin mb-3" style={{ color: acento }} />
                <p className="text-secondary small mb-0">Sincronizando ficha completa del manga...</p>
            </section>
        )
    }

    if (!manga) {
        return (
            <section
                className="cat-root py-5 text-center"
                style={{ '--cat-acento': acento } as React.CSSProperties}
            >
                <p className="text-light fw-semibold mb-3">No se encontró la ficha solicitada.</p>
                {onBack && (
                    <button type="button" onClick={onBack} className="cat-btn-search">
                        {backLabel}
                    </button>
                )}
            </section>
        )
    }

    const numericScore =
        manga.score !== null && manga.score !== undefined && manga.score !== ''
            ? Number(manga.score)
            : null

    const synopsisText = manga.synopsis_display || manga.synopsis_es || manga.synopsis || ''
    const authors = fetchedManga?.authors_data || manga.authors_data || []
    const characters = fetchedManga?.characters_data || []
    const readingLinks = fetchedManga?.external_links || []
    const isNovel = manga.subtype === 'NOVEL' || manga.format === 'NOVEL'

    const renderSynopsisWithSpoilers = (raw: string) => {
        if (!raw) {
            return <p className="anime-profile-synopsis mb-0">Sin sinopsis registrada para esta obra.</p>
        }
        const parts = raw.split(/(\[spoiler\][\s\S]*?\[\/spoiler\])/gi)
        return (
            <p className="anime-profile-synopsis mb-0">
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
            </p>
        )
    }

    const handleRelationClick = (rel: MangaRelationItem) => {
        if (rel.media_type === 'ANIME' && rel.mal_id) {
            if (onSelectAnime) onSelectAnime(rel.mal_id)
            else navigate(`/anime/${rel.mal_id}`)
            window.scrollTo({ top: 0, behavior: 'smooth' })
            return
        }
        if (rel.media_type === 'MANGA' && rel.anilist_id) {
            if (onSelectManga) onSelectManga(rel.anilist_id)
            else navigate(`/manga/${rel.anilist_id}`)
            window.scrollTo({ top: 0, behavior: 'smooth' })
        }
    }

    return (
        <section
            className="cat-root py-4 px-3 px-md-4"
            style={{ '--cat-acento': acento, '--ml-acento': acento } as React.CSSProperties}
        >
            <div className="container" style={{ maxWidth: '1240px' }}>
                {/* Barra de navegación superior (Unificada con AnimeProfileView) */}
                <div className="d-flex align-items-center justify-content-between flex-wrap gap-2 mb-3">
                    <button
                        type="button"
                        onClick={() => (onBack ? onBack() : navigate('/mangas'))}
                        className="anime-profile-back-btn"
                    >
                        <ArrowLeft size={15} />
                        <span>{backLabel}</span>
                    </button>

                    <div className="small text-secondary font-mono" style={{ fontSize: '0.75rem' }}>
                        Área de Manga &rsaquo; {manga.subtype_display || 'Manga'} &rsaquo;{' '}
                        <span className="text-white">{manga.title}</span>
                    </div>
                </div>

                {/* Cabecera Hero tipo Perfil con Banner sutil (Unificada con AnimeProfileView) */}
                <div className="anime-profile-hero mb-4">
                    <div
                        className="anime-profile-hero-bg"
                        style={{
                            backgroundImage: `url(${manga.banner_url || manga.image_url})`,
                        }}
                    />
                    <div className="anime-profile-hero-overlay" />

                    <div className="anime-profile-hero-content">
                        <div className="d-flex flex-wrap align-items-center gap-2 mb-1">
                            <span className="anime-profile-format-pill">
                                {manga.subtype_display || 'Manga'}
                            </span>
                            {manga.start_year && (
                                <span className="anime-profile-season-pill">
                                    <Calendar size={12} /> {manga.start_year}
                                    {manga.end_year && manga.end_year !== manga.start_year
                                        ? ` – ${manga.end_year}`
                                        : manga.status === 'RELEASING'
                                          ? ' – Presente'
                                          : ''}
                                </span>
                            )}
                            {authors[0] && (
                                <button
                                    type="button"
                                    className="anime-profile-studio-pill"
                                    onClick={() => setSelectedAuthor(authors[0])}
                                >
                                    <PenTool size={12} /> {authors[0].name}
                                </button>
                            )}
                            {myEntry && (
                                <span className="media-bridge-status-pill">
                                    En Mi Lista: <strong style={{ color: acento }}>{ESTADO_MANGA_LABEL[myEntry.status]}</strong>
                                </span>
                            )}
                        </div>
                        <h1 className="anime-profile-main-title">{manga.title}</h1>
                        {(manga.title_english || manga.title_native) && (
                            <div className="anime-profile-subtitles">
                                {manga.title_english && manga.title_english !== manga.title && (
                                    <span>{manga.title_english}</span>
                                )}
                                {manga.title_native && <span className="opacity-75">{manga.title_native}</span>}
                            </div>
                        )}
                    </div>
                </div>

                {/* Layout de 2 Columnas (Unificado con AnimeProfileView) */}
                <div className="anime-profile-grid">
                    {/* ================= COLUMNA IZQUIERDA (SIDEBAR) ================= */}
                    <aside className="anime-profile-sidebar">
                        {/* 1. Póster Oficial */}
                        <div className="anime-profile-poster-card">
                            <img
                                src={manga.image_url}
                                alt={manga.title}
                                className="anime-profile-poster-img"
                            />
                        </div>

                        {/* 2. Panel de Estado en Mi Lista de Manga */}
                        <div className="anime-profile-panel">
                            <div className="anime-profile-panel-title">Mi Lista</div>

                            {!myEntry ? (
                                <div className="d-flex flex-column gap-2">
                                    <button
                                        type="button"
                                        disabled={savingList}
                                        onClick={() => handleAddToMyList('pendiente')}
                                        className="cat-btn-search w-100 py-2 d-flex align-items-center justify-content-center gap-2"
                                    >
                                        <Plus size={15} />
                                        <span>{savingList ? 'Guardando...' : 'Añadir a Mi Lista'}</span>
                                    </button>
                                    <div
                                        style={{
                                            display: 'grid',
                                            gridTemplateColumns: '1fr 1fr',
                                            gap: '0.4rem',
                                        }}
                                    >
                                        <button
                                            type="button"
                                            disabled={savingList}
                                            onClick={() => handleAddToMyList('leyendo')}
                                            className="anime-profile-mini-btn"
                                        >
                                            Marcar Leyendo
                                        </button>
                                        <button
                                            type="button"
                                            disabled={savingList}
                                            onClick={() => handleAddToMyList('leido')}
                                            className="anime-profile-mini-btn"
                                        >
                                            Marcar Leído
                                        </button>
                                    </div>

                                    <button
                                        type="button"
                                        onClick={() => setReaderOpen(true)}
                                        className="anime-profile-btn-ver mt-1"
                                        title={`Abrir visor ligero para ${manga.title}`}
                                    >
                                        <BookOpen size={13} />
                                        <span>Abrir Visor Ligero</span>
                                    </button>
                                </div>
                            ) : (
                                <div className="d-flex flex-column gap-2.5">
                                    <div className="d-flex align-items-center justify-content-between">
                                        <span className="anime-profile-field-label">Estado:</span>
                                        <select
                                            className="cat-select py-1 px-2"
                                            style={{ width: '165px', fontSize: '0.78rem' }}
                                            value={myEntry.status}
                                            onChange={(e) => {
                                                if (e.target.value === 'eliminar') {
                                                    void handleRemoveFromMyList()
                                                } else {
                                                    void handleUpdateStatus(e.target.value as EstadoMangaLista)
                                                }
                                            }}
                                        >
                                            <option value="leyendo">🟢 Leyendo</option>
                                            <option value="leido">🔵 Leído</option>
                                            <option value="pendiente">⚪ Pendiente</option>
                                            <option value="pausado">🟡 Pausado</option>
                                            <option value="dropeado">🔴 Dropeado</option>
                                            <option value="eliminar">🗑️ Quitar de Mi Lista</option>
                                        </select>
                                    </div>

                                    <div className="d-flex align-items-center justify-content-between">
                                        <span className="anime-profile-field-label">Capítulos:</span>
                                        <div className="d-flex align-items-center gap-1.5">
                                            <button
                                                type="button"
                                                onClick={() => handleStepChapters(-1)}
                                                className="anime-profile-ep-minus"
                                                disabled={(myEntry.chapters_read || 0) <= 0}
                                                title="Restar 1 capítulo leído"
                                            >
                                                -
                                            </button>
                                            <input
                                                type="text"
                                                inputMode="numeric"
                                                pattern="[0-9]*"
                                                value={localCh}
                                                onChange={(e) => setLocalCh(e.target.value.replace(/[^0-9]/g, ''))}
                                                onBlur={handleCommitChapters}
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Enter') void handleCommitChapters()
                                                }}
                                                className="anime-profile-ep-input"
                                                title="Capítulos leídos"
                                            />
                                            <span className="small text-secondary font-mono px-1">
                                                / {manga.chapters || '?'}
                                            </span>
                                            <button
                                                type="button"
                                                onClick={() => handleStepChapters(1)}
                                                className="anime-profile-ep-plus"
                                                title="Sumar 1 capítulo leído"
                                            >
                                                +
                                            </button>
                                        </div>
                                    </div>

                                    <div className="d-flex align-items-center justify-content-between">
                                        <span className="anime-profile-field-label">Tomos:</span>
                                        <div className="d-flex align-items-center gap-1.5">
                                            <button
                                                type="button"
                                                onClick={() => handleStepVolumes(-1)}
                                                className="anime-profile-ep-minus"
                                                disabled={(myEntry.volumes_read || 0) <= 0}
                                                title="Restar 1 tomo leído"
                                            >
                                                -
                                            </button>
                                            <input
                                                type="text"
                                                inputMode="numeric"
                                                pattern="[0-9]*"
                                                value={localVol}
                                                onChange={(e) => setLocalVol(e.target.value.replace(/[^0-9]/g, ''))}
                                                onBlur={handleCommitVolumes}
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Enter') void handleCommitVolumes()
                                                }}
                                                className="anime-profile-ep-input"
                                                title="Volúmenes / tomos leídos"
                                            />
                                            <span className="small text-secondary font-mono px-1">
                                                / {manga.volumes || '?'}
                                            </span>
                                            <button
                                                type="button"
                                                onClick={() => handleStepVolumes(1)}
                                                className="anime-profile-ep-plus"
                                                title="Sumar 1 tomo leído"
                                            >
                                                +
                                            </button>
                                        </div>
                                    </div>

                                    <div className="d-flex align-items-center justify-content-between">
                                        <span className="anime-profile-field-label">Tu Nota:</span>
                                        <select
                                            className="cat-select py-1 px-2"
                                            style={{ width: '145px', fontSize: '0.78rem' }}
                                            value={myEntry.score ?? ''}
                                            onChange={(e) => handleUpdateScore(e.target.value)}
                                        >
                                            <option value="">Sin calificar</option>
                                            {[10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((n) => (
                                                <option key={n} value={n}>
                                                    ({n}) {ESCALA_NOTAS[n]}
                                                </option>
                                            ))}
                                        </select>
                                    </div>

                                    <button
                                        type="button"
                                        onClick={handleToggleFavorite}
                                        className={`anime-profile-fav-btn ${myEntry.is_favorite ? 'active' : ''}`}
                                    >
                                        <Heart
                                            size={14}
                                            fill={myEntry.is_favorite ? '#f43f5e' : 'none'}
                                            color={myEntry.is_favorite ? '#f43f5e' : 'currentColor'}
                                        />
                                        <span>
                                            {myEntry.is_favorite ? 'En tus Obras Favoritas' : 'Añadir a Favoritos'}
                                        </span>
                                    </button>

                                    <button
                                        type="button"
                                        onClick={() => setReaderOpen(true)}
                                        className="anime-profile-btn-ver"
                                        title={`Abrir visor ligero para ${manga.title}`}
                                    >
                                        <BookOpen size={13} />
                                        <span>Abrir Visor Ligero</span>
                                    </button>

                                    <button
                                        type="button"
                                        onClick={handleRemoveFromMyList}
                                        disabled={savingList}
                                        className="anime-profile-remove-btn"
                                        title="Quitar esta obra de tu lista"
                                    >
                                        <Trash2 size={13} />
                                        <span>{savingList ? 'Quitando...' : 'Quitar de Mi Lista'}</span>
                                    </button>
                                </div>
                            )}
                        </div>

                        {/* 2.5 Plataformas Legales de Lectura */}
                        {readingLinks.length > 0 && (
                            <div className="anime-profile-panel">
                                <div className="anime-profile-panel-title">Dónde Leer Oficialmente</div>
                                <div className="anime-streaming-list">
                                    {readingLinks.map((lk) => (
                                        <a
                                            key={lk.url}
                                            href={lk.url}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="anime-streaming-item"
                                            style={{ '--sp-brand': lk.color || acento } as React.CSSProperties}
                                            title={`Leer ${manga.title} en ${lk.site}`}
                                        >
                                            <div className="anime-streaming-left">
                                                <span className="anime-streaming-icon-box">
                                                    {lk.icon ? (
                                                        <img src={lk.icon} alt={lk.site} />
                                                    ) : (
                                                        <BookOpen size={11} color="#ffffff" />
                                                    )}
                                                </span>
                                                <span className="anime-streaming-name">{lk.site}</span>
                                            </div>
                                            <span className="anime-streaming-action">
                                                <span>Leer</span>
                                                <ExternalLink size={12} />
                                            </span>
                                        </a>
                                    ))}
                                </div>
                            </div>
                        )}

                        {/* 3. Títulos Alternativos */}
                        <div className="anime-profile-panel">
                            <div className="anime-profile-panel-title">Títulos Alternativos</div>
                            <div className="anime-profile-info-list">
                                <div className="anime-profile-info-row">
                                    <span className="anime-profile-info-key">Inglés:</span>
                                    <span className="anime-profile-info-val">
                                        {manga.title_english || manga.title}
                                    </span>
                                </div>
                                {manga.title_native && (
                                    <div className="anime-profile-info-row">
                                        <span className="anime-profile-info-key">Original:</span>
                                        <span className="anime-profile-info-val">{manga.title_native}</span>
                                    </div>
                                )}
                            </div>
                        </div>

                        {/* 4. Ficha de Información Editorial */}
                        <div className="anime-profile-panel">
                            <div className="anime-profile-panel-title">Información</div>
                            <div className="anime-profile-info-list">
                                <div className="anime-profile-info-row">
                                    <span className="anime-profile-info-key">Formato:</span>
                                    <span className="anime-profile-info-val">{manga.subtype_display}</span>
                                </div>
                                <div className="anime-profile-info-row">
                                    <span className="anime-profile-info-key">Capítulos:</span>
                                    <span className="anime-profile-info-val">
                                        {manga.chapters ? manga.chapters.toLocaleString() : 'En publicación'}
                                    </span>
                                </div>
                                <div className="anime-profile-info-row">
                                    <span className="anime-profile-info-key">Volúmenes:</span>
                                    <span className="anime-profile-info-val">
                                        {manga.volumes ? manga.volumes.toLocaleString() : '—'}
                                    </span>
                                </div>
                                <div className="anime-profile-info-row">
                                    <span className="anime-profile-info-key">Estado:</span>
                                    <span className="anime-profile-info-val">{manga.status_display}</span>
                                </div>
                                <div className="anime-profile-info-row">
                                    <span className="anime-profile-info-key">Inicio:</span>
                                    <span className="anime-profile-info-val">{manga.start_year || 'N/A'}</span>
                                </div>
                                {authors.length > 0 && (
                                    <div className="anime-profile-info-row">
                                        <span className="anime-profile-info-key">Autor/Arte:</span>
                                        <span className="anime-profile-info-val d-inline-flex flex-wrap gap-1">
                                            {authors.slice(0, 3).map((au, i) => (
                                                <React.Fragment key={au.id}>
                                                    <button
                                                        type="button"
                                                        className="anime-profile-inline-link"
                                                        onClick={() => setSelectedAuthor(au)}
                                                    >
                                                        {au.name}
                                                    </button>
                                                    {i < Math.min(authors.length, 3) - 1 && (
                                                        <span className="text-secondary">,</span>
                                                    )}
                                                </React.Fragment>
                                            ))}
                                        </span>
                                    </div>
                                )}
                            </div>
                        </div>
                    </aside>

                    {/* ================= COLUMNA DERECHA (MAIN CONTENT) ================= */}
                    <div className="anime-profile-main">
                        {/* Barra de Métricas Destacadas unificada con AnimeProfileView */}
                        <div className="anime-profile-score-banner mb-3">
                            <div className="anime-profile-score-box">
                                <span className="anime-profile-score-label">SCORE</span>
                                <span className="anime-profile-score-number">
                                    {numericScore ? numericScore.toFixed(2) : 'N/A'}
                                </span>
                                <span className="anime-profile-score-users">
                                    {(manga.favourites || 0).toLocaleString()} favoritos
                                </span>
                            </div>

                            <div className="anime-profile-score-divider" />

                            <div className="anime-profile-metrics-strip">
                                <div className="d-flex flex-wrap align-items-center gap-4">
                                    <div className="anime-profile-metric-item">
                                        <span className="text-secondary">Lectores</span>{' '}
                                        <strong className="text-white">
                                            {(manga.popularity || 0).toLocaleString()}
                                        </strong>
                                    </div>
                                    <div className="anime-profile-metric-item">
                                        <span className="text-secondary">Capítulos</span>{' '}
                                        <strong className="text-white">{manga.chapters || '—'}</strong>
                                    </div>
                                    <div className="anime-profile-metric-item">
                                        <span className="text-secondary">Tomos</span>{' '}
                                        <strong className="text-white">{manga.volumes || '—'}</strong>
                                    </div>
                                </div>

                                <div className="anime-profile-submeta-links">
                                    {manga.start_year && <span>{manga.start_year}</span>}
                                    <span>{manga.subtype_display}</span>
                                    <span>{manga.status_display}</span>
                                </div>
                            </div>
                        </div>

                        {/* Pestañas del perfil */}
                        <div className="anime-profile-tabs mb-3">
                            <button
                                type="button"
                                className={`anime-profile-tab ${activeTab === 'details' ? 'active' : ''}`}
                                onClick={() => setActiveTab('details')}
                            >
                                Detalles, Adaptaciones &amp; Taxonomía
                            </button>
                            <button
                                type="button"
                                className={`anime-profile-tab ${activeTab === 'characters' ? 'active' : ''}`}
                                onClick={() => setActiveTab('characters')}
                            >
                                <Users size={14} /> Personajes &amp; Autores ({characters.length + authors.length})
                            </button>
                        </div>

                        {activeTab === 'details' && (
                            <div className="d-flex flex-column gap-3">
                                {/* Sinopsis completa con spoilers ocultables */}
                                <div className="anime-profile-section-card">
                                    <h3 className="anime-profile-section-heading">Sinopsis</h3>
                                    {renderSynopsisWithSpoilers(synopsisText)}
                                </div>

                                {/* Puente Manga -> Anime (Adaptaciones en Animigos + estado cruzado en Mi Lista) */}
                                {animeAdaptations.length > 0 && (
                                    <div className="anime-profile-section-card">
                                        <div className="d-flex align-items-center justify-content-between flex-wrap gap-2 mb-2">
                                            <h3 className="anime-profile-section-heading mb-0 d-flex align-items-center gap-2">
                                                <Film size={15} style={{ color: acento }} />
                                                <span>Adaptaciones al Anime en Animigos</span>
                                            </h3>
                                            {myEntry && (
                                                <span className="media-bridge-status-pill">
                                                    Tu Manga: <strong>{ESTADO_MANGA_LABEL[myEntry.status]}</strong>
                                                </span>
                                            )}
                                        </div>
                                        <p className="small text-secondary mb-3" style={{ fontSize: '0.78rem' }}>
                                            Salta directamente a la ficha del anime adaptado y revisa de un vistazo tu estado sincronizado en ambas listas.
                                        </p>

                                        <div className="anime-profile-relations-grid">
                                            {animeAdaptations.map((rel) => {
                                                const animeListState = rel.mal_id ? animeStatusMap.get(rel.mal_id) : undefined
                                                const mangaListState = myEntry ? ESTADO_MANGA_LABEL[myEntry.status] : null
                                                return (
                                                    <div
                                                        key={`anime-${rel.anilist_id}`}
                                                        className="anime-relation-card"
                                                        onClick={() => handleRelationClick(rel)}
                                                        role="button"
                                                        tabIndex={0}
                                                        onKeyDown={(e) => {
                                                            if (e.key === 'Enter' || e.key === ' ') {
                                                                e.preventDefault()
                                                                handleRelationClick(rel)
                                                            }
                                                        }}
                                                    >
                                                        <div className="anime-relation-poster-wrap">
                                                            <img
                                                                src={rel.image_url}
                                                                alt={rel.title}
                                                                className="anime-relation-poster-img"
                                                                loading="lazy"
                                                            />
                                                        </div>
                                                        <div className="anime-relation-info">
                                                            <div className="anime-relation-badge-row d-flex flex-wrap gap-1">
                                                                <span className="anime-relation-badge relation-adaptation">
                                                                    {rel.relation_type_display} ({rel.format_display})
                                                                </span>
                                                                {(animeListState || mangaListState) && (
                                                                    <span className="media-bridge-status-pill">
                                                                        Anime: {animeListState || 'No en lista'}
                                                                        {mangaListState ? ` · Manga: ${mangaListState}` : ''}
                                                                    </span>
                                                                )}
                                                            </div>
                                                            <div className="anime-relation-title">{rel.title}</div>
                                                            <div className="anime-relation-meta">
                                                                {rel.year && <span>{rel.year}</span>}
                                                                {rel.score && <span>· ★ {rel.score.toFixed(2)}</span>}
                                                            </div>
                                                        </div>
                                                    </div>
                                                )
                                            })}
                                        </div>
                                    </div>
                                )}

                                {/* Taxonomía de AniList & Géneros con control de Spoilers (unificado con AnimeProfileView) */}
                                <div className="anime-profile-section-card">
                                    <div className="d-flex align-items-center justify-content-between flex-wrap gap-2 mb-3">
                                        <div>
                                            <h3 className="anime-profile-section-heading mb-0 border-0 pb-0">
                                                Taxonomía de AniList &amp; Géneros
                                            </h3>
                                            <p className="small text-secondary mb-0" style={{ fontSize: '0.76rem' }}>
                                                Haz clic en cualquier etiqueta para explorar obras similares, o pasa el cursor sobre <strong>i</strong> para leer su definición libre de spoilers.
                                            </p>
                                        </div>

                                        {spoilerCount > 0 && (
                                            <button
                                                type="button"
                                                onClick={() => setShowSpoilers((prev) => !prev)}
                                                className="anime-profile-spoiler-btn"
                                            >
                                                {showSpoilers ? <EyeOff size={13} /> : <Eye size={13} />}
                                                <span>
                                                    {showSpoilers
                                                        ? 'Ocultar tags con spoiler'
                                                        : `Mostrar ${spoilerCount} tags de trama`}
                                                </span>
                                            </button>
                                        )}
                                    </div>

                                    {manga.genres && manga.genres.length > 0 && (
                                        <div className="mb-3">
                                            <div className="anime-profile-tag-group-title">Géneros:</div>
                                            <div className="d-flex flex-wrap gap-2">
                                                {manga.genres.map((g) => (
                                                    <div key={g} className="position-relative d-inline-flex">
                                                        <button
                                                            type="button"
                                                            className="anime-profile-tag-chip genre"
                                                            onClick={() => onFilterByGenreOrTag?.(g, false)}
                                                        >
                                                            <span>{g}</span>
                                                            <span
                                                                className="anime-profile-tag-info-dot"
                                                                onMouseEnter={(e) => {
                                                                    e.stopPropagation()
                                                                    setHoveredTag(`genre_${g}`)
                                                                }}
                                                                onMouseLeave={() => setHoveredTag(null)}
                                                            >
                                                                i
                                                            </span>
                                                        </button>
                                                        {hoveredTag === `genre_${g}` && (
                                                            <div className="anime-tag-info-popover">
                                                                <div className="anime-tag-info-popover-title">{g}</div>
                                                                <p className="anime-tag-info-popover-desc mb-0">
                                                                    {getTagDescription(g, 'Genre', true)}
                                                                </p>
                                                            </div>
                                                        )}
                                                    </div>
                                                ))}
                                            </div>
                                        </div>
                                    )}

                                    {mainTags.length > 0 && (
                                        <div className="mb-3">
                                            <div className="anime-profile-tag-group-title">
                                                Main Tags (Relevancia &ge; 72%):
                                            </div>
                                            <div className="d-flex flex-wrap gap-2">
                                                {mainTags.map((t) => (
                                                    <div key={t.name} className="position-relative d-inline-flex">
                                                        <button
                                                            type="button"
                                                            className="anime-profile-tag-chip main"
                                                            onClick={() => onFilterByGenreOrTag?.(t.name, true)}
                                                        >
                                                            <Tag size={11} className="opacity-75" />
                                                            <span>{t.name}</span>
                                                            {t.rank > 0 && (
                                                                <span className="anime-profile-tag-rank">{t.rank}%</span>
                                                            )}
                                                            <span
                                                                className="anime-profile-tag-info-dot"
                                                                onMouseEnter={(e) => {
                                                                    e.stopPropagation()
                                                                    setHoveredTag(`main_${t.name}`)
                                                                }}
                                                                onMouseLeave={() => setHoveredTag(null)}
                                                            >
                                                                i
                                                            </span>
                                                        </button>
                                                        {hoveredTag === `main_${t.name}` && (
                                                            <div className="anime-tag-info-popover">
                                                                <div className="anime-tag-info-popover-title">
                                                                    {t.name} ({t.rank}%)
                                                                </div>
                                                                <p className="anime-tag-info-popover-desc mb-0">
                                                                    {getTagDescription(t.name, t.category, true)}
                                                                </p>
                                                            </div>
                                                        )}
                                                    </div>
                                                ))}
                                            </div>
                                        </div>
                                    )}

                                    {secondaryTags.length > 0 && (
                                        <div>
                                            <div className="anime-profile-tag-group-title">Secondary Tags:</div>
                                            <div className="d-flex flex-wrap gap-2">
                                                {secondaryTags.map((t) => (
                                                    <div key={t.name} className="position-relative d-inline-flex">
                                                        <button
                                                            type="button"
                                                            className="anime-profile-tag-chip secondary"
                                                            onClick={() => onFilterByGenreOrTag?.(t.name, true)}
                                                        >
                                                            <span>{t.name}</span>
                                                            {t.rank > 0 && (
                                                                <span className="anime-profile-tag-rank">{t.rank}%</span>
                                                            )}
                                                        </button>
                                                    </div>
                                                ))}
                                            </div>
                                        </div>
                                    )}
                                </div>

                                {/* Obras Impresas Relacionadas de la Franquicia */}
                                {mangaRelations.length > 0 && (
                                    <div className="anime-profile-section-card">
                                        <h3 className="anime-profile-section-heading d-flex align-items-center gap-2">
                                            <GitFork size={15} style={{ color: acento }} />
                                            <span>Obras Relacionadas de la Franquicia ({mangaRelations.length})</span>
                                        </h3>
                                        <div className="anime-profile-relations-grid">
                                            {mangaRelations.map((rel) => {
                                                const relEntry = entriesByAnilistId.get(rel.anilist_id)
                                                return (
                                                    <div
                                                        key={`manga-${rel.anilist_id}`}
                                                        className="anime-relation-card"
                                                        onClick={() => handleRelationClick(rel)}
                                                        role="button"
                                                        tabIndex={0}
                                                    >
                                                        <div className="anime-relation-poster-wrap">
                                                            <img
                                                                src={rel.image_url}
                                                                alt={rel.title}
                                                                className="anime-relation-poster-img"
                                                                loading="lazy"
                                                            />
                                                        </div>
                                                        <div className="anime-relation-info">
                                                            <div className="anime-relation-badge-row d-flex flex-wrap gap-1">
                                                                <span className="anime-relation-badge relation-other">
                                                                    {rel.relation_type_display} ({rel.format_display})
                                                                </span>
                                                                {relEntry && (
                                                                    <span className="media-bridge-status-pill">
                                                                        {ESTADO_MANGA_LABEL[relEntry.status]}
                                                                    </span>
                                                                )}
                                                            </div>
                                                            <div className="anime-relation-title">{rel.title}</div>
                                                            <div className="anime-relation-meta">
                                                                {rel.year && <span>{rel.year}</span>}
                                                                {rel.score && <span>· ★ {rel.score.toFixed(2)}</span>}
                                                            </div>
                                                        </div>
                                                    </div>
                                                )
                                            })}
                                        </div>
                                    </div>
                                )}
                            </div>
                        )}

                        {activeTab === 'characters' && (
                            <div className="anime-profile-section-card">
                                <h3 className="anime-profile-section-heading mb-3">
                                    Personajes de {manga.title} ({characters.length})
                                </h3>
                                {characters.length === 0 ? (
                                    <p className="small text-secondary mb-0">
                                        {isLoading
                                            ? 'Sincronizando personajes...'
                                            : 'No hay personajes registrados para esta obra.'}
                                    </p>
                                ) : (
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
                                                        <div
                                                            className="text-secondary d-flex align-items-center gap-1"
                                                            style={{ fontSize: '0.68rem' }}
                                                        >
                                                            <Heart size={10} className="text-danger" />
                                                            <span>{ch.favourites.toLocaleString()}</span>
                                                        </div>
                                                    )}
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                )}

                                {authors.length > 0 && (
                                    <div className="mt-4 pt-3" style={{ borderTop: '1px solid rgba(255, 255, 255, 0.08)' }}>
                                        <h3 className="anime-profile-section-heading mb-3 d-flex align-items-center gap-2">
                                            <Briefcase size={15} style={{ color: acento }} />
                                            <span>Autores y Equipo Creativo ({authors.length})</span>
                                        </h3>
                                        <div className="anime-staff-grid">
                                            {authors.map((au) => (
                                                <div
                                                    key={au.id}
                                                    onClick={() => {
                                                        setSelectedAuthor(au)
                                                        window.scrollTo({ top: 0, behavior: 'smooth' })
                                                    }}
                                                    role="button"
                                                    tabIndex={0}
                                                    className="anime-va-card-clickable d-flex align-items-center gap-3 p-2 rounded-3"
                                                >
                                                    {au.image_url ? (
                                                        <img
                                                            src={au.image_url}
                                                            alt={au.name}
                                                            loading="lazy"
                                                            className="anime-char-avatar"
                                                        />
                                                    ) : (
                                                        <div className="anime-char-avatar d-flex align-items-center justify-content-center text-secondary">
                                                            <PenTool size={16} />
                                                        </div>
                                                    )}
                                                    <div className="overflow-hidden flex-grow-1">
                                                        <div className="small fw-bold text-white text-truncate">
                                                            {au.name}
                                                        </div>
                                                        {au.native_name && (
                                                            <div
                                                                className="small text-secondary text-truncate"
                                                                style={{ fontSize: '0.7rem' }}
                                                            >
                                                                {au.native_name}
                                                            </div>
                                                        )}
                                                        <div className="mt-1">
                                                            <span className="anime-staff-role-pill is-author">
                                                                {au.role_display}
                                                            </span>
                                                        </div>
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                </div>
            </div>

            <MangaReaderModal
                open={readerOpen}
                onClose={() => setReaderOpen(false)}
                mangaTitle={manga.title}
                mangaAltTitle={manga.title_english}
                isNovel={isNovel}
                currentChapterRead={myEntry?.chapters_read || 0}
                totalChapters={manga.chapters}
                accentColor={acento}
                onChapterProgress={isAuthenticated ? handleReaderChapterProgress : undefined}
            />
        </section>
    )
}
