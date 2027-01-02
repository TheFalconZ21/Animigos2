import React, { useEffect, useMemo, useState } from 'react'
import {
    ArrowLeft,
    BookOpen,
    Briefcase,
    Calendar,
    ExternalLink,
    Eye,
    EyeOff,
    GitFork,
    Heart,
    Loader2,
    PenTool,
    Plus,
    Search,
    Sparkles,
    Tag,
    Users,
    X,
} from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { useMangaDetailQuery, useMangaSimilarRecommendationsQuery } from '../../hooks/useManga'
import { useThemeAccent } from '../../hooks/useThemeAccent'
import {
    deleteMyMangaEntry,
    fetchMyMangaList,
    getMangaDisplayTitle,
    updateMyMangaEntry,
    upsertMyMangaEntry,
    type ApiMangaData,
    type EstadoListaManga,
    type MangaAuthorItem,
    type MangaCharacterItem,
    type MangaRelationItem,
    type UserMangaEntryItem,
} from '../../services/mangaApi'
import { getTagDescription } from '../../shared/tagDescriptions'
import { navigate, handleSpaLinkClick } from '../../utils/navigation'
import { ESCALA_NOTAS } from '../mi-lista/mi-lista-data'
import { AnimeStaffView } from '../catalogo/AnimeStaffView'
import { AnimeCharacterView } from '../catalogo/AnimeCharacterView'
import { MangaReaderModal } from './reader/MangaReaderModal'
import '../catalogo/catalogo.css'
import './manga.css'

interface MangaProfileViewProps {
    mangaId: number
    initialManga?: ApiMangaData | null
    onBack?: () => void
    onSelectManga?: (anilistId: number, preview?: ApiMangaData) => void
    onSelectAnime?: (malId: number) => void
    onFilterByGenreOrTag?: (term: string, isTag?: boolean) => void
    backLabel?: string
    sectionLabel?: string
}

export const MangaProfileView: React.FC<MangaProfileViewProps> = ({
    mangaId,
    initialManga = null,
    onBack,
    onSelectManga,
    onSelectAnime,
    onFilterByGenreOrTag,
    backLabel = 'Volver al Catálogo',
    sectionLabel = 'Catálogo',
}) => {
    const { isAuthenticated } = useAuth()
    const { acento } = useThemeAccent()
    const { data: fetchedManga, isLoading } = useMangaDetailQuery(mangaId)
    const { data: similarRecs = [], isLoading: loadingRecs } = useMangaSimilarRecommendationsQuery(mangaId)
    const manga = fetchedManga || initialManga
    const isNovel = manga?.format === 'NOVEL'

    const [activeTab, setActiveTab] = useState<'details' | 'characters' | 'staff' | 'relations' | 'recommendations'>('details')
    const [showSpoilers, setShowSpoilers] = useState(false)
    const [hoveredTag, setHoveredTag] = useState<string | null>(null)
    const [charRoleFilter, setCharRoleFilter] = useState<'all' | 'main' | 'supporting'>('all')
    const [charSearch, setCharSearch] = useState('')
    const [staffCategoryFilter, setStaffCategoryFilter] = useState<'all' | 'story' | 'art' | 'other'>('all')
    const [staffSearch, setStaffSearch] = useState('')
    const [selectedStaff, setSelectedStaff] = useState<MangaAuthorItem | null>(null)
    const [selectedCharacter, setSelectedCharacter] = useState<MangaCharacterItem | null>(null)
    const [readerOpen, setReaderOpen] = useState(false)

    const [myEntry, setMyEntry] = useState<UserMangaEntryItem | null>(null)
    const [localChap, setLocalChap] = useState<string>('0')
    const [localVol, setLocalVol] = useState<string>('0')
    const [savingList, setSavingList] = useState(false)

    useEffect(() => {
        setSelectedStaff(null)
        setSelectedCharacter(null)
        setActiveTab('details')
        setShowSpoilers(false)
    }, [mangaId])

    useEffect(() => {
        if (!isAuthenticated) {
            setMyEntry(null)
            return
        }
        let active = true
        fetchMyMangaList()
            .then((res) => {
                if (!active) return
                const found =
                    res.entries.find(
                        (e) =>
                            Number(e.anilist_id) === Number(mangaId) ||
                            Number(e.manga_id) === Number(mangaId) ||
                            (manga?.id && Number(e.manga_id) === Number(manga.id))
                    ) || null
                setMyEntry(found)
                setLocalChap(String(found?.chapters_read ?? 0))
                setLocalVol(String(found?.volumes_read ?? 0))
            })
            .catch(() => {})
        return () => {
            active = false
        }
    }, [isAuthenticated, mangaId, manga?.id])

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
        const sorted = [...visible].sort((a, b) => (b.rank ?? 0) - (a.rank ?? 0))
        return {
            mainTags: sorted.filter((t) => (t.rank ?? 0) >= 72),
            secondaryTags: sorted.filter((t) => (t.rank ?? 0) < 72),
            spoilerCount: spoilers,
        }
    }, [manga?.tags_data, showSpoilers])

    const readingLinks = useMemo(() => {
        const raw = fetchedManga?.external_links || []
        const seen = new Set<string>()
        const filtered: Array<(typeof raw)[number] & { langBadge: 'ES' | 'EN' }> = []
        for (const lk of raw) {
            const langRaw = (lk.language || '').trim().toLowerCase()
            let langBadge: 'ES' | 'EN' | null = null
            if (['spanish', 'es', 'español', 'es-es', 'es-la', 'es-419'].includes(langRaw)) {
                langBadge = 'ES'
            } else if (['english', 'en', 'inglés', 'en-us', 'en-gb'].includes(langRaw)) {
                langBadge = 'EN'
            }
            if (!langBadge) continue
            const key = `${(lk.site || '').toLowerCase()}__${langBadge}`
            if (seen.has(key)) continue
            seen.add(key)
            filtered.push({ ...lk, langBadge })
        }
        filtered.sort((a, b) => {
            if (a.langBadge !== b.langBadge) return a.langBadge === 'ES' ? -1 : 1
            return (a.site || '').localeCompare(b.site || '')
        })
        return filtered
    }, [fetchedManga?.external_links])

    const handleAddToMyList = async (initialStatus: EstadoListaManga = 'pendiente') => {
        if (!manga) return
        if (!isAuthenticated) {
            const dialog = document.getElementById('loginDialog') as HTMLDialogElement | null
            dialog?.showModal()
            return
        }
        setSavingList(true)
        try {
            const created = await upsertMyMangaEntry({
                manga_id: manga.id,
                anilist_id: manga.anilist_id || mangaId,
                status: initialStatus,
                chapters_read: initialStatus === 'leido' && manga.chapters ? manga.chapters : 0,
                volumes_read: initialStatus === 'leido' && manga.volumes ? manga.volumes : 0,
            })
            setMyEntry(created)
            setLocalChap(String(created.chapters_read ?? 0))
            setLocalVol(String(created.volumes_read ?? 0))
        } catch (err) {
            console.error(err)
        } finally {
            setSavingList(false)
        }
    }

    const handlePatchEntry = async (patch: Parameters<typeof updateMyMangaEntry>[1]) => {
        if (!myEntry) return
        try {
            const updated = await updateMyMangaEntry(myEntry.id, patch)
            setMyEntry(updated)
            setLocalChap(String(updated.chapters_read ?? 0))
            setLocalVol(String(updated.volumes_read ?? 0))
        } catch (err) {
            console.error(err)
        }
    }

    const handleRemoveFromMyList = async () => {
        if (!myEntry) return
        setSavingList(true)
        try {
            await deleteMyMangaEntry(myEntry.id)
            setMyEntry(null)
            setLocalChap('0')
            setLocalVol('0')
        } catch (err) {
            console.error(err)
        } finally {
            setSavingList(false)
        }
    }

    const handleCommitVolumes = () => {
        if (!myEntry) return
        const num = Math.max(0, parseInt(localVol, 10) || 0)
        const maxVol = manga?.volumes || 9999
        const finalVal = Math.min(maxVol, num)
        setLocalVol(String(finalVal))
        const nextStatus: EstadoListaManga =
            manga?.volumes && finalVal >= manga.volumes
                ? 'leido'
                : myEntry.status === 'pendiente' && finalVal > 0
                  ? 'leyendo'
                  : myEntry.status
        handlePatchEntry({ volumes_read: finalVal, status: nextStatus })
    }

    const handleCommitChapters = () => {
        if (!myEntry) return
        const num = Math.max(0, parseInt(localChap, 10) || 0)
        const maxCh = manga?.chapters || 99999
        const finalVal = Math.min(maxCh, num)
        setLocalChap(String(finalVal))
        const nextStatus: EstadoListaManga =
            manga?.chapters && finalVal >= manga.chapters
                ? 'leido'
                : myEntry.status === 'pendiente' && finalVal > 0
                  ? 'leyendo'
                  : myEntry.status
        handlePatchEntry({ chapters_read: finalVal, status: nextStatus })
    }

    const handleReaderChapterProgress = async (chapNum: number) => {
        if (!isAuthenticated || !manga) return
        const cleanCh = Math.max(1, Math.floor(chapNum))
        const finished = Boolean(manga.chapters && cleanCh >= manga.chapters)
        const nextStatus: EstadoListaManga = finished ? 'leido' : 'leyendo'
        try {
            if (myEntry) {
                const updated = await updateMyMangaEntry(myEntry.id, {
                    chapters_read: Math.max(myEntry.chapters_read || 0, cleanCh),
                    status: myEntry.status === 'leido' ? 'leido' : nextStatus,
                })
                setMyEntry(updated)
                setLocalChap(String(updated.chapters_read ?? cleanCh))
            } else {
                const created = await upsertMyMangaEntry({
                    manga_id: manga.id,
                    anilist_id: manga.anilist_id,
                    status: nextStatus,
                    chapters_read: cleanCh,
                })
                setMyEntry(created)
                setLocalChap(String(created.chapters_read ?? cleanCh))
            }
        } catch (err) {
            console.error('Error sincronizando capítulo desde lector:', err)
        }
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
            else navigate(rel.format === 'NOVEL' ? `/novela/${rel.anilist_id}` : `/manga/${rel.anilist_id}`)
            window.scrollTo({ top: 0, behavior: 'smooth' })
        }
    }

    if (isLoading && !manga) {
        return (
            <section className="cat-root py-5 px-3">
                <div className="container text-center py-5" style={{ maxWidth: '1240px' }}>
                    <Loader2 size={34} className="text-secondary mb-3" style={{ animation: 'spin 1s linear infinite' }} />
                    <div className="text-white fw-semibold">
                        {isNovel ? 'Cargando perfil de la novela ligera...' : 'Cargando perfil del manga...'}
                    </div>
                </div>
            </section>
        )
    }

    if (!manga) {
        return (
            <section className="cat-root py-5 px-3">
                <div className="container text-center py-5" style={{ maxWidth: '1240px' }}>
                    <h3 className="h5 text-white fw-bold mb-2">No se encontró la obra solicitada</h3>
                    <button
                        type="button"
                        className="cat-btn-search py-2 px-4 mt-2"
                        onClick={() => (onBack ? onBack() : navigate('/mangas'))}
                    >
                        {backLabel}
                    </button>
                </div>
            </section>
        )
    }

    if (selectedCharacter) {
        return (
            <section
                className="cat-root py-4 px-3 px-md-4"
                style={{ '--cat-acento': acento, '--ml-acento': acento } as React.CSSProperties}
            >
                <div className="container" style={{ maxWidth: '1240px' }}>
                    <AnimeCharacterView
                        malId={manga.related_anime_mal_ids?.[0] || 0}
                        animeTitle={manga.title}
                        initialCharacter={{
                            id: selectedCharacter.id,
                            name: selectedCharacter.name,
                            native_name: selectedCharacter.native_name || '',
                            role: selectedCharacter.role || 'SUPPORTING',
                            role_display: selectedCharacter.role_display || 'Personaje',
                            image_url: selectedCharacter.image_url,
                            description: selectedCharacter.description || '',
                            favourites: selectedCharacter.favourites || 0,
                            voice_actors: [],
                        }}
                        onBack={() => setSelectedCharacter(null)}
                        onSelectAnime={(nextMalId) => {
                            setSelectedCharacter(null)
                            if (onSelectAnime) onSelectAnime(nextMalId)
                            else navigate(`/anime/${nextMalId}`)
                        }}
                        onSelectManga={(nextAlId, targetIsNovel) => {
                            setSelectedCharacter(null)
                            if (targetIsNovel) {
                                navigate(`/novela/${nextAlId}`)
                            } else if (onSelectManga && !isNovel) {
                                onSelectManga(nextAlId)
                            } else {
                                navigate(`/manga/${nextAlId}`)
                            }
                            window.scrollTo({ top: 0, behavior: 'smooth' })
                        }}
                        onSelectStaff={(va) => {
                            if (va.id) {
                                setSelectedCharacter(null)
                                setSelectedStaff({
                                    id: va.id,
                                    name: va.name,
                                    native_name: va.native_name,
                                    image_url: va.image_url,
                                    role_display: va.language_display || va.language || 'Seiyuu',
                                })
                            }
                        }}
                    />
                </div>
            </section>
        )
    }

    if (selectedStaff) {
        return (
            <section
                className="cat-root py-4 px-3 px-md-4"
                style={{ '--cat-acento': acento, '--ml-acento': acento } as React.CSSProperties}
            >
                <div className="container" style={{ maxWidth: '1240px' }}>
                    <AnimeStaffView
                        staffId={selectedStaff.id}
                        animeTitle={manga.title}
                        initialStaff={{
                            id: selectedStaff.id,
                            name: selectedStaff.name,
                            native_name: selectedStaff.native_name,
                            image_url: selectedStaff.image_url || '',
                            role: selectedStaff.role || 'Author',
                            role_display: selectedStaff.role_display,
                            category: selectedStaff.category || 'author',
                        }}
                        onBack={() => {
                            setSelectedStaff(null)
                            window.scrollTo({ top: 0, behavior: 'smooth' })
                        }}
                        onSelectAnime={(malId) => {
                            setSelectedStaff(null)
                            if (onSelectAnime) onSelectAnime(malId)
                            else navigate(`/anime/${malId}`)
                        }}
                        onSelectManga={(nextMangaId) => {
                            setSelectedStaff(null)
                            if (onSelectManga) onSelectManga(nextMangaId)
                            else navigate(`/manga/${nextMangaId}`)
                        }}
                    />
                </div>
            </section>
        )
    }

    const scoreNum = manga.score ? Number(manga.score) : null
    const authors = fetchedManga?.authors_data || manga.authors_data || []
    const primaryAuthor = authors[0] || null
    const characters = fetchedManga?.characters_data || []
    const relations = fetchedManga?.relations_data || []
    const yearsLabel = manga.start_year
        ? manga.end_year && manga.end_year !== manga.start_year
            ? `${manga.start_year} – ${manga.end_year}`
            : String(manga.start_year)
        : null

    const catalogTagsBase = isNovel ? '/novelas/1' : '/mangas/1'

    const isOngoing =
        String(manga.status || '').toUpperCase() === 'RELEASING' ||
        String(manga.status || '').toUpperCase() === 'HIATUS'
    const totalChaptersNum =
        typeof manga.chapters === 'number' && manga.chapters > 0
            ? manga.chapters
            : typeof manga.latest_chapter_num === 'number' && manga.latest_chapter_num > 0
              ? Math.floor(manga.latest_chapter_num)
              : null
    const totalVolumesNum =
        typeof manga.volumes === 'number' && manga.volumes > 0 ? manga.volumes : null
    const chaptersDisplayLabel = totalChaptersNum
        ? isOngoing && !manga.chapters
            ? `${totalChaptersNum}+`
            : String(totalChaptersNum)
        : manga.latest_chapter || '?'
    const volumesDisplayLabel = totalVolumesNum
        ? isOngoing
            ? `${totalVolumesNum}+`
            : String(totalVolumesNum)
        : '?'

    const charCounts = {
        all: characters.length,
        main: characters.filter((c) => String(c.role || '').toUpperCase() === 'MAIN').length,
        supporting: characters.filter((c) => String(c.role || '').toUpperCase() !== 'MAIN').length,
    }
    const charQueryNorm = charSearch.trim().toLowerCase()
    const filteredCharacters = characters.filter((ch) => {
        if (charRoleFilter === 'main' && String(ch.role || '').toUpperCase() !== 'MAIN') return false
        if (charRoleFilter === 'supporting' && String(ch.role || '').toUpperCase() === 'MAIN') return false
        if (!charQueryNorm) return true
        return (
            (ch.name || '').toLowerCase().includes(charQueryNorm) ||
            (ch.native_name || '').toLowerCase().includes(charQueryNorm) ||
            (ch.role_display || '').toLowerCase().includes(charQueryNorm)
        )
    })

    const classifyAuthorRole = (au: MangaAuthorItem): 'story' | 'art' | 'other' => {
        const r = `${au.role || ''} ${au.role_display || ''}`.toLowerCase()
        if (r.includes('art') || r.includes('ilustr') || r.includes('dibuj') || r.includes('character design')) {
            if (r.includes('story') || r.includes('historia') || r.includes('autor') || r.includes('original')) {
                return 'story'
            }
            return 'art'
        }
        if (r.includes('story') || r.includes('historia') || r.includes('autor') || r.includes('original') || r.includes('escritor')) {
            return 'story'
        }
        return 'other'
    }
    const staffCounts = {
        all: authors.length,
        story: authors.filter((a) => classifyAuthorRole(a) === 'story').length,
        art: authors.filter((a) => classifyAuthorRole(a) === 'art').length,
        other: authors.filter((a) => classifyAuthorRole(a) === 'other').length,
    }
    const staffQueryNorm = staffSearch.trim().toLowerCase()
    const filteredAuthors = authors.filter((au) => {
        if (staffCategoryFilter !== 'all' && classifyAuthorRole(au) !== staffCategoryFilter) return false
        if (!staffQueryNorm) return true
        return (
            (au.name || '').toLowerCase().includes(staffQueryNorm) ||
            (au.native_name || '').toLowerCase().includes(staffQueryNorm) ||
            (au.role_display || '').toLowerCase().includes(staffQueryNorm) ||
            (au.role || '').toLowerCase().includes(staffQueryNorm)
        )
    })

    const getRelationHref = (rel: MangaRelationItem): string | null => {
        if (rel.media_type === 'ANIME' && rel.mal_id) return `/anime/${rel.mal_id}`
        if (rel.anilist_id) {
            const fmt = String(rel.format || rel.format_display || '').toUpperCase()
            return fmt.includes('NOVEL') ? `/novela/${rel.anilist_id}` : `/manga/${rel.anilist_id}`
        }
        return null
    }

    return (
        <section
            className="cat-root py-4 px-3 px-md-4"
            style={{ '--cat-acento': acento, '--ml-acento': acento } as React.CSSProperties}
        >
            <div className="container" style={{ maxWidth: '1240px' }}>
                {/* Barra de navegación superior */}
                <div className="d-flex align-items-center justify-content-between flex-wrap gap-2 mb-3">
                    <button
                        type="button"
                        onClick={() => (onBack ? onBack() : navigate(isNovel ? '/novelas' : '/mangas'))}
                        className="anime-profile-back-btn"
                    >
                        <ArrowLeft size={15} />
                        <span>{backLabel}</span>
                    </button>

                    <div className="small text-secondary font-mono" style={{ fontSize: '0.75rem' }}>
                        {sectionLabel} &rsaquo; {isNovel ? 'Novelas Ligeras' : manga.subtype_display} &rsaquo; <span className="text-white">{manga.title}</span>
                    </div>
                </div>

                {/* Cabecera Hero idéntica a AnimeProfileView */}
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
                            <span className="anime-profile-format-pill">{manga.subtype_display || 'MANGA'}</span>
                            {yearsLabel && (
                                <span className="anime-profile-season-pill">
                                    <Calendar size={12} /> {yearsLabel}
                                </span>
                            )}
                            {primaryAuthor && (
                                primaryAuthor.id ? (
                                    <a
                                        href={`/staff/${primaryAuthor.id}`}
                                        className="anime-profile-studio-pill text-decoration-none"
                                        onClick={(e) =>
                                            handleSpaLinkClick(e, () => {
                                                setSelectedStaff(primaryAuthor)
                                                window.scrollTo({ top: 0, behavior: 'smooth' })
                                            })
                                        }
                                    >
                                        <PenTool size={12} /> {primaryAuthor.name}
                                    </a>
                                ) : (
                                    <span className="anime-profile-studio-pill">
                                        <PenTool size={12} /> {primaryAuthor.name}
                                    </span>
                                )
                            )}
                        </div>
                        <h1 className="anime-profile-main-title">{getMangaDisplayTitle(manga)}</h1>
                        {(manga.title_english || manga.title_romaji || manga.title_native) && (
                            <div className="anime-profile-subtitles">
                                {manga.title_english && manga.title_english !== getMangaDisplayTitle(manga) && (
                                    <span>{manga.title_english}</span>
                                )}
                                {manga.title_romaji && manga.title_romaji !== getMangaDisplayTitle(manga) && (
                                    <span>{manga.title_romaji}</span>
                                )}
                                {manga.title_native && <span className="opacity-75">{manga.title_native}</span>}
                            </div>
                        )}
                    </div>
                </div>

                {/* Layout de 2 Columnas (Exactamente igual a AnimeProfileView) */}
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

                        {/* Botón Visor Web (Suwayomi / Local CBZ·EPUB / MangaDex) */}
                        <button
                            type="button"
                            onClick={() => setReaderOpen(true)}
                            className="cat-btn-search w-100 py-2.5 d-flex align-items-center justify-content-center gap-2"
                            style={{ fontWeight: 700 }}
                        >
                            <BookOpen size={16} />
                            <span>{isNovel ? 'Leer Novela en Animigos' : 'Leer en Animigos'}</span>
                        </button>

                        {/* 2. Panel Mi Lista de Manga / Novelas */}
                        <div className="anime-profile-panel">
                            <div className="anime-profile-panel-title">
                                {isNovel ? 'Mi Lista de Novelas' : 'Mi Lista de Manga'}
                            </div>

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
                                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.4rem' }}>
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
                                </div>
                            ) : (
                                <div className="anime-mylist-body">
                                    {/* Estado */}
                                    <div className="anime-mylist-field">
                                        <label className="anime-mylist-label">Estado</label>
                                        <select
                                            className="cat-select anime-mylist-select"
                                            value={myEntry.status}
                                            onChange={(e) => {
                                                if (e.target.value === 'eliminar') handleRemoveFromMyList()
                                                else handlePatchEntry({ status: e.target.value as EstadoListaManga })
                                            }}
                                        >
                                            <option value="leyendo">🟢 Leyendo</option>
                                            <option value="leido">🔵 Leído</option>
                                            <option value="pendiente">⚪ Pendiente</option>
                                            <option value="esperando">⏳ Esperando</option>
                                            <option value="dropeado">🔴 Dropeado</option>
                                            <option value="eliminar">🗑️ Quitar de Mi Lista</option>
                                        </select>
                                    </div>

                                    {/* Volúmenes (solo para Novelas Ligeras) */}
                                    {isNovel && (
                                        <div className="anime-mylist-field">
                                            <div className="d-flex align-items-center justify-content-between">
                                                <label className="anime-mylist-label mb-0">Volúmenes</label>
                                                {totalVolumesNum !== null && (
                                                    <span className="anime-mylist-pct">
                                                        {Math.min(100, Math.round(((myEntry.volumes_read || 0) / totalVolumesNum) * 100))}%
                                                    </span>
                                                )}
                                            </div>
                                            <div className="anime-mylist-stepper">
                                                <button
                                                    type="button"
                                                    onClick={() =>
                                                        handlePatchEntry({
                                                            volumes_read: Math.max(0, (myEntry.volumes_read || 0) - 1),
                                                        })
                                                    }
                                                    className="anime-mylist-step-btn"
                                                    disabled={(myEntry.volumes_read || 0) <= 0}
                                                    title="Restar 1 volumen leído"
                                                >
                                                    −
                                                </button>
                                                <div className="anime-mylist-ep-center">
                                                    <input
                                                        type="text"
                                                        inputMode="numeric"
                                                        pattern="[0-9]*"
                                                        value={localVol}
                                                        onChange={(e) => setLocalVol(e.target.value.replace(/[^0-9]/g, ''))}
                                                        onBlur={handleCommitVolumes}
                                                        onKeyDown={(e) => {
                                                            if (e.key === 'Enter') handleCommitVolumes()
                                                        }}
                                                        className="anime-mylist-ep-input"
                                                        title="Escribe el volumen y presiona Enter"
                                                    />
                                                    <span className="anime-mylist-ep-total">
                                                        / {volumesDisplayLabel}
                                                    </span>
                                                </div>
                                                <button
                                                    type="button"
                                                    onClick={() =>
                                                        handlePatchEntry({
                                                            volumes_read: (myEntry.volumes_read || 0) + 1,
                                                        })
                                                    }
                                                    className="anime-mylist-step-btn is-plus"
                                                    title="Sumar 1 volumen leído"
                                                >
                                                    +
                                                </button>
                                            </div>
                                            {totalVolumesNum !== null && (
                                                <div className="anime-mylist-progress-track">
                                                    <div
                                                        className="anime-mylist-progress-fill"
                                                        style={{
                                                            width: `${Math.min(100, Math.round(((myEntry.volumes_read || 0) / totalVolumesNum) * 100))}%`,
                                                        }}
                                                    />
                                                </div>
                                            )}
                                        </div>
                                    )}

                                    {/* Capítulos (progreso principal en Manga; contador libre en Novelas Ligeras) */}
                                    <div className="anime-mylist-field">
                                        <div className="d-flex align-items-center justify-content-between">
                                            <label className="anime-mylist-label mb-0">
                                                {isNovel ? 'Capítulos (opcional)' : 'Capítulos'}
                                            </label>
                                            {!isNovel && totalChaptersNum !== null && (
                                                <span className="anime-mylist-pct">
                                                    {Math.min(100, Math.round(((myEntry.chapters_read || 0) / totalChaptersNum) * 100))}%
                                                </span>
                                            )}
                                        </div>
                                        <div className="anime-mylist-stepper">
                                            <button
                                                type="button"
                                                onClick={() => handlePatchEntry({ chapters_read: Math.max(0, (myEntry.chapters_read || 0) - 1) })}
                                                className="anime-mylist-step-btn"
                                                disabled={(myEntry.chapters_read || 0) <= 0}
                                                title="Restar 1 capítulo leído"
                                            >
                                                −
                                            </button>
                                            <div className="anime-mylist-ep-center">
                                                <input
                                                    type="text"
                                                    inputMode="numeric"
                                                    pattern="[0-9]*"
                                                    value={localChap}
                                                    onChange={(e) => setLocalChap(e.target.value.replace(/[^0-9]/g, ''))}
                                                    onBlur={handleCommitChapters}
                                                    onKeyDown={(e) => {
                                                        if (e.key === 'Enter') handleCommitChapters()
                                                    }}
                                                    className="anime-mylist-ep-input"
                                                    title={
                                                        isNovel
                                                            ? 'Contador libre (capítulo del tomo actual o Web Novel)'
                                                            : 'Escribe el capítulo y presiona Enter'
                                                    }
                                                />
                                                {!isNovel && (
                                                    <span className="anime-mylist-ep-total">
                                                        / {chaptersDisplayLabel}
                                                    </span>
                                                )}
                                            </div>
                                            <button
                                                type="button"
                                                onClick={() => handlePatchEntry({ chapters_read: (myEntry.chapters_read || 0) + 1 })}
                                                className="anime-mylist-step-btn is-plus"
                                                title="Sumar 1 capítulo leído"
                                            >
                                                +
                                            </button>
                                        </div>
                                        {!isNovel && totalChaptersNum !== null && (
                                            <div className="anime-mylist-progress-track">
                                                <div
                                                    className="anime-mylist-progress-fill"
                                                    style={{
                                                        width: `${Math.min(100, Math.round(((myEntry.chapters_read || 0) / totalChaptersNum) * 100))}%`,
                                                    }}
                                                />
                                            </div>
                                        )}
                                    </div>

                                    {/* Tu Nota */}
                                    <div className="anime-mylist-field">
                                        <label className="anime-mylist-label">Tu Nota</label>
                                        <select
                                            className="cat-select anime-mylist-select"
                                            value={myEntry.score ?? ''}
                                            onChange={(e) =>
                                                handlePatchEntry({ score: e.target.value === '' ? null : Number(e.target.value) })
                                            }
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
                                        onClick={() => handlePatchEntry({ is_favorite: !myEntry.is_favorite })}
                                        className={`anime-profile-fav-btn ${myEntry.is_favorite ? 'active' : ''}`}
                                    >
                                        <Heart
                                            size={14}
                                            fill={myEntry.is_favorite ? '#f43f5e' : 'none'}
                                            color={myEntry.is_favorite ? '#f43f5e' : 'currentColor'}
                                        />
                                        <span>{myEntry.is_favorite ? 'En tus Favoritos' : 'Añadir a Favoritos'}</span>
                                    </button>
                                </div>
                            )}
                        </div>

                        {/* 3. Plataformas Oficiales de Lectura */}
                        {readingLinks.length > 0 && (
                            <div className="anime-profile-panel">
                                <div className="anime-profile-panel-title">Dónde Leer Oficialmente</div>
                                <div className="anime-streaming-list">
                                    {readingLinks.map((lk) => (
                                        <a
                                            key={`${lk.site}-${lk.url}`}
                                            href={lk.url}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="anime-streaming-item"
                                            style={{ '--sp-brand': lk.color || '#10b981' } as React.CSSProperties}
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
                                                <span
                                                    className="badge"
                                                    style={{
                                                        fontSize: '0.62rem',
                                                        padding: '2px 5px',
                                                        background: lk.langBadge === 'ES' ? 'rgba(16, 185, 129, 0.22)' : 'rgba(96, 165, 250, 0.2)',
                                                        color: lk.langBadge === 'ES' ? '#34d399' : '#93c5fd',
                                                        border: lk.langBadge === 'ES' ? '1px solid rgba(16, 185, 129, 0.45)' : '1px solid rgba(96, 165, 250, 0.4)',
                                                    }}
                                                >
                                                    {lk.langBadge}
                                                </span>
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

                        {/* 4. Títulos Alternativos */}
                        <div className="anime-profile-panel">
                            <div className="anime-profile-panel-title">Títulos Alternativos</div>
                            <div className="anime-profile-info-list">
                                <div className="anime-profile-info-row">
                                    <span className="anime-profile-info-key">Inglés:</span>
                                    <span className="anime-profile-info-val">{manga.title_english || getMangaDisplayTitle(manga)}</span>
                                </div>
                                {manga.title_romaji && manga.title_romaji !== getMangaDisplayTitle(manga) && (
                                    <div className="anime-profile-info-row">
                                        <span className="anime-profile-info-key">Romanizado:</span>
                                        <span className="anime-profile-info-val">{manga.title_romaji}</span>
                                    </div>
                                )}
                                {manga.title_native && (
                                    <div className="anime-profile-info-row">
                                        <span className="anime-profile-info-key">Original:</span>
                                        <span className="anime-profile-info-val">{manga.title_native}</span>
                                    </div>
                                )}
                            </div>
                        </div>

                        {/* 5. Información */}
                        <div className="anime-profile-panel">
                            <div className="anime-profile-panel-title">Información</div>
                            <div className="anime-profile-info-list">
                                <div className="anime-profile-info-row">
                                    <span className="anime-profile-info-key">Tipo:</span>
                                    <span className="anime-profile-info-val">{manga.subtype_display}</span>
                                </div>
                                <div className="anime-profile-info-row">
                                    <span className="anime-profile-info-key">Origen:</span>
                                    <span className="anime-profile-info-val">{manga.country_of_origin || 'JP'}</span>
                                </div>
                                <div className="anime-profile-info-row">
                                    <span className="anime-profile-info-key">Capítulos:</span>
                                    <span className="anime-profile-info-val">
                                        {isNovel
                                            ? manga.chapters && manga.chapters > 0
                                                ? manga.chapters
                                                : 'Por volumen'
                                            : totalChaptersNum
                                              ? isOngoing && !manga.chapters
                                                  ? `${totalChaptersNum}+ (En publicación)`
                                                  : totalChaptersNum
                                              : manga.latest_chapter || 'En publicación'}
                                    </span>
                                </div>
                                <div className="anime-profile-info-row">
                                    <span className="anime-profile-info-key">Volúmenes:</span>
                                    <span className="anime-profile-info-val">
                                        {totalVolumesNum
                                            ? isOngoing
                                                ? `${totalVolumesNum}+`
                                                : totalVolumesNum
                                            : 'N/A'}
                                    </span>
                                </div>
                                <div className="anime-profile-info-row">
                                    <span className="anime-profile-info-key">Estado:</span>
                                    <span className="anime-profile-info-val">{manga.status_display}</span>
                                </div>
                                {yearsLabel && (
                                    <div className="anime-profile-info-row">
                                        <span className="anime-profile-info-key">Publicación:</span>
                                        <span className="anime-profile-info-val">{yearsLabel}</span>
                                    </div>
                                )}
                                {primaryAuthor && (
                                    <div className="anime-profile-info-row">
                                        <span className="anime-profile-info-key">Autor:</span>
                                        {primaryAuthor.id ? (
                                            <a
                                                href={`/staff/${primaryAuthor.id}`}
                                                className="anime-profile-inline-link text-decoration-none"
                                                onClick={(e) =>
                                                    handleSpaLinkClick(e, () => {
                                                        setSelectedStaff(primaryAuthor)
                                                        window.scrollTo({ top: 0, behavior: 'smooth' })
                                                    })
                                                }
                                            >
                                                {primaryAuthor.name}
                                            </a>
                                        ) : (
                                            <span className="anime-profile-info-val">{primaryAuthor.name}</span>
                                        )}
                                    </div>
                                )}
                                {manga.genres && manga.genres.length > 0 && (
                                    <div className="anime-profile-info-row">
                                        <span className="anime-profile-info-key">Géneros:</span>
                                        <span className="anime-profile-info-val d-inline-flex flex-wrap gap-1">
                                            {manga.genres.map((g, i) => (
                                                <React.Fragment key={g}>
                                                    <a
                                                        href={`${catalogTagsBase}?tags=${encodeURIComponent(g)}`}
                                                        className="anime-profile-inline-link text-decoration-none"
                                                        onClick={(e) => handleSpaLinkClick(e, () => onFilterByGenreOrTag?.(g, false))}
                                                    >
                                                        {g}
                                                    </a>
                                                    {i < manga.genres.length - 1 && (
                                                        <span className="text-secondary">,</span>
                                                    )}
                                                </React.Fragment>
                                            ))}
                                        </span>
                                    </div>
                                )}
                            </div>
                        </div>

                        {/* 6. Estadísticas */}
                        <div className="anime-profile-panel">
                            <div className="anime-profile-panel-title">Estadísticas</div>
                            <div className="anime-profile-info-list">
                                <div className="anime-profile-info-row">
                                    <span className="anime-profile-info-key">Puntuación:</span>
                                    <span className="anime-profile-info-val">
                                        <strong className="text-warning">
                                            ★ {scoreNum ? scoreNum.toFixed(2) : 'N/A'}
                                        </strong>
                                    </span>
                                </div>
                                <div className="anime-profile-info-row">
                                    <span className="anime-profile-info-key">Ranking:</span>
                                    <span className="anime-profile-info-val">
                                        {manga.rank ? `#${manga.rank}` : 'N/A'}
                                    </span>
                                </div>
                                <div className="anime-profile-info-row">
                                    <span className="anime-profile-info-key">Lectores:</span>
                                    <span className="anime-profile-info-val">{(manga.popularity || 0).toLocaleString()}</span>
                                </div>
                                <div className="anime-profile-info-row">
                                    <span className="anime-profile-info-key">Favoritos:</span>
                                    <span className="anime-profile-info-val">{(manga.favourites || 0).toLocaleString()}</span>
                                </div>
                            </div>
                        </div>
                    </aside>

                    {/* ================= COLUMNA DERECHA (MAIN CONTENT) ================= */}
                    <div className="anime-profile-main">
                        {/* Barra de Métricas Destacadas idéntica a AnimeProfileView */}
                        <div className="anime-profile-score-banner mb-3">
                            <div className="anime-profile-score-box">
                                <span className="anime-profile-score-label">SCORE</span>
                                <span className="anime-profile-score-number">
                                    {scoreNum ? scoreNum.toFixed(2) : 'N/A'}
                                </span>
                                <span className="anime-profile-score-users">
                                    {(manga.popularity || 0).toLocaleString()} lectores
                                </span>
                            </div>

                            <div className="anime-profile-score-divider" />

                            <div className="anime-profile-metrics-strip">
                                <div className="d-flex flex-wrap align-items-center gap-4">
                                    <div className="anime-profile-metric-item">
                                        <span className="text-secondary">Ranked</span>{' '}
                                        <strong className="text-white">#{manga.rank || '—'}</strong>
                                    </div>
                                    {isNovel ? (
                                        <>
                                            <div className="anime-profile-metric-item">
                                                <span className="text-secondary">Volúmenes</span>{' '}
                                                <strong className="text-white">{manga.volumes || '—'}</strong>
                                            </div>
                                            <div className="anime-profile-metric-item">
                                                <span className="text-secondary">Capítulos</span>{' '}
                                                <strong className="text-white">
                                                    {manga.chapters || manga.latest_chapter || '—'}
                                                </strong>
                                            </div>
                                        </>
                                    ) : (
                                        <>
                                            <div className="anime-profile-metric-item">
                                                <span className="text-secondary">Capítulos</span>{' '}
                                                <strong className="text-white">
                                                    {manga.chapters || manga.latest_chapter || '—'}
                                                </strong>
                                            </div>
                                            <div className="anime-profile-metric-item">
                                                <span className="text-secondary">Volúmenes</span>{' '}
                                                <strong className="text-white">{manga.volumes || '—'}</strong>
                                            </div>
                                        </>
                                    )}
                                </div>

                                <div className="anime-profile-submeta-links">
                                    {yearsLabel && <span>{yearsLabel}</span>}
                                    <span>{manga.subtype_display}</span>
                                    {primaryAuthor && (
                                        primaryAuthor.id ? (
                                            <a
                                                href={`/staff/${primaryAuthor.id}`}
                                                className="anime-profile-inline-link text-decoration-none"
                                                onClick={(e) =>
                                                    handleSpaLinkClick(e, () => {
                                                        setSelectedStaff(primaryAuthor)
                                                        window.scrollTo({ top: 0, behavior: 'smooth' })
                                                    })
                                                }
                                            >
                                                {primaryAuthor.name}
                                            </a>
                                        ) : (
                                            <span>{primaryAuthor.name}</span>
                                        )
                                    )}
                                    <span>{manga.status_display}</span>
                                </div>
                            </div>
                        </div>

                        {/* Pestañas de navegación (Personajes y Staff separados igual que en Anime) */}
                        <div className="anime-profile-tabs mb-3">
                            <button
                                type="button"
                                className={`anime-profile-tab ${activeTab === 'details' ? 'active' : ''}`}
                                onClick={() => setActiveTab('details')}
                            >
                                Detalles & Taxonomía
                            </button>
                            <button
                                type="button"
                                className={`anime-profile-tab ${activeTab === 'characters' ? 'active' : ''}`}
                                onClick={() => setActiveTab('characters')}
                            >
                                <Users size={14} /> Personajes ({characters.length})
                            </button>
                            <button
                                type="button"
                                className={`anime-profile-tab ${activeTab === 'staff' ? 'active' : ''}`}
                                onClick={() => setActiveTab('staff')}
                            >
                                <Briefcase size={14} /> Autores &amp; Staff ({authors.length})
                            </button>
                            <button
                                type="button"
                                className={`anime-profile-tab ${activeTab === 'relations' ? 'active' : ''}`}
                                onClick={() => setActiveTab('relations')}
                            >
                                <GitFork size={14} />{' '}
                                {isNovel ? `Relaciones (${relations.length})` : `Relaciones & Anime (${relations.length})`}
                            </button>
                            <button
                                type="button"
                                className={`anime-profile-tab ${activeTab === 'recommendations' ? 'active' : ''}`}
                                onClick={() => setActiveTab('recommendations')}
                            >
                                <Sparkles size={14} /> Recomendaciones ({similarRecs.length})
                            </button>
                        </div>

                        {activeTab === 'details' && (
                            <div className="d-flex flex-column gap-3">
                                {/* Sinopsis */}
                                <div className="anime-profile-section-card">
                                    <h3 className="anime-profile-section-heading">Sinopsis</h3>
                                    <p className="anime-profile-synopsis">
                                        {manga.synopsis_display || manga.synopsis_es || manga.synopsis || 'Sin sinopsis disponible para esta obra.'}
                                    </p>
                                </div>

                                {/* Taxonomía de AniList & Géneros (exactamente igual a AnimeProfileView) */}
                                <div className="anime-profile-section-card">
                                    <div className="d-flex align-items-center justify-content-between flex-wrap gap-2 mb-3">
                                        <div>
                                            <h3 className="anime-profile-section-heading mb-0 border-0 pb-0">
                                                Taxonomía de AniList &amp; Géneros
                                            </h3>
                                            <p className="small text-secondary mb-0" style={{ fontSize: '0.76rem' }}>
                                                Haz clic en cualquier etiqueta para buscar obras con esa categoría en el catálogo, o pasa el cursor sobre <strong>i</strong> para ver su definición.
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
                                                        <a
                                                            href={`${catalogTagsBase}?tags=${encodeURIComponent(g)}`}
                                                            className="anime-profile-tag-chip genre text-decoration-none"
                                                            onClick={(e) => handleSpaLinkClick(e, () => onFilterByGenreOrTag?.(g, false))}
                                                        >
                                                            <span>{g}</span>
                                                            <span
                                                                className="anime-profile-tag-info-dot"
                                                                onMouseEnter={(e) => {
                                                                    e.stopPropagation()
                                                                    setHoveredTag(`genre_${g}`)
                                                                }}
                                                                onMouseLeave={() => setHoveredTag(null)}
                                                                onClick={(e) => {
                                                                    e.preventDefault()
                                                                    e.stopPropagation()
                                                                    setHoveredTag((prev) => (prev === `genre_${g}` ? null : `genre_${g}`))
                                                                }}
                                                            >
                                                                i
                                                            </span>
                                                        </a>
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
                                            <div className="anime-profile-tag-group-title">Main Tags (Relevancia &ge; 72%):</div>
                                            <div className="d-flex flex-wrap gap-2">
                                                {mainTags.map((t) => (
                                                    <div key={t.name} className="position-relative d-inline-flex">
                                                        <a
                                                            href={`${catalogTagsBase}?tags=${encodeURIComponent(t.name)}`}
                                                            className="anime-profile-tag-chip main text-decoration-none"
                                                            onClick={(e) => handleSpaLinkClick(e, () => onFilterByGenreOrTag?.(t.name, true))}
                                                        >
                                                            <Tag size={11} className="opacity-75" />
                                                            <span>{t.name}</span>
                                                            {t.rank && <span className="anime-profile-tag-rank">{t.rank}%</span>}
                                                            <span
                                                                className="anime-profile-tag-info-dot"
                                                                onMouseEnter={(e) => {
                                                                    e.stopPropagation()
                                                                    setHoveredTag(`main_${t.name}`)
                                                                }}
                                                                onMouseLeave={() => setHoveredTag(null)}
                                                                onClick={(e) => {
                                                                    e.preventDefault()
                                                                    e.stopPropagation()
                                                                    setHoveredTag((prev) => (prev === `main_${t.name}` ? null : `main_${t.name}`))
                                                                }}
                                                            >
                                                                i
                                                            </span>
                                                        </a>
                                                        {hoveredTag === `main_${t.name}` && (
                                                            <div className="anime-tag-info-popover">
                                                                <div className="anime-tag-info-popover-title">
                                                                    {t.name} ({t.rank ?? 80}%)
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
                                                        <a
                                                            href={`${catalogTagsBase}?tags=${encodeURIComponent(t.name)}`}
                                                            className="anime-profile-tag-chip secondary text-decoration-none"
                                                            onClick={(e) => handleSpaLinkClick(e, () => onFilterByGenreOrTag?.(t.name, true))}
                                                        >
                                                            <span>{t.name}</span>
                                                            {t.rank && <span className="anime-profile-tag-rank">{t.rank}%</span>}
                                                            <span
                                                                className="anime-profile-tag-info-dot"
                                                                onMouseEnter={(e) => {
                                                                    e.stopPropagation()
                                                                    setHoveredTag(`sec_${t.name}`)
                                                                }}
                                                                onMouseLeave={() => setHoveredTag(null)}
                                                                onClick={(e) => {
                                                                    e.preventDefault()
                                                                    e.stopPropagation()
                                                                    setHoveredTag((prev) => (prev === `sec_${t.name}` ? null : `sec_${t.name}`))
                                                                }}
                                                            >
                                                                i
                                                            </span>
                                                        </a>
                                                        {hoveredTag === `sec_${t.name}` && (
                                                            <div className="anime-tag-info-popover">
                                                                <div className="anime-tag-info-popover-title">
                                                                    {t.name} ({t.rank ?? 60}%)
                                                                </div>
                                                                <p className="anime-tag-info-popover-desc mb-0">
                                                                    {getTagDescription(t.name, t.category, false)}
                                                                </p>
                                                            </div>
                                                        )}
                                                    </div>
                                                ))}
                                            </div>
                                        </div>
                                    )}
                                </div>

                                {/* Relaciones y Adaptaciones al Anime */}
                                {relations.length > 0 && (
                                    <div className="anime-profile-section-card">
                                        <div className="d-flex align-items-center justify-content-between mb-2">
                                            <h3 className="anime-profile-section-heading mb-0 d-flex align-items-center gap-2">
                                                <GitFork size={15} style={{ color: 'var(--cat-acento, #a855f7)' }} />
                                                <span>Adaptaciones al Anime y Obras Relacionadas</span>
                                            </h3>
                                            <span className="small text-secondary font-mono" style={{ fontSize: '0.74rem' }}>
                                                {relations.length} {relations.length === 1 ? 'obra vinculada' : 'obras vinculadas'}
                                            </span>
                                        </div>
                                        <div className="anime-profile-relations-grid">
                                            {relations.map((rel, idx) => {
                                                const relHref = getRelationHref(rel)
                                                const inner = (
                                                    <>
                                                        <div className="anime-relation-poster-wrap">
                                                            <img
                                                                src={rel.image_url}
                                                                alt={rel.title}
                                                                className="anime-relation-poster-img"
                                                                loading="lazy"
                                                            />
                                                        </div>
                                                        <div className="anime-relation-info">
                                                            <div className="anime-relation-badge-row">
                                                                <span className={`anime-relation-badge relation-${(rel.relation_type || 'other').toLowerCase()}`}>
                                                                    {rel.relation_type_display || rel.relation_type} ({rel.format_display || rel.media_type})
                                                                </span>
                                                            </div>
                                                            <div className="anime-relation-title">{rel.title}</div>
                                                            <div className="anime-relation-meta">
                                                                {rel.year && <span>{rel.year}</span>}
                                                                {rel.media_type === 'ANIME' && <span>· Ver ficha de Anime</span>}
                                                            </div>
                                                        </div>
                                                    </>
                                                )
                                                return relHref ? (
                                                    <a
                                                        key={`${rel.media_type}-${rel.anilist_id || rel.mal_id || idx}`}
                                                        href={relHref}
                                                        className="anime-relation-card text-decoration-none"
                                                        onClick={(e) => handleSpaLinkClick(e, () => handleRelationClick(rel))}
                                                    >
                                                        {inner}
                                                    </a>
                                                ) : (
                                                    <div
                                                        key={`${rel.media_type}-${rel.anilist_id || rel.mal_id || idx}`}
                                                        className="anime-relation-card"
                                                        onClick={() => handleRelationClick(rel)}
                                                        role="button"
                                                        tabIndex={0}
                                                    >
                                                        {inner}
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
                                <div className="mb-3">
                                    <h3 className="anime-profile-section-heading mb-1 d-flex align-items-center gap-2">
                                        <Users size={15} style={{ color: 'var(--cat-acento, #a855f7)' }} />
                                        <span>Personajes de {manga.title}</span>
                                    </h3>
                                    <p className="small text-secondary mb-0" style={{ fontSize: '0.78rem' }}>
                                        Haz clic en cualquier personaje para abrir su ficha dedicada (o clic derecho para abrir en nueva pestaña).
                                    </p>
                                </div>

                                {characters.length > 0 && (
                                    <div className="anime-cast-toolbar">
                                        <div className="anime-cast-filter-pills">
                                            <button
                                                type="button"
                                                className={`anime-cast-filter-pill ${charRoleFilter === 'all' ? 'active' : ''}`}
                                                onClick={() => setCharRoleFilter('all')}
                                            >
                                                <span>Todos</span>
                                                <span className="anime-cast-filter-count">{charCounts.all}</span>
                                            </button>
                                            {charCounts.main > 0 && (
                                                <button
                                                    type="button"
                                                    className={`anime-cast-filter-pill ${charRoleFilter === 'main' ? 'active' : ''}`}
                                                    onClick={() => setCharRoleFilter('main')}
                                                >
                                                    <span>Principales</span>
                                                    <span className="anime-cast-filter-count">{charCounts.main}</span>
                                                </button>
                                            )}
                                            {charCounts.supporting > 0 && (
                                                <button
                                                    type="button"
                                                    className={`anime-cast-filter-pill ${charRoleFilter === 'supporting' ? 'active' : ''}`}
                                                    onClick={() => setCharRoleFilter('supporting')}
                                                >
                                                    <span>Secundarios</span>
                                                    <span className="anime-cast-filter-count">{charCounts.supporting}</span>
                                                </button>
                                            )}
                                        </div>

                                        <div className="anime-cast-search-wrap">
                                            <Search size={13} className="anime-cast-search-icon" />
                                            <input
                                                type="text"
                                                className="anime-cast-search-input"
                                                placeholder="Buscar personaje..."
                                                value={charSearch}
                                                onChange={(e) => setCharSearch(e.target.value)}
                                            />
                                            {charSearch && (
                                                <button
                                                    type="button"
                                                    className="anime-cast-search-clear"
                                                    onClick={() => setCharSearch('')}
                                                    aria-label="Limpiar búsqueda"
                                                >
                                                    <X size={11} />
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                )}

                                {characters.length === 0 ? (
                                    <div className="text-center py-4 text-secondary small">
                                        No se encontraron personajes registrados para esta obra aún.
                                    </div>
                                ) : filteredCharacters.length === 0 ? (
                                    <div className="text-center py-4 text-secondary small">
                                        No hay personajes que coincidan con "{charSearch}".
                                    </div>
                                ) : (
                                    <div className="anime-char-grid">
                                        {filteredCharacters.map((ch) => (
                                            <a
                                                key={ch.id}
                                                href={`/personaje/${ch.id}`}
                                                className="anime-char-card anime-va-card-clickable text-decoration-none"
                                                onClick={(e) =>
                                                    handleSpaLinkClick(e, () => {
                                                        setSelectedCharacter(ch)
                                                        window.scrollTo({ top: 0, behavior: 'smooth' })
                                                    })
                                                }
                                                title={`Ver ficha unificada de ${ch.name}`}
                                            >
                                                <div className="anime-char-side">
                                                    <img src={ch.image_url} alt={ch.name} loading="lazy" className="anime-char-avatar" />
                                                    <div className="overflow-hidden">
                                                        <div className="anime-cast-name">{ch.name}</div>
                                                        {ch.native_name && (
                                                            <div className="small text-secondary text-truncate" style={{ fontSize: '0.7rem' }}>
                                                                {ch.native_name}
                                                            </div>
                                                        )}
                                                        <div className="mt-1">
                                                            <span
                                                                className={`anime-staff-role-pill ${
                                                                    String(ch.role || '').toUpperCase() === 'MAIN' ? 'is-author' : ''
                                                                }`}
                                                            >
                                                                {ch.role_display}
                                                            </span>
                                                        </div>
                                                    </div>
                                                </div>
                                            </a>
                                        ))}
                                    </div>
                                )}
                            </div>
                        )}

                        {activeTab === 'staff' && (
                            <div className="anime-profile-section-card">
                                <div className="mb-3">
                                    <h3 className="anime-profile-section-heading mb-1 d-flex align-items-center gap-2">
                                        <Briefcase size={15} style={{ color: 'var(--cat-acento, #a855f7)' }} />
                                        <span>Autores, Ilustradores y Staff</span>
                                    </h3>
                                    <p className="small text-secondary mb-0" style={{ fontSize: '0.78rem' }}>
                                        Selecciona cualquier autor o miembro del equipo para ver su ficha y bibliografía completa.
                                    </p>
                                </div>

                                {authors.length > 0 && (
                                    <div className="anime-cast-toolbar">
                                        <div className="anime-cast-filter-pills">
                                            <button
                                                type="button"
                                                className={`anime-cast-filter-pill ${staffCategoryFilter === 'all' ? 'active' : ''}`}
                                                onClick={() => setStaffCategoryFilter('all')}
                                            >
                                                <span>Todos</span>
                                                <span className="anime-cast-filter-count">{staffCounts.all}</span>
                                            </button>
                                            {staffCounts.story > 0 && (
                                                <button
                                                    type="button"
                                                    className={`anime-cast-filter-pill ${staffCategoryFilter === 'story' ? 'active' : ''}`}
                                                    onClick={() => setStaffCategoryFilter('story')}
                                                >
                                                    <span>Autores / Historia</span>
                                                    <span className="anime-cast-filter-count">{staffCounts.story}</span>
                                                </button>
                                            )}
                                            {staffCounts.art > 0 && (
                                                <button
                                                    type="button"
                                                    className={`anime-cast-filter-pill ${staffCategoryFilter === 'art' ? 'active' : ''}`}
                                                    onClick={() => setStaffCategoryFilter('art')}
                                                >
                                                    <span>Ilustración</span>
                                                    <span className="anime-cast-filter-count">{staffCounts.art}</span>
                                                </button>
                                            )}
                                            {staffCounts.other > 0 && (
                                                <button
                                                    type="button"
                                                    className={`anime-cast-filter-pill ${staffCategoryFilter === 'other' ? 'active' : ''}`}
                                                    onClick={() => setStaffCategoryFilter('other')}
                                                >
                                                    <span>Otros roles</span>
                                                    <span className="anime-cast-filter-count">{staffCounts.other}</span>
                                                </button>
                                            )}
                                        </div>

                                        <div className="anime-cast-search-wrap">
                                            <Search size={13} className="anime-cast-search-icon" />
                                            <input
                                                type="text"
                                                className="anime-cast-search-input"
                                                placeholder="Buscar autor o rol..."
                                                value={staffSearch}
                                                onChange={(e) => setStaffSearch(e.target.value)}
                                            />
                                            {staffSearch && (
                                                <button
                                                    type="button"
                                                    className="anime-cast-search-clear"
                                                    onClick={() => setStaffSearch('')}
                                                    aria-label="Limpiar búsqueda"
                                                >
                                                    <X size={11} />
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                )}

                                {authors.length === 0 ? (
                                    <div className="text-center py-4 text-secondary small">
                                        No hay información de autores o staff registrada para esta obra.
                                    </div>
                                ) : filteredAuthors.length === 0 ? (
                                    <div className="text-center py-4 text-secondary small">
                                        No hay miembros del equipo que coincidan con "{staffSearch}".
                                    </div>
                                ) : (
                                    <div className="anime-staff-grid">
                                        {filteredAuthors.map((au) => (
                                            <a
                                                key={`${au.id}-${au.role}`}
                                                href={au.id ? `/staff/${au.id}` : '#'}
                                                onClick={(e) => {
                                                    if (!au.id) {
                                                        e.preventDefault()
                                                        return
                                                    }
                                                    handleSpaLinkClick(e, () => {
                                                        setSelectedStaff(au)
                                                        window.scrollTo({ top: 0, behavior: 'smooth' })
                                                    })
                                                }}
                                                className="anime-staff-card text-decoration-none"
                                                title={`Ver ficha de ${au.name}`}
                                            >
                                                <img
                                                    src={au.image_url || manga.image_url}
                                                    alt={au.name}
                                                    loading="lazy"
                                                    className="anime-char-avatar"
                                                />
                                                <div className="overflow-hidden flex-grow-1">
                                                    <div className="anime-cast-name">{au.name}</div>
                                                    {au.native_name && (
                                                        <div className="small text-secondary text-truncate" style={{ fontSize: '0.7rem' }}>
                                                            {au.native_name}
                                                        </div>
                                                    )}
                                                    <div className="mt-1">
                                                        <span
                                                            className={`anime-staff-role-pill ${
                                                                classifyAuthorRole(au) === 'story' ? 'is-author' : ''
                                                            }`}
                                                        >
                                                            {au.role_display}
                                                        </span>
                                                    </div>
                                                </div>
                                            </a>
                                        ))}
                                    </div>
                                )}
                            </div>
                        )}

                        {activeTab === 'relations' && (
                            <div className="anime-profile-section-card">
                                <h3 className="anime-profile-section-heading">
                                    Adaptaciones al Anime y Franquicia de {manga.title}
                                </h3>
                                {relations.length === 0 ? (
                                    <div className="small text-secondary py-2">
                                        Esta obra no tiene adaptaciones al anime ni obras vinculadas registradas aún.
                                    </div>
                                ) : (
                                    <div className="anime-profile-relations-grid">
                                        {relations.map((rel, idx) => {
                                            const relHref = getRelationHref(rel)
                                            const inner = (
                                                <>
                                                    <div className="anime-relation-poster-wrap">
                                                        <img
                                                            src={rel.image_url}
                                                            alt={rel.title}
                                                            className="anime-relation-poster-img"
                                                            loading="lazy"
                                                        />
                                                    </div>
                                                    <div className="anime-relation-info">
                                                        <div className="anime-relation-badge-row">
                                                            <span className={`anime-relation-badge relation-${(rel.relation_type || 'other').toLowerCase()}`}>
                                                                {rel.relation_type_display || rel.relation_type} ({rel.format_display || rel.media_type})
                                                            </span>
                                                        </div>
                                                        <div className="anime-relation-title">{rel.title}</div>
                                                        <div className="anime-relation-meta">
                                                            {rel.year && <span>{rel.year}</span>}
                                                            {rel.media_type === 'ANIME' && <span>· Abrir en Catálogo de Anime</span>}
                                                        </div>
                                                    </div>
                                                </>
                                            )
                                            return relHref ? (
                                                <a
                                                    key={`${rel.media_type}-${rel.anilist_id || rel.mal_id || idx}`}
                                                    href={relHref}
                                                    className="anime-relation-card text-decoration-none"
                                                    onClick={(e) => handleSpaLinkClick(e, () => handleRelationClick(rel))}
                                                >
                                                    {inner}
                                                </a>
                                            ) : (
                                                <div
                                                    key={`${rel.media_type}-${rel.anilist_id || rel.mal_id || idx}`}
                                                    className="anime-relation-card"
                                                    onClick={() => handleRelationClick(rel)}
                                                    role="button"
                                                    tabIndex={0}
                                                >
                                                    {inner}
                                                </div>
                                            )
                                        })}
                                    </div>
                                )}
                            </div>
                        )}

                        {activeTab === 'recommendations' && (
                            <div className="anime-profile-section-card">
                                <h3 className="anime-profile-section-heading">
                                    {isNovel
                                        ? `Novelas Ligeras Recomendadas si te gustó ${manga.title}`
                                        : `Obras Recomendadas si te gustó ${manga.title}`}
                                </h3>
                                {loadingRecs ? (
                                    <div className="text-center py-4">
                                        <Loader2
                                            size={24}
                                            className="text-secondary"
                                            style={{ animation: 'spin 1s linear infinite' }}
                                        />
                                    </div>
                                ) : similarRecs.length === 0 ? (
                                    <div className="small text-secondary py-3">
                                        No hay recomendaciones registradas para esta obra aún.
                                    </div>
                                ) : (
                                    <div className="anime-profile-recs-grid">
                                        {similarRecs.map((rec) => {
                                            const recHref = rec.is_novel ? `/novela/${rec.anilist_id}` : `/manga/${rec.anilist_id}`
                                            return (
                                                <a
                                                    key={rec.anilist_id}
                                                    href={recHref}
                                                    className="anime-profile-rec-card text-decoration-none"
                                                    onClick={(e) =>
                                                        handleSpaLinkClick(e, () => {
                                                            if (rec.is_novel) {
                                                                navigate(`/novela/${rec.anilist_id}`)
                                                            } else if (onSelectManga && !isNovel) {
                                                                onSelectManga(rec.anilist_id)
                                                            } else {
                                                                navigate(`/manga/${rec.anilist_id}`)
                                                            }
                                                            window.scrollTo({ top: 0, behavior: 'smooth' })
                                                        })
                                                    }
                                                >
                                                    <img
                                                        src={rec.image_url}
                                                        alt={rec.title}
                                                        loading="lazy"
                                                        className="anime-profile-rec-img"
                                                    />
                                                    <div className="p-2">
                                                        <div className="small fw-bold text-white text-truncate">
                                                            {rec.title}
                                                        </div>
                                                        <div
                                                            className="small text-secondary d-flex align-items-center justify-content-between mt-1"
                                                            style={{ fontSize: '0.72rem' }}
                                                        >
                                                            <span className="text-warning">
                                                                ★ {rec.score ? Number(rec.score).toFixed(2) : 'N/A'}
                                                            </span>
                                                            <span>
                                                                {rec.strength
                                                                    ? `${rec.strength} votos`
                                                                    : rec.match_percent
                                                                      ? `${rec.match_percent}% afín`
                                                                      : rec.subtype_display}
                                                            </span>
                                                        </div>
                                                    </div>
                                                </a>
                                            )
                                        })}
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
                mangaAltTitle={manga.title_english || undefined}
                isNovel={manga.format === 'NOVEL'}
                currentChapterRead={myEntry?.chapters_read || 0}
                totalChapters={manga.chapters ?? null}
                accentColor={acento}
                onChapterProgress={handleReaderChapterProgress}
            />
        </section>
    )
}
