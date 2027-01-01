import React, { useState, useMemo, useEffect } from 'react'
import { navigate, handleSpaLinkClick } from '../../utils/navigation'
import {
    ArrowLeft,
    BookOpen,
    Building2,
    Calendar,
    Heart,
    Plus,
    Sparkles,
    Tag,
    TrendingUp,
    Eye,
    EyeOff,
    Loader2,
    Play,
    ExternalLink,
    Bell,
    Briefcase,
    GitFork,
    Users,
    Search,
    X,
} from 'lucide-react'
import {
    useAnimeDetailQuery,
    useAnimeRecommendations,
    useAnimeRelationsQuery,
    useAnimeCharactersStreamingQuery,
} from '../../hooks/useCatalog'
import type { AnimeCharacterItem, AnimeStaffMember } from '../../services/catalogApi'
import { AnimeCharacterView } from './AnimeCharacterView'
import { AnimeStaffView } from './AnimeStaffView'
import { useMyList } from '../../hooks/useMyList'
import { useAuth } from '../../context/AuthContext'
import { useThemeAccent } from '../../hooks/useThemeAccent'
import { useAssociatedLinks } from '../../hooks/useAssociatedLinks'
import type { ApiAnimeData, EstadoLista } from '../../services/userListApi'
import { ESCALA_NOTAS } from '../mi-lista/mi-lista-data'
import { getTagDescription } from '../../shared/tagDescriptions'
import { AnimeScoreHistoryChart } from './AnimeScoreHistoryChart'
import { fetchMangasByAnime, type ApiMangaData } from '../../services/mangaApi'
import './catalogo.css'

interface AnimeProfileViewProps {
    malId: number
    initialAnime?: ApiAnimeData | null
    onBack?: () => void
    onSelectAnime?: (malId: number, anime?: ApiAnimeData) => void
    onFilterByGenreOrTag?: (term: string, isTag?: boolean) => void
    onFilterByStudio?: (studio: string) => void
    backLabel?: string
    sectionLabel?: string
}

export const AnimeProfileView: React.FC<AnimeProfileViewProps> = ({
    malId,
    initialAnime = null,
    onBack,
    onSelectAnime,
    onFilterByGenreOrTag,
    onFilterByStudio,
    backLabel,
    sectionLabel,
}) => {
    const { isAuthenticated } = useAuth()
    const { acento } = useThemeAccent()
    const { filas, agregarAnime, actualizar, quitar } = useMyList()
    const { openAnimeLink, isEnabled: isLinksEnabled } = useAssociatedLinks()

    const { data: fetchedAnime, isLoading } = useAnimeDetailQuery(malId)
    const { data: recommendations = [], isLoading: loadingRecs } = useAnimeRecommendations(malId)
    const { data: fetchedRelations = [], isLoading: loadingRelations } = useAnimeRelationsQuery(malId)
    const { data: charsStreamingData, isLoading: loadingCharsStreaming } = useAnimeCharactersStreamingQuery(malId)

    const anime = fetchedAnime || initialAnime
    const isInitialStub = Boolean(
        !fetchedAnime &&
            initialAnime &&
            (!initialAnime.image_url ||
                initialAnime.image_url.toLowerCase().includes('placeholder') ||
                (initialAnime.synopsis || '').startsWith('Importado desde Top MyAnimeList') ||
                (initialAnime.synopsis || '').startsWith('Importado automáticamente desde MyAnimeList'))
    )
    const characters = charsStreamingData?.characters || []
    const streamingPlatforms =
        charsStreamingData?.streaming && charsStreamingData.streaming.length > 0
            ? charsStreamingData.streaming
            : anime?.streaming_data || []
    const staffMembers = charsStreamingData?.staff || []

    const relations = useMemo(() => {
        if (fetchedRelations && fetchedRelations.length > 0) return fetchedRelations
        if (anime?.relations_data && anime.relations_data.length > 0) return anime.relations_data
        return []
    }, [fetchedRelations, anime?.relations_data])

    const [activeTab, setActiveTab] = useState<'details' | 'characters' | 'staff' | 'stats' | 'recommendations'>('details')
    const [selectedCharacter, setSelectedCharacter] = useState<AnimeCharacterItem | null>(null)
    const [selectedStaff, setSelectedStaff] = useState<(Partial<AnimeStaffMember> & { id: number }) | null>(null)
    const [relatedMangas, setRelatedMangas] = useState<ApiMangaData[]>([])
    const [charRoleFilter, setCharRoleFilter] = useState<'all' | 'main' | 'supporting'>('all')
    const [charSearch, setCharSearch] = useState('')
    const [staffCategoryFilter, setStaffCategoryFilter] = useState<'all' | 'author' | 'production'>('all')
    const [staffSearch, setStaffSearch] = useState('')

    const charCounts = useMemo(() => {
        let main = 0
        let supporting = 0
        for (const ch of characters) {
            const r = (ch.role || ch.role_display || '').toLowerCase()
            if (r.includes('main') || r.includes('principal')) main++
            else supporting++
        }
        return { all: characters.length, main, supporting }
    }, [characters])

    const filteredCharacters = useMemo(() => {
        const q = charSearch.trim().toLowerCase()
        return characters.filter((ch) => {
            if (charRoleFilter !== 'all') {
                const r = (ch.role || ch.role_display || '').toLowerCase()
                const isMain = r.includes('main') || r.includes('principal')
                if (charRoleFilter === 'main' && !isMain) return false
                if (charRoleFilter === 'supporting' && isMain) return false
            }
            if (q) {
                const vaName = ch.voice_actors?.[0]?.name?.toLowerCase() || ''
                const match =
                    ch.name.toLowerCase().includes(q) ||
                    (ch.native_name || '').toLowerCase().includes(q) ||
                    vaName.includes(q)
                if (!match) return false
            }
            return true
        })
    }, [characters, charRoleFilter, charSearch])

    const staffCounts = useMemo(() => {
        let author = 0
        let production = 0
        for (const st of staffMembers) {
            if (st.category === 'author') author++
            else production++
        }
        return { all: staffMembers.length, author, production }
    }, [staffMembers])

    const filteredStaff = useMemo(() => {
        const q = staffSearch.trim().toLowerCase()
        return staffMembers.filter((st) => {
            if (staffCategoryFilter === 'author' && st.category !== 'author') return false
            if (staffCategoryFilter === 'production' && st.category === 'author') return false
            if (q) {
                const match =
                    st.name.toLowerCase().includes(q) ||
                    (st.native_name || '').toLowerCase().includes(q) ||
                    (st.role_display || '').toLowerCase().includes(q)
                if (!match) return false
            }
            return true
        })
    }, [staffMembers, staffCategoryFilter, staffSearch])

    useEffect(() => {
        setSelectedCharacter(null)
        setSelectedStaff(null)
        setCharRoleFilter('all')
        setCharSearch('')
        setStaffCategoryFilter('all')
        setStaffSearch('')
        let active = true
        fetchMangasByAnime(malId)
            .then((items) => {
                if (active) setRelatedMangas(items)
            })
            .catch(() => {
                if (active) setRelatedMangas([])
            })
        return () => {
            active = false
        }
    }, [malId])

    // Si se navega desde la vitrina de Personajes Favoritos del perfil (/anime/:malId?character=:charId), abrir el personaje
    useEffect(() => {
        if (!characters.length || selectedCharacter) return
        try {
            const searchStr =
                window.location.search ||
                (window.location.hash.includes('?')
                    ? window.location.hash.slice(window.location.hash.indexOf('?'))
                    : '')
            if (!searchStr) return
            const params = new URLSearchParams(searchStr)
            const charParam = params.get('character')
            if (charParam && /^\d+$/.test(charParam)) {
                const targetId = Number(charParam)
                const match = characters.find((c) => Number(c.id) === targetId)
                if (match) {
                    setSelectedCharacter(match)
                    // Limpiar el parámetro para que no reabra el personaje al refrescar datos
                    try {
                        window.history.replaceState(null, '', window.location.pathname)
                    } catch {}
                }
            }
        } catch { }
    }, [characters])
    const [showSpoilers, setShowSpoilers] = useState(false)
    const [hoveredTag, setHoveredTag] = useState<string | null>(null)
    const [savingList, setSavingList] = useState(false)

    // Entrada actual del usuario en Mi Lista (si ya lo tiene agregado)
    const myEntry = useMemo(
        () => filas.find((f) => Number(f.malId) === Number(malId)) || null,
        [filas, malId]
    )

    const [localEp, setLocalEp] = useState<string>('0')

    useEffect(() => {
        if (myEntry) {
            setLocalEp(String(myEntry.episodiosVistos ?? 0))
        }
    }, [myEntry?.episodiosVistos])

    const { mainTags, secondaryTags, spoilerCount } = useMemo(() => {
        const raw = anime?.tags_data || []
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
    }, [anime?.tags_data, showSpoilers])

    const handleAddToMyList = async (initialStatus: EstadoLista = 'pendiente') => {
        if (!anime) return
        if (!isAuthenticated) {
            const dialog = document.getElementById('loginDialog') as HTMLDialogElement | null
            dialog?.showModal()
            return
        }
        setSavingList(true)
        try {
            await agregarAnime(
                {
                    id: `entry_${anime.mal_id}_${Date.now()}`,
                    malId: anime.mal_id,
                    estado: initialStatus,
                    nota: null,
                    episodiosVistos: initialStatus === 'visto' ? anime.episodes || 0 : 0,
                    favorito: false,
                    tags: [],
                    comentario: '',
                },
                anime
            )
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Error al agregar anime a Mi Lista'
            if (msg.includes('iniciar sesión') || msg.includes('credenciales') || !isAuthenticated) {
                const dialog = document.getElementById('loginDialog') as HTMLDialogElement | null
                dialog?.showModal()
            }
            console.error('Error al agregar anime a Mi Lista:', err)
        } finally {
            setSavingList(false)
        }
    }

    const handleUpdateStatus = (newStatus: EstadoLista) => {
        if (!myEntry || !anime) return
        const changes: Partial<{ estado: EstadoLista; episodiosVistos: number }> = {
            estado: newStatus,
        }
        if (newStatus === 'visto' && anime.episodes) {
            changes.episodiosVistos = anime.episodes
        }
        actualizar(malId, changes).catch((err) => {
            console.error('Error al actualizar estado:', err)
        })
    }

    const handleUpdateScore = (newScoreStr: string) => {
        if (!myEntry) return
        const scoreVal = newScoreStr === '' ? null : Number(newScoreStr)
        actualizar(malId, { nota: scoreVal }).catch((err) => {
            console.error('Error al actualizar nota:', err)
        })
    }

    const handleDecrementEpisodes = () => {
        if (!myEntry) return
        const prevEps = Math.max(0, (myEntry.episodiosVistos || 0) - 1)
        actualizar(Number(malId), { episodiosVistos: prevEps }).catch((err) => {
            console.error('Error al decrementar episodios:', err)
        })
    }

    const handleIncrementEpisodes = () => {
        if (!myEntry) return
        const maxEps = anime?.episodes || 9999
        const nextEps = Math.min(maxEps, (myEntry.episodiosVistos || 0) + 1)
        const nextStatus: EstadoLista =
            anime?.episodes && nextEps >= anime.episodes ? 'visto' : myEntry.estado === 'pendiente' ? 'viendo' : myEntry.estado
        actualizar(Number(malId), { episodiosVistos: nextEps, estado: nextStatus }).catch((err) => {
            console.error('Error al incrementar episodios:', err)
        })
    }

    const handleCommitEpisodes = () => {
        if (!myEntry) return
        const num = Math.max(0, parseInt(localEp, 10) || 0)
        const maxEps = anime?.episodes || 9999
        const finalVal = Math.min(maxEps, num)
        setLocalEp(String(finalVal))
        const nextStatus: EstadoLista =
            anime?.episodes && finalVal >= anime.episodes ? 'visto' : myEntry.estado === 'pendiente' && finalVal > 0 ? 'viendo' : myEntry.estado
        actualizar(Number(malId), { episodiosVistos: finalVal, estado: nextStatus }).catch((err) => {
            console.error('Error al guardar episodios:', err)
        })
    }

    const handleToggleFavorite = () => {
        if (!myEntry) return
        actualizar(malId, { favorito: !myEntry.favorito }).catch((err) => {
            console.error('Error al alternar favorito:', err)
        })
    }

    const handleRemoveFromMyList = async () => {
        if (!myEntry) return
        setSavingList(true)
        try {
            await quitar(Number(malId))
        } finally {
            setSavingList(false)
        }
    }

    if (isLoading && (!anime || isInitialStub)) {
        return (
            <section className="cat-root py-5 px-3">
                <div className="container text-center py-5" style={{ maxWidth: '1240px' }}>
                    <Loader2
                        size={34}
                        className="text-secondary mb-3"
                        style={{ animation: 'spin 1s linear infinite' }}
                    />
                    <div className="text-white fw-semibold">Cargando perfil del anime...</div>
                </div>
            </section>
        )
    }

    if (!anime) {
        return (
            <section className="cat-root py-5 px-3">
                <div className="container text-center py-5" style={{ maxWidth: '1240px' }}>
                    <h3 className="h5 text-white fw-bold mb-2">No se encontró el anime solicitado</h3>
                    <button
                        type="button"
                        className="cat-btn-search py-2 px-4 mt-2"
                        onClick={() => (onBack ? onBack() : navigate('/catalogo'))}
                    >
                        {backLabel || 'Volver al Catálogo'}
                    </button>
                </div>
            </section>
        )
    }

    const scoreNum = anime.score ? Number(anime.score) : null
    const statusUpper = String(anime.status || 'FINISHED').toUpperCase()
    const isReleasing = statusUpper === 'RELEASING' || statusUpper === 'AIRING' || statusUpper === 'CURRENTLY AIRING'
    const airedCount = typeof anime.aired_episodes === 'number' && anime.aired_episodes > 0 ? anime.aired_episodes : null
    const totalCount = typeof anime.episodes === 'number' && anime.episodes > 0 ? anime.episodes : null

    const statusLabelMap: Record<string, string> = {
        RELEASING: 'En emisión',
        AIRING: 'En emisión',
        'CURRENTLY AIRING': 'En emisión',
        FINISHED: 'Finalizado',
        NOT_YET_RELEASED: 'Próximo estreno',
        HIATUS: 'En pausa',
        CANCELLED: 'Cancelado',
    }
    const statusLabel = statusLabelMap[statusUpper] || anime.status || 'Finalizado'

    const episodesDisplay = isReleasing
        ? airedCount && totalCount
            ? `${airedCount} / ${totalCount} emitidos`
            : airedCount
              ? `${airedCount} emitidos (en emisión)`
              : totalCount
                ? `${totalCount}`
                : 'En emisión'
        : totalCount
          ? `${totalCount}`
          : airedCount
            ? `${airedCount} emitidos`
            : 'Desconocido'

    const episodesShortLabel = isReleasing
        ? airedCount && totalCount
            ? `${airedCount}/${totalCount} caps`
            : airedCount
              ? `${airedCount} caps emitidos`
              : totalCount
                ? `${totalCount} episodios`
                : null
        : totalCount
          ? `${totalCount} ${totalCount === 1 ? 'episodio' : 'episodios'}`
          : airedCount
            ? `${airedCount} caps`
            : null

    if (selectedStaff) {
        return (
            <section
                className="cat-root py-4 px-3 px-md-4"
                style={{ '--cat-acento': acento, '--ml-acento': acento } as React.CSSProperties}
            >
                <div className="container" style={{ maxWidth: '1240px' }}>
                    <AnimeStaffView
                        staffId={selectedStaff.id}
                        animeTitle={anime.title}
                        initialStaff={selectedStaff}
                        onBack={() => {
                            setSelectedStaff(null)
                            window.scrollTo({ top: 0, behavior: 'smooth' })
                        }}
                        onSelectCharacter={(nextMalId, charId) => {
                            setSelectedStaff(null)
                            if (Number(nextMalId) === Number(anime.mal_id)) {
                                const match = characters.find((c) => Number(c.id) === Number(charId))
                                if (match) {
                                    setSelectedCharacter(match)
                                }
                                window.scrollTo({ top: 0, behavior: 'smooth' })
                                return
                            }
                            setSelectedCharacter(null)
                            if (onSelectAnime) {
                                onSelectAnime(nextMalId)
                            } else {
                                navigate(`/anime/${nextMalId}`)
                            }
                            // El parámetro ?character abre automáticamente la ficha del personaje al cargar el anime destino
                            navigate(`/anime/${nextMalId}?character=${charId}`, { replace: true })
                            window.scrollTo({ top: 0, behavior: 'smooth' })
                        }}
                        onSelectAnime={(nextMalId) => {
                            setSelectedStaff(null)
                            setSelectedCharacter(null)
                            if (onSelectAnime) {
                                onSelectAnime(nextMalId)
                            } else {
                                navigate(`/anime/${nextMalId}`)
                            }
                            window.scrollTo({ top: 0, behavior: 'smooth' })
                        }}
                    />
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
                        malId={anime.mal_id}
                        animeTitle={anime.title}
                        initialCharacter={selectedCharacter}
                        onBack={() => {
                            setSelectedCharacter(null)
                            window.scrollTo({ top: 0, behavior: 'smooth' })
                        }}
                        onSelectAnime={(nextMalId) => {
                            setSelectedCharacter(null)
                            if (onSelectAnime) {
                                onSelectAnime(nextMalId)
                            } else {
                                navigate(`/anime/${nextMalId}`)
                            }
                            window.scrollTo({ top: 0, behavior: 'smooth' })
                        }}
                        onSelectStaff={(va) => {
                            if (va.id) {
                                setSelectedStaff({
                                    id: va.id,
                                    name: va.name,
                                    native_name: va.native_name,
                                    image_url: va.image_url,
                                    language_display: va.language_display || va.language,
                                    role_display: 'Actor / Actriz de Voz (Seiyuu)',
                                })
                                window.scrollTo({ top: 0, behavior: 'smooth' })
                            }
                        }}
                    />
                </div>
            </section>
        )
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
                        onClick={() => (onBack ? onBack() : navigate('/catalogo'))}
                        className="anime-profile-back-btn"
                    >
                        <ArrowLeft size={15} />
                        <span>{backLabel || 'Volver al Catálogo'}</span>
                    </button>

                    <div className="small text-secondary font-mono" style={{ fontSize: '0.75rem' }}>
                        {sectionLabel || 'Catálogo'} &rsaquo; Anime &rsaquo; <span className="text-white">{anime.title}</span>
                    </div>
                </div>

                {/* Cabecera Hero tipo Perfil con Banner sutil */}
                <div className="anime-profile-hero mb-4">
                    <div
                        className="anime-profile-hero-bg"
                        style={{
                            backgroundImage: `url(${anime.banner_url || anime.image_url})`,
                        }}
                    />
                    <div className="anime-profile-hero-overlay" />

                    <div className="anime-profile-hero-content">
                        <div className="d-flex flex-wrap align-items-center gap-2 mb-1">
                            <span className="anime-profile-format-pill">{anime.type || 'TV'}</span>
                            {anime.season_display && (
                                <span className="anime-profile-season-pill">
                                    <Calendar size={12} /> {anime.season_display}
                                </span>
                            )}
                            {anime.studio && (
                                <a
                                    href={`/catalogo/1?studio=${encodeURIComponent(anime.studio)}`}
                                    className="anime-profile-studio-pill text-decoration-none"
                                    onClick={(e) => handleSpaLinkClick(e, () => onFilterByStudio?.(anime.studio!))}
                                >
                                    <Building2 size={12} /> {anime.studio}
                                </a>
                            )}
                        </div>
                        <h1 className="anime-profile-main-title">{anime.title}</h1>
                        {(anime.title_english || anime.title_japanese) && (
                            <div className="anime-profile-subtitles">
                                {anime.title_english && anime.title_english !== anime.title && (
                                    <span>{anime.title_english}</span>
                                )}
                                {anime.title_japanese && (
                                    <span className="opacity-75">{anime.title_japanese}</span>
                                )}
                            </div>
                        )}
                    </div>
                </div>

                {/* Layout de 2 Columnas (Estilo Ficha Perfil MAL / AniList) */}
                <div className="anime-profile-grid">
                    {/* ================= COLUMNA IZQUIERDA (SIDEBAR) ================= */}
                    <aside className="anime-profile-sidebar">
                        {/* 1. Póster Oficial */}
                        <div className="anime-profile-poster-card">
                            <img
                                src={anime.image_url}
                                alt={anime.title}
                                className="anime-profile-poster-img"
                            />
                        </div>

                        {/* 2. Panel de Estado en Mi Lista (Edit Status) */}
                        <div className="anime-profile-panel">
                            <div className="anime-profile-panel-title">Mi Lista</div>

                            {!myEntry ? (
                                <div className="d-flex flex-column gap-2">
                                    {anime.status === 'NOT_YET_RELEASED' || (anime.release_date && new Date(anime.release_date) > new Date()) ? (
                                        <button
                                            type="button"
                                            disabled={savingList}
                                            onClick={() => handleAddToMyList('esperando')}
                                            className="cat-btn-search w-100 py-2 d-flex align-items-center justify-content-center gap-2"
                                            style={{
                                                background: 'linear-gradient(135deg, rgba(56, 189, 248, 0.2), rgba(167, 139, 250, 0.2))',
                                                borderColor: 'var(--ml-esperando, #38bdf8)',
                                                color: '#38bdf8',
                                                fontWeight: 700,
                                            }}
                                        >
                                            <Bell size={15} />
                                            <span>{savingList ? 'Guardando...' : 'Esperando su estreno'}</span>
                                        </button>
                                    ) : (
                                        <button
                                            type="button"
                                            disabled={savingList}
                                            onClick={() => handleAddToMyList('pendiente')}
                                            className="cat-btn-search w-100 py-2 d-flex align-items-center justify-content-center gap-2"
                                        >
                                            <Plus size={15} />
                                            <span>{savingList ? 'Guardando...' : 'Añadir a Mi Lista'}</span>
                                        </button>
                                    )}
                                    <div className="d-grid grid-cols-2 gap-1.5" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.4rem' }}>
                                        <button
                                            type="button"
                                            disabled={savingList}
                                            onClick={() => handleAddToMyList('viendo')}
                                            className="anime-profile-mini-btn"
                                        >
                                            Marcar Viendo
                                        </button>
                                        <button
                                            type="button"
                                            disabled={savingList}
                                            onClick={() => handleAddToMyList(anime.status === 'NOT_YET_RELEASED' ? 'pendiente' : 'esperando')}
                                            className="anime-profile-mini-btn"
                                        >
                                            {anime.status === 'NOT_YET_RELEASED' ? 'Marcar Pendiente' : 'Esperando Estreno'}
                                        </button>
                                    </div>

                                    {isLinksEnabled && (
                                        <button
                                            type="button"
                                            onClick={(e) => openAnimeLink({ title: anime.title, title_english: anime.title_english }, e)}
                                            className="anime-profile-btn-ver mt-1"
                                            title={`Abrir enlace asociado a ${anime.title}`}
                                        >
                                            <Play size={13} fill="currentColor" />
                                            <span>Ver en enlace asociado</span>
                                            <ExternalLink size={12} />
                                        </button>
                                    )}
                                </div>
                            ) : (
                                <div className="anime-mylist-body">
                                    {/* Estado */}
                                    <div className="anime-mylist-field">
                                        <label className="anime-mylist-label">Estado</label>
                                        <select
                                            className="cat-select anime-mylist-select"
                                            value={myEntry.estado}
                                            onChange={(e) => {
                                                if (e.target.value === 'eliminar') {
                                                    handleRemoveFromMyList()
                                                } else {
                                                    handleUpdateStatus(e.target.value as EstadoLista)
                                                }
                                            }}
                                        >
                                            <option value="viendo">🟢 Viendo</option>
                                            <option value="visto">🔵 Completado</option>
                                            <option value="pendiente">⚪ Pendiente</option>
                                            <option value="esperando">⏳ Esperando estreno</option>
                                            <option value="dropeado">🔴 Dropeado</option>
                                            <option value="eliminar">🗑️ Quitar de Mi Lista</option>
                                        </select>
                                    </div>

                                    {/* Episodios */}
                                    <div className="anime-mylist-field">
                                        <div className="d-flex align-items-center justify-content-between">
                                            <label className="anime-mylist-label mb-0">Episodios</label>
                                            {totalCount !== null && totalCount > 0 && (
                                                <span className="anime-mylist-pct">
                                                    {Math.min(100, Math.round(((myEntry.episodiosVistos || 0) / totalCount) * 100))}%
                                                </span>
                                            )}
                                        </div>
                                        <div className="anime-mylist-stepper">
                                            <button
                                                type="button"
                                                onClick={handleDecrementEpisodes}
                                                className="anime-mylist-step-btn"
                                                disabled={(myEntry.episodiosVistos || 0) <= 0}
                                                title="Restar 1 episodio visto"
                                            >
                                                −
                                            </button>
                                            <div className="anime-mylist-ep-center">
                                                <input
                                                    type="text"
                                                    inputMode="numeric"
                                                    pattern="[0-9]*"
                                                    value={localEp}
                                                    onChange={(e) => setLocalEp(e.target.value.replace(/[^0-9]/g, ''))}
                                                    onBlur={handleCommitEpisodes}
                                                    onKeyDown={(e) => {
                                                        if (e.key === 'Enter') handleCommitEpisodes()
                                                    }}
                                                    className="anime-mylist-ep-input"
                                                    title="Escribe el episodio y presiona Enter"
                                                />
                                                <span className="anime-mylist-ep-total">
                                                    / {totalCount || (airedCount ? `${airedCount}+` : '?')}
                                                </span>
                                            </div>
                                            <button
                                                type="button"
                                                onClick={handleIncrementEpisodes}
                                                className="anime-mylist-step-btn is-plus"
                                                title="Sumar 1 episodio visto"
                                            >
                                                +
                                            </button>
                                        </div>
                                        {totalCount !== null && totalCount > 0 && (
                                            <div className="anime-mylist-progress-track">
                                                <div
                                                    className="anime-mylist-progress-fill"
                                                    style={{
                                                        width: `${Math.min(100, Math.round(((myEntry.episodiosVistos || 0) / totalCount) * 100))}%`,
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
                                            value={myEntry.nota ?? ''}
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

                                    {/* Acciones */}
                                    <div className="anime-mylist-actions">
                                        <button
                                            type="button"
                                            onClick={handleToggleFavorite}
                                            className={`anime-profile-fav-btn ${myEntry.favorito ? 'active' : ''}`}
                                        >
                                            <Heart
                                                size={14}
                                                fill={myEntry.favorito ? '#f43f5e' : 'none'}
                                                color={myEntry.favorito ? '#f43f5e' : 'currentColor'}
                                            />
                                            <span>
                                                {myEntry.favorito ? 'En tus Favoritos' : 'Añadir a Favoritos'}
                                            </span>
                                        </button>

                                        {isLinksEnabled && (
                                            <button
                                                type="button"
                                                onClick={(e) => openAnimeLink({ title: anime.title, title_english: anime.title_english }, e)}
                                                className="anime-profile-btn-ver anime-mylist-link-btn"
                                                title={`Abrir enlace asociado a ${anime.title}`}
                                            >
                                                <Play size={12} fill="currentColor" />
                                                <span>Ver en enlace asociado</span>
                                                <ExternalLink size={12} style={{ opacity: 0.75 }} />
                                            </button>
                                        )}
                                    </div>
                                </div>
                            )}
                        </div>

                        {/* 2.5 Plataformas Legales de Streaming Oficiales */}
                        {streamingPlatforms.length > 0 && (
                            <div className="anime-profile-panel">
                                <div className="anime-profile-panel-title">Dónde Ver Oficialmente</div>
                                <div className="anime-streaming-list">
                                    {streamingPlatforms.map((sp) => (
                                        <a
                                            key={sp.site}
                                            href={sp.url}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="anime-streaming-item"
                                            style={{ '--sp-brand': sp.color || '#a855f7' } as React.CSSProperties}
                                            title={`Ver ${anime.title} en ${sp.site}`}
                                        >
                                            <div className="anime-streaming-left">
                                                <span className="anime-streaming-icon-box">
                                                    {sp.icon ? (
                                                        <img src={sp.icon} alt={sp.site} />
                                                    ) : (
                                                        <Play size={11} fill="#ffffff" color="#ffffff" />
                                                    )}
                                                </span>
                                                <span className="anime-streaming-name">{sp.site}</span>
                                            </div>
                                            <span className="anime-streaming-action">
                                                <span>Ver</span>
                                                <ExternalLink size={12} />
                                            </span>
                                        </a>
                                    ))}
                                </div>
                            </div>
                        )}

                        {/* 2.6 Obra Original / Manga Relacionado (Cruce Bidireccional Anime <-> Manga) */}
                        {relatedMangas.length > 0 && (
                            <div className="anime-profile-panel">
                                <div className="anime-profile-panel-title d-flex align-items-center gap-2">
                                    <BookOpen size={13} color="#10b981" />
                                    <span>Manga / Obra Original</span>
                                </div>
                                <div className="d-flex flex-column gap-2">
                                    {relatedMangas.map((rm) => {
                                        const mangaHref =
                                            rm.format === 'NOVEL'
                                                ? `/novela/${rm.anilist_id || rm.id}`
                                                : `/manga/${rm.anilist_id || rm.id}`
                                        return (
                                            <a
                                                key={rm.id || rm.anilist_id}
                                                href={mangaHref}
                                                onClick={(e) =>
                                                    handleSpaLinkClick(e, () => {
                                                        navigate(mangaHref)
                                                        window.scrollTo({ top: 0, behavior: 'smooth' })
                                                    })
                                                }
                                                className="d-flex align-items-center gap-2.5 p-2 rounded-3 text-start w-100 text-decoration-none"
                                                style={{
                                                    background: 'rgba(16, 185, 129, 0.08)',
                                                    border: '1px solid rgba(16, 185, 129, 0.28)',
                                                    cursor: 'pointer',
                                                }}
                                            >
                                                <img
                                                    src={rm.image_url}
                                                    alt={rm.title}
                                                    style={{ width: 38, height: 54, objectFit: 'cover', borderRadius: 6, flexShrink: 0 }}
                                                />
                                                <div style={{ minWidth: 0 }}>
                                                    <div className="small fw-bold text-white text-truncate">{rm.title}</div>
                                                    <div style={{ fontSize: '0.7rem', color: '#34d399' }}>
                                                        {rm.subtype_display} · Ver ficha de manga →
                                                    </div>
                                                </div>
                                            </a>
                                        )
                                    })}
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
                                        {anime.title_english || anime.title}
                                    </span>
                                </div>
                                {anime.title_japanese && (
                                    <div className="anime-profile-info-row">
                                        <span className="anime-profile-info-key">Japonés:</span>
                                        <span className="anime-profile-info-val">{anime.title_japanese}</span>
                                    </div>
                                )}
                            </div>
                        </div>

                        {/* 4. Ficha de Información (Information) */}
                        <div className="anime-profile-panel">
                            <div className="anime-profile-panel-title">Información</div>
                            <div className="anime-profile-info-list">
                                <div className="anime-profile-info-row">
                                    <span className="anime-profile-info-key">Formato:</span>
                                    <span className="anime-profile-info-val">{anime.type || 'TV'}</span>
                                </div>
                                <div className="anime-profile-info-row">
                                    <span className="anime-profile-info-key">Episodios:</span>
                                    <span className="anime-profile-info-val">{episodesDisplay}</span>
                                </div>
                                <div className="anime-profile-info-row">
                                    <span className="anime-profile-info-key">Estado:</span>
                                    <span className="anime-profile-info-val">{statusLabel}</span>
                                </div>
                                <div className="anime-profile-info-row">
                                    <span className="anime-profile-info-key">Estreno:</span>
                                    <span className="anime-profile-info-val">
                                        {anime.season_display || anime.season_year || 'N/A'}
                                    </span>
                                </div>
                                <div className="anime-profile-info-row">
                                    <span className="anime-profile-info-key">Estudio:</span>
                                    {anime.studio ? (
                                        <a
                                            href={`/catalogo/1?studio=${encodeURIComponent(anime.studio)}`}
                                            className="anime-profile-inline-link text-decoration-none"
                                            onClick={(e) => handleSpaLinkClick(e, () => onFilterByStudio?.(anime.studio!))}
                                        >
                                            {anime.studio}
                                        </a>
                                    ) : (
                                        <span className="anime-profile-info-val">No especificado</span>
                                    )}
                                </div>
                                <div className="anime-profile-info-row">
                                    <span className="anime-profile-info-key">Duración:</span>
                                    <span className="anime-profile-info-val">
                                        {anime.duration ? `${Math.round(Number(anime.duration))} min. por ep.` : '24 min. por ep.'}
                                    </span>
                                </div>
                                {anime.genres && anime.genres.length > 0 && (
                                    <div className="anime-profile-info-row">
                                        <span className="anime-profile-info-key">Géneros:</span>
                                        <span className="anime-profile-info-val d-inline-flex flex-wrap gap-1">
                                            {anime.genres.map((g, i) => (
                                                <React.Fragment key={g}>
                                                    <a
                                                        href={`/catalogo/1?tags=${encodeURIComponent(g)}`}
                                                        className="anime-profile-inline-link text-decoration-none"
                                                        onClick={(e) => handleSpaLinkClick(e, () => onFilterByGenreOrTag?.(g, false))}
                                                    >
                                                        {g}
                                                    </a>
                                                    {i < anime.genres.length - 1 && (
                                                        <span className="text-secondary">,</span>
                                                    )}
                                                </React.Fragment>
                                            ))}
                                        </span>
                                    </div>
                                )}
                            </div>
                        </div>

                        {/* 5. Estadísticas Oficiales (Statistics) */}
                        <div className="anime-profile-panel">
                            <div className="anime-profile-panel-title">Estadísticas</div>
                            <div className="anime-profile-info-list">
                                <div className="anime-profile-info-row">
                                    <span className="anime-profile-info-key">Puntuación:</span>
                                    <span className="anime-profile-info-val">
                                        <strong className="text-warning">
                                            ★ {scoreNum ? scoreNum.toFixed(2) : 'N/A'}
                                        </strong>{' '}
                                        <span className="text-secondary" style={{ fontSize: '0.72rem' }}>
                                            ({(anime.scored_by || 0).toLocaleString()} votos)
                                        </span>
                                    </span>
                                </div>
                                <div className="anime-profile-info-row">
                                    <span className="anime-profile-info-key">Ranking:</span>
                                    <span className="anime-profile-info-val">
                                        {anime.rank ? `#${anime.rank}` : 'N/A'}
                                    </span>
                                </div>
                                <div className="anime-profile-info-row">
                                    <span className="anime-profile-info-key">Popularidad:</span>
                                    <span className="anime-profile-info-val">
                                        {anime.popularity ? `#${anime.popularity}` : 'N/A'}
                                    </span>
                                </div>
                            </div>
                        </div>
                    </aside>

                    {/* ================= COLUMNA DERECHA (MAIN CONTENT) ================= */}
                    <div className="anime-profile-main">
                        {/* Barra de Métricas Destacadas estilo MyAnimeList */}
                        <div className="anime-profile-score-banner mb-3">
                            <div className="anime-profile-score-box">
                                <span className="anime-profile-score-label">SCORE</span>
                                <span className="anime-profile-score-number">
                                    {scoreNum ? scoreNum.toFixed(2) : 'N/A'}
                                </span>
                                <span className="anime-profile-score-users">
                                    {(anime.scored_by || 0).toLocaleString()} usuarios
                                </span>
                            </div>

                            <div className="anime-profile-score-divider" />

                            <div className="anime-profile-metrics-strip">
                                <div className="d-flex flex-wrap align-items-center gap-4">
                                    <div className="anime-profile-metric-item">
                                        <span className="text-secondary">Ranked</span>{' '}
                                        <strong className="text-white">
                                            #{anime.rank || '—'}
                                        </strong>
                                    </div>
                                    <div className="anime-profile-metric-item">
                                        <span className="text-secondary">Popularity</span>{' '}
                                        <strong className="text-white">
                                            #{anime.popularity || '—'}
                                        </strong>
                                    </div>
                                    <div className="anime-profile-metric-item">
                                        <span className="text-secondary">Members</span>{' '}
                                        <strong className="text-white">
                                            {(anime.scored_by || 0).toLocaleString()}
                                        </strong>
                                    </div>
                                </div>

                                <div className="anime-profile-submeta-links">
                                    {anime.season_display && <span>{anime.season_display}</span>}
                                    <span>{anime.type || 'TV'}</span>
                                    {episodesShortLabel && <span>{episodesShortLabel}</span>}
                                    {anime.studio && (
                                        <a
                                            href={`/catalogo/1?studio=${encodeURIComponent(anime.studio)}`}
                                            className="anime-profile-inline-link text-decoration-none"
                                            onClick={(e) => handleSpaLinkClick(e, () => onFilterByStudio?.(anime.studio!))}
                                        >
                                            {anime.studio}
                                        </a>
                                    )}
                                    {anime.episodes && <span>{anime.episodes} episodios</span>}
                                </div>
                            </div>
                        </div>

                        {/* Pestañas de navegación del perfil del anime */}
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
                                <Briefcase size={14} /> Staff ({staffMembers.length})
                            </button>
                            <button
                                type="button"
                                className={`anime-profile-tab ${activeTab === 'stats' ? 'active' : ''}`}
                                onClick={() => setActiveTab('stats')}
                            >
                                <TrendingUp size={14} /> Evolución Histórica
                            </button>
                            <button
                                type="button"
                                className={`anime-profile-tab ${activeTab === 'recommendations' ? 'active' : ''}`}
                                onClick={() => setActiveTab('recommendations')}
                            >
                                <Sparkles size={14} /> Recomendaciones ({recommendations.length})
                            </button>
                        </div>

                        {activeTab === 'details' && (
                            <div className="d-flex flex-column gap-3">
                                {/* Sinopsis completa */}
                                <div className="anime-profile-section-card">
                                    <h3 className="anime-profile-section-heading">Sinopsis</h3>
                                    <p className="anime-profile-synopsis">
                                        {anime.synopsis || 'Sin sinopsis disponible para este título.'}
                                    </p>
                                </div>

                                {/* Géneros y Taxonomía de Media Tags de AniList (Main Tags & Secondary Tags) */}
                                <div className="anime-profile-section-card">
                                    <div className="d-flex align-items-center justify-content-between flex-wrap gap-2 mb-3">
                                        <div>
                                            <h3 className="anime-profile-section-heading mb-0 border-0 pb-0">
                                                Taxonomía de AniList & Géneros
                                            </h3>
                                            <p className="small text-secondary mb-0" style={{ fontSize: '0.76rem' }}>
                                                Haz clic en cualquier etiqueta para buscar animes con esa categoría en el catálogo, o pasa el cursor sobre <strong>i</strong> para ver su definición.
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

                                    {/* Géneros Clásicos */}
                                    {anime.genres && anime.genres.length > 0 && (
                                        <div className="mb-3">
                                            <div className="anime-profile-tag-group-title">Géneros:</div>
                                            <div className="d-flex flex-wrap gap-2">
                                                {anime.genres.map((g) => (
                                                    <div key={g} className="position-relative d-inline-flex">
                                                        <a
                                                            href={`/catalogo/1?tags=${encodeURIComponent(g)}`}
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

                                    {/* Main Tags (Relevancia >= 72%) */}
                                    {mainTags.length > 0 && (
                                        <div className="mb-3">
                                            <div className="anime-profile-tag-group-title">
                                                Main Tags (Relevancia &ge; 72%):
                                            </div>
                                            <div className="d-flex flex-wrap gap-2">
                                                {mainTags.map((t) => (
                                                    <div key={t.name} className="position-relative d-inline-flex">
                                                        <a
                                                            href={`/catalogo/1?tags=${encodeURIComponent(t.name)}`}
                                                            className="anime-profile-tag-chip main text-decoration-none"
                                                            onClick={(e) => handleSpaLinkClick(e, () => onFilterByGenreOrTag?.(t.name, true))}
                                                        >
                                                            <Tag size={11} className="opacity-75" />
                                                            <span>{t.name}</span>
                                                            {t.rank && (
                                                                <span className="anime-profile-tag-rank">
                                                                    {t.rank}%
                                                                </span>
                                                            )}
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

                                    {/* Secondary Tags (Relevancia < 72%) */}
                                    {secondaryTags.length > 0 && (
                                        <div>
                                            <div className="anime-profile-tag-group-title">
                                                Secondary Tags:
                                            </div>
                                            <div className="d-flex flex-wrap gap-2">
                                                {secondaryTags.map((t) => (
                                                    <div key={t.name} className="position-relative d-inline-flex">
                                                        <a
                                                            href={`/catalogo/1?tags=${encodeURIComponent(t.name)}`}
                                                            className="anime-profile-tag-chip secondary text-decoration-none"
                                                            onClick={(e) => handleSpaLinkClick(e, () => onFilterByGenreOrTag?.(t.name, true))}
                                                        >
                                                            <span>{t.name}</span>
                                                            {t.rank && (
                                                                <span className="anime-profile-tag-rank">
                                                                    {t.rank}%
                                                                </span>
                                                            )}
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

                                {/* Cronología y Obras Relacionadas (Precuelas, Secuelas, Spin-offs) */}
                                {(relations.length > 0 || loadingRelations) && (
                                    <div className="anime-profile-section-card">
                                        <div className="d-flex align-items-center justify-content-between mb-2">
                                            <h3 className="anime-profile-section-heading mb-0 d-flex align-items-center gap-2">
                                                <GitFork size={15} style={{ color: 'var(--cat-acento, #a855f7)' }} />
                                                <span>Cronología y Obras Relacionadas</span>
                                            </h3>
                                            {relations.length > 0 && (
                                                <span className="small text-secondary font-mono" style={{ fontSize: '0.74rem' }}>
                                                    {relations.length} {relations.length === 1 ? 'obra vinculada' : 'obras vinculadas'}
                                                </span>
                                            )}
                                        </div>
                                        <p className="small text-secondary mb-3" style={{ fontSize: '0.8rem', lineHeight: '1.5' }}>
                                            Sigue la historia en orden: conecta esta temporada con sus precuelas, secuelas directas, historias paralelas y derivados.
                                        </p>

                                        {loadingRelations && relations.length === 0 ? (
                                            <div className="d-flex align-items-center justify-content-center py-4 text-secondary gap-2">
                                                <Loader2 size={18} style={{ animation: 'spin 1s linear infinite' }} />
                                                <span className="small">Cargando relaciones de la franquicia...</span>
                                            </div>
                                        ) : (
                                            <div className="anime-profile-relations-grid">
                                                {relations.map((rel, idx) => {
                                                    const typeKey = (rel.relation_type || 'other').toLowerCase()
                                                    const inner = (
                                                        <>
                                                            <div className="anime-relation-poster-wrap">
                                                                <img
                                                                    src={rel.image_url}
                                                                    alt={rel.title}
                                                                    className="anime-relation-poster-img"
                                                                    loading="lazy"
                                                                    onError={(e) => {
                                                                        ; (e.currentTarget as HTMLImageElement).src =
                                                                            'https://via.placeholder.com/60x85/1e1e24/a855f7?text=Anime'
                                                                    }}
                                                                />
                                                            </div>
                                                            <div className="anime-relation-info">
                                                                <div className="anime-relation-badge-row">
                                                                    <span className={`anime-relation-badge relation-${typeKey}`}>
                                                                        {rel.relation_type_display || rel.relation_type} ({rel.format_display || rel.format || 'Anime'})
                                                                    </span>
                                                                </div>
                                                                <div className="anime-relation-title">
                                                                    {rel.title}
                                                                </div>
                                                                <div className="anime-relation-meta">
                                                                    {rel.season_year && <span>{rel.season_year}</span>}
                                                                    {rel.status && <span>· {rel.status}</span>}
                                                                </div>
                                                            </div>
                                                        </>
                                                    )
                                                    return rel.mal_id ? (
                                                        <a
                                                            key={`${rel.mal_id || rel.anilist_id || idx}-${rel.relation_type}`}
                                                            href={`/anime/${rel.mal_id}`}
                                                            className="anime-relation-card text-decoration-none"
                                                            onClick={(e) =>
                                                                handleSpaLinkClick(e, () => {
                                                                    if (onSelectAnime) {
                                                                        onSelectAnime(rel.mal_id!)
                                                                    } else {
                                                                        navigate(`/anime/${rel.mal_id}`)
                                                                    }
                                                                    window.scrollTo({ top: 0, behavior: 'smooth' })
                                                                })
                                                            }
                                                            title={`Ir a la ficha de ${rel.title}`}
                                                        >
                                                            {inner}
                                                        </a>
                                                    ) : (
                                                        <div
                                                            key={`${rel.anilist_id || idx}-${rel.relation_type}`}
                                                            className="anime-relation-card"
                                                            title={rel.title}
                                                        >
                                                            {inner}
                                                        </div>
                                                    )
                                                })}
                                            </div>
                                        )}
                                    </div>
                                )}
                            </div>
                        )}

                        {activeTab === 'characters' && (
                            <div className="anime-profile-section-card">
                                <div className="mb-3">
                                    <h3 className="anime-profile-section-heading mb-1 d-flex align-items-center gap-2">
                                        <Users size={15} style={{ color: 'var(--cat-acento, #a855f7)' }} />
                                        <span>Personajes y Actores de Voz (Seiyuu)</span>
                                    </h3>
                                    <p className="small text-secondary mb-0" style={{ fontSize: '0.78rem' }}>
                                        Haz clic en un personaje o en su actor de voz para abrir su ficha dedicada.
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
                                                placeholder="Buscar personaje o seiyuu..."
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

                                {loadingCharsStreaming && characters.length === 0 ? (
                                    <div className="text-center py-4">
                                        <Loader2
                                            size={24}
                                            className="text-secondary"
                                            style={{ animation: 'spin 1s linear infinite' }}
                                        />
                                    </div>
                                ) : characters.length === 0 ? (
                                    <div className="small text-secondary py-3">
                                        No se encontraron personajes registrados para este anime.
                                    </div>
                                ) : filteredCharacters.length === 0 ? (
                                    <div className="small text-secondary py-4 text-center">
                                        No hay personajes que coincidan con "{charSearch}".
                                    </div>
                                ) : (
                                    <div className="anime-char-grid">
                                        {filteredCharacters.map((ch) => {
                                            const mainVa = ch.voice_actors?.[0]
                                            const isMainRole = (ch.role || ch.role_display || '')
                                                .toLowerCase()
                                                .includes('main') ||
                                                (ch.role_display || '').toLowerCase().includes('principal')

                                            return (
                                                <div key={ch.id} className="anime-char-card is-split">
                                                    <a
                                                        href={`/personaje/${ch.id}`}
                                                        className="anime-char-half is-char text-decoration-none"
                                                        title={`Ver ficha de ${ch.name}`}
                                                        onClick={(e) =>
                                                            handleSpaLinkClick(e, () => {
                                                                setSelectedCharacter(ch)
                                                                window.scrollTo({ top: 0, behavior: 'smooth' })
                                                            })
                                                        }
                                                    >
                                                        <img
                                                            src={ch.image_url}
                                                            alt={ch.name}
                                                            loading="lazy"
                                                            className="anime-char-avatar"
                                                        />
                                                        <div className="overflow-hidden flex-grow-1">
                                                            <div className="anime-cast-name">{ch.name}</div>
                                                            {ch.native_name && (
                                                                <div className="anime-cast-native">{ch.native_name}</div>
                                                            )}
                                                            <div>
                                                                <span className={`anime-char-role-pill ${isMainRole ? 'is-main' : ''}`}>
                                                                    {ch.role_display}
                                                                </span>
                                                            </div>
                                                        </div>
                                                    </a>

                                                    {mainVa && (
                                                        <a
                                                            href={mainVa.id ? `/staff/${mainVa.id}` : undefined}
                                                            className="anime-char-half is-va text-decoration-none"
                                                            title={`Ver ficha de ${mainVa.name}`}
                                                            onClick={(e) => {
                                                                if (!mainVa.id) {
                                                                    e.preventDefault()
                                                                    return
                                                                }
                                                                handleSpaLinkClick(e, () => {
                                                                    setSelectedStaff({
                                                                        id: mainVa.id!,
                                                                        name: mainVa.name,
                                                                        native_name: mainVa.native_name,
                                                                        image_url: mainVa.image_url,
                                                                        language_display: mainVa.language_display || mainVa.language,
                                                                        role_display: 'Actor / Actriz de Voz (Seiyuu)',
                                                                    })
                                                                    window.scrollTo({ top: 0, behavior: 'smooth' })
                                                                })
                                                            }}
                                                        >
                                                            <div className="overflow-hidden flex-grow-1">
                                                                <div className="anime-cast-name">{mainVa.name}</div>
                                                                <div className="anime-cast-submeta">
                                                                    {mainVa.language_display || mainVa.language}
                                                                </div>
                                                            </div>
                                                            <img
                                                                src={mainVa.image_url}
                                                                alt={mainVa.name}
                                                                loading="lazy"
                                                                className="anime-char-avatar"
                                                            />
                                                        </a>
                                                    )}
                                                </div>
                                            )
                                        })}
                                    </div>
                                )}
                            </div>
                        )}

                        {activeTab === 'staff' && (
                            <div className="anime-profile-section-card">
                                <div className="mb-3">
                                    <h3 className="anime-profile-section-heading mb-1 d-flex align-items-center gap-2">
                                        <Briefcase size={15} style={{ color: 'var(--cat-acento, #a855f7)' }} />
                                        <span>Autores Originales, Dirección y Staff</span>
                                    </h3>
                                    <p className="small text-secondary mb-0" style={{ fontSize: '0.78rem' }}>
                                        Selecciona cualquier autor, director o miembro del equipo para ver su ficha y filmografía completa.
                                    </p>
                                </div>

                                {staffMembers.length > 0 && (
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
                                            {staffCounts.author > 0 && (
                                                <button
                                                    type="button"
                                                    className={`anime-cast-filter-pill ${staffCategoryFilter === 'author' ? 'active' : ''}`}
                                                    onClick={() => setStaffCategoryFilter('author')}
                                                >
                                                    <span>Autores</span>
                                                    <span className="anime-cast-filter-count">{staffCounts.author}</span>
                                                </button>
                                            )}
                                            {staffCounts.production > 0 && (
                                                <button
                                                    type="button"
                                                    className={`anime-cast-filter-pill ${staffCategoryFilter === 'production' ? 'active' : ''}`}
                                                    onClick={() => setStaffCategoryFilter('production')}
                                                >
                                                    <span>Dirección y Producción</span>
                                                    <span className="anime-cast-filter-count">{staffCounts.production}</span>
                                                </button>
                                            )}
                                        </div>

                                        <div className="anime-cast-search-wrap">
                                            <Search size={13} className="anime-cast-search-icon" />
                                            <input
                                                type="text"
                                                className="anime-cast-search-input"
                                                placeholder="Buscar miembro o rol..."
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

                                {loadingCharsStreaming && staffMembers.length === 0 ? (
                                    <div className="text-center py-4">
                                        <Loader2
                                            size={24}
                                            className="text-secondary"
                                            style={{ animation: 'spin 1s linear infinite' }}
                                        />
                                    </div>
                                ) : staffMembers.length === 0 ? (
                                    <div className="text-center py-4 text-secondary small">
                                        No hay información de staff registrada para este anime.
                                    </div>
                                ) : filteredStaff.length === 0 ? (
                                    <div className="text-center py-4 text-secondary small">
                                        No hay miembros del staff que coincidan con "{staffSearch}".
                                    </div>
                                ) : (
                                    <div className="anime-staff-grid">
                                        {filteredStaff.map((st) => (
                                            <a
                                                key={st.id}
                                                href={`/staff/${st.id}`}
                                                onClick={(e) =>
                                                    handleSpaLinkClick(e, () => {
                                                        setSelectedStaff(st)
                                                        window.scrollTo({ top: 0, behavior: 'smooth' })
                                                    })
                                                }
                                                className="anime-staff-card text-decoration-none"
                                                title={`Ver ficha de ${st.name}`}
                                            >
                                                <img
                                                    src={st.image_url}
                                                    alt={st.name}
                                                    loading="lazy"
                                                    className="anime-char-avatar"
                                                />
                                                <div className="overflow-hidden flex-grow-1">
                                                    <div className="anime-cast-name">{st.name}</div>
                                                    {st.native_name && (
                                                        <div className="anime-cast-native">{st.native_name}</div>
                                                    )}
                                                    <div className="mt-1">
                                                        <span
                                                            className={`anime-staff-role-pill ${st.category === 'author' ? 'is-author' : ''}`}
                                                        >
                                                            {st.role_display}
                                                        </span>
                                                    </div>
                                                </div>
                                            </a>
                                        ))}
                                    </div>
                                )}
                            </div>
                        )}

                        {activeTab === 'stats' && (
                            <div className="anime-profile-section-card">
                                <AnimeScoreHistoryChart
                                    malId={anime.mal_id}
                                    title={anime.title}
                                    relations={relations}
                                    onSelectAnime={onSelectAnime}
                                />
                            </div>
                        )}

                        {activeTab === 'recommendations' && (
                            <div className="anime-profile-section-card">
                                <h3 className="anime-profile-section-heading">
                                    Animes Recomendados si te gustó {anime.title}
                                </h3>
                                {loadingRecs ? (
                                    <div className="text-center py-4">
                                        <Loader2
                                            size={24}
                                            className="text-secondary"
                                            style={{ animation: 'spin 1s linear infinite' }}
                                        />
                                    </div>
                                ) : recommendations.length === 0 ? (
                                    <div className="small text-secondary py-3">
                                        No hay recomendaciones cruzadas registradas para este anime aún.
                                    </div>
                                ) : (
                                    <div className="anime-profile-recs-grid">
                                        {recommendations.map((rec) => {
                                            const tgt = rec.target
                                            if (!tgt) return null
                                            return (
                                                <a
                                                    key={tgt.mal_id}
                                                    href={`/anime/${tgt.mal_id}`}
                                                    className="anime-profile-rec-card text-decoration-none d-block"
                                                    onClick={(e) =>
                                                        handleSpaLinkClick(e, () => {
                                                            if (onSelectAnime) {
                                                                onSelectAnime(tgt.mal_id, tgt)
                                                            } else {
                                                                navigate(`/anime/${tgt.mal_id}`)
                                                            }
                                                        })
                                                    }
                                                >
                                                    <img
                                                        src={tgt.image_url}
                                                        alt={tgt.title}
                                                        className="anime-profile-rec-img"
                                                    />
                                                    <div className="p-2">
                                                        <div className="small fw-bold text-white text-truncate">
                                                            {tgt.title}
                                                        </div>
                                                        <div
                                                            className="small text-secondary d-flex align-items-center justify-content-between mt-1"
                                                            style={{ fontSize: '0.72rem' }}
                                                        >
                                                            <span className="text-warning">
                                                                ★ {tgt.score ? Number(tgt.score).toFixed(2) : 'N/A'}
                                                            </span>
                                                            <span>{rec.strength} votos</span>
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
        </section>
    )
}

