import { useMemo, useState, useEffect, type CSSProperties } from 'react'
import { navigate } from '../../utils/navigation'
import {
    ArrowLeft,
    BookOpen,
    Eye,
    Film,
    Folder,
    Hash,
    Image as ImageIcon,
    LayoutList,
    Loader2,
    Lock,
    Plus,
    Search,
    Send,
    SlidersHorizontal,
    Upload,
    X,
} from 'lucide-react'
import {
    apiEntryToFila,
    apiMangaEntryToFila,
    ESCALA_NOTAS,
    ESTADOS,
    medioDe,
    promedio,
    type Carpeta,
    type EntradaLista,
    type EstadoLista,
    type FilaLista,
} from './mi-lista-data'
import type { ApiAnimeData } from '../../services/userListApi'
import {
    ESTADOS_MANGA,
    type AddMangaPayload,
    type ApiUserMangaEntry,
    type EstadoMangaLista,
} from '../../services/mangaListApi'
import { fetchPublicProfile, type PublicUserProfileData } from '../../services/friendsApi'
import { useAuth } from '../../context/AuthContext'
import { useMyList } from '../../hooks/useMyList'
import { useMyMangaList } from '../../hooks/useMyMangaList'
import { useThemeAccent } from '../../hooks/useThemeAccent'
import { AnimeFila } from './AnimeFila'
import { MangaFila } from './MangaFila'
import { PestanaCarpetas } from './PestanaCarpetas'
import { PestanaTags } from './PestanaTags'
import { AnimeDetalleDialog } from './AnimeDetalleDialog'
import { MangaDetalleDialog } from './MangaDetalleDialog'
import { RecomendarDialog, type Paquete } from './RecomendarDialog'
import { AgregarDialog } from './AgregarDialog'
import { AgregarMangaDialog } from './AgregarMangaDialog'
import { ImportarMalXmlDialog } from './ImportarMalXmlDialog'
import { MangaReaderModal } from '../manga/reader/MangaReaderModal'
import {
    LateralesAnime,
    LateralBannerModal,
    DEFAULT_MILISTA_LATERAL_CONFIG,
    type MiListaLateralConfig,
} from './LateralesAnime'
import { API_BASE_URL } from '../../services/apiConfig'
import { getAuthHeaders } from '../../services/authApi'
import { SelloNota } from './piezas'
import './mi-lista.css'

type ModoMedio = 'anime' | 'manga'
type Pestana = 'obras' | 'carpetas' | 'tags'
type FiltroEstado = 'todos' | EstadoLista | 'favoritos'
type FiltroEstadoManga = 'todos' | EstadoMangaLista | 'favoritos'
type Orden = 'nota-desc' | 'nota-asc' | 'mal' | 'titulo' | 'anio' | 'agregado'

interface Filtros {
    anio: string
    estudio: string
    medio: string
    genero: string
    tag: string
}

const FILTROS_VACIOS: Filtros = { anio: '', estudio: '', medio: '', genero: '', tag: '' }

const ORDENES: { id: Orden; label: string }[] = [
    { id: 'nota-desc', label: 'Tu nota (mayor)' },
    { id: 'nota-asc', label: 'Tu nota (menor)' },
    { id: 'mal', label: 'Nota Global' },
    { id: 'titulo', label: 'Título A–Z' },
    { id: 'anio', label: 'Más recientes' },
    { id: 'agregado', label: 'Agregados últimamente' },
]

const CHIPS_ESTADO: { id: FiltroEstado; label: string }[] = [
    { id: 'todos', label: 'Todos' },
    { id: 'visto', label: 'Vistos' },
    { id: 'viendo', label: 'Viendo' },
    { id: 'pendiente', label: 'Pendientes' },
    { id: 'esperando', label: 'Esperando estreno' },
    { id: 'dropeado', label: 'Dropeados' },
    { id: 'favoritos', label: 'Favoritos' },
]

const CHIPS_ESTADO_MANGA: { id: FiltroEstadoManga; label: string }[] = [
    { id: 'todos', label: 'Todos' },
    { id: 'leyendo', label: 'Leyendo' },
    { id: 'leido', label: 'Leídos' },
    { id: 'pendiente', label: 'Pendientes' },
    { id: 'pausado', label: 'Pausados' },
    { id: 'dropeado', label: 'Dropeados' },
    { id: 'favoritos', label: 'Favoritos' },
]

export function MiLista({
    visitedUsername,
    onOpenAnimeDetail,
}: {
    visitedUsername?: string
    onOpenAnimeDetail?: (malId: number) => void
} = {}) {
    const { user, isAuthenticated } = useAuth()
    const {
        filas: ownFilas,
        carpetas: ownCarpetas,
        tags: ownTags,
        cargando: ownCargando,
        errorCarga: ownErrorCarga,
        actualizar: ownActualizar,
        quitar: ownQuitar,
        agregarAnime,
        crearCarpeta: ownCrearCarpeta,
        renombrarCarpeta: ownRenombrarCarpeta,
        eliminarCarpeta: ownEliminarCarpeta,
        crearTag: ownCrearTag,
        eliminarTag: ownEliminarTag,
        refetch,
    } = useMyList()

    const {
        entries: ownMangaEntries,
        carpetas: ownMangaCarpetas,
        tags: ownMangaTags,
        cargando: ownMangaCargando,
        errorCarga: ownMangaError,
        agregarManga: ownAgregarManga,
        actualizarManga: ownActualizarManga,
        quitarManga: ownQuitarManga,
        crearCarpeta: ownCrearCarpetaManga,
        renombrarCarpeta: ownRenombrarCarpetaManga,
        eliminarCarpeta: ownEliminarCarpetaManga,
        crearTag: ownCrearTagManga,
        eliminarTag: ownEliminarTagManga,
    } = useMyMangaList()

    const isReadOnlyVisit = Boolean(
        visitedUsername &&
            visitedUsername.trim() !== '' &&
            visitedUsername.trim().toLowerCase() !== (user?.username || '').toLowerCase()
    )

    const [visitedProfile, setVisitedProfile] = useState<PublicUserProfileData | null>(null)
    const [visitedLoading, setVisitedLoading] = useState(false)
    const [visitedError, setVisitedError] = useState<string | null>(null)

    useEffect(() => {
        if (!isReadOnlyVisit || !visitedUsername) {
            setVisitedProfile(null)
            setVisitedError(null)
            return
        }
        let cancelled = false
        setVisitedLoading(true)
        setVisitedError(null)
        fetchPublicProfile(visitedUsername)
            .then((res) => {
                if (!cancelled) setVisitedProfile(res)
            })
            .catch((err: unknown) => {
                if (!cancelled) {
                    setVisitedError(
                        err instanceof Error ? err.message : 'No se pudo cargar la lista de este usuario.'
                    )
                }
            })
            .finally(() => {
                if (!cancelled) setVisitedLoading(false)
            })
        return () => {
            cancelled = true
        }
    }, [isReadOnlyVisit, visitedUsername])

    // --- Modo Unificado: Anime | Manga y Novelas ---
    const [modoMedio, setModoMedio] = useState<ModoMedio>('anime')
    const [pestana, setPestana] = useState<Pestana>('obras')
    const [busqueda, setBusqueda] = useState('')
    const [filtroEstado, setFiltroEstado] = useState<FiltroEstado>('todos')
    const [filtroEstadoManga, setFiltroEstadoManga] = useState<FiltroEstadoManga>('todos')
    const [orden, setOrden] = useState<Orden>('nota-desc')
    const [filtros, setFiltros] = useState<Filtros>(FILTROS_VACIOS)
    const [verFiltros, setVerFiltros] = useState(false)
    const { acento, generoDominante } = useThemeAccent()

    // --- Colecciones derivadas Anime ---
    const filas: FilaLista[] = useMemo(() => {
        if (!isReadOnlyVisit) return ownFilas
        if (!visitedProfile || !visitedProfile.privacy?.isListPublic) return []
        return (visitedProfile.entries || []).map(apiEntryToFila)
    }, [isReadOnlyVisit, ownFilas, visitedProfile])

    const carpetasAnime: Carpeta[] = useMemo(() => {
        if (!isReadOnlyVisit) return ownCarpetas
        if (!visitedProfile || !visitedProfile.privacy?.isListPublic) return []
        return (visitedProfile.folders || []).map((f) => ({ id: f.id, nombre: f.name }))
    }, [isReadOnlyVisit, ownCarpetas, visitedProfile])

    const tagsAnime: string[] = useMemo(() => {
        if (!isReadOnlyVisit) return ownTags
        if (!visitedProfile || !visitedProfile.privacy?.isListPublic) return []
        return (visitedProfile.tags || []).map((t) => t.tag)
    }, [isReadOnlyVisit, ownTags, visitedProfile])

    // --- Colecciones derivadas Manga y Novelas ---
    const mangaEntries: ApiUserMangaEntry[] = useMemo(() => {
        if (!isReadOnlyVisit) return ownMangaEntries
        if (!visitedProfile || !visitedProfile.privacy?.isListPublic) return []
        return visitedProfile.manga_entries || []
    }, [isReadOnlyVisit, ownMangaEntries, visitedProfile])

    const filasMangaAdaptadas: FilaLista[] = useMemo(
        () => mangaEntries.map(apiMangaEntryToFila),
        [mangaEntries]
    )

    const carpetasManga: Carpeta[] = useMemo(() => {
        if (!isReadOnlyVisit) return ownMangaCarpetas
        if (!visitedProfile || !visitedProfile.privacy?.isListPublic) return []
        return (visitedProfile.manga_folders || []).map((f) => ({ id: f.id, nombre: f.name }))
    }, [isReadOnlyVisit, ownMangaCarpetas, visitedProfile])

    const tagsManga: string[] = useMemo(() => {
        if (!isReadOnlyVisit) return ownMangaTags
        if (!visitedProfile || !visitedProfile.privacy?.isListPublic) return []
        return (visitedProfile.manga_tags || []).map((t) => t.tag)
    }, [isReadOnlyVisit, ownMangaTags, visitedProfile])

    const isMangaMode = modoMedio === 'manga'
    const carpetasActivas = isMangaMode ? carpetasManga : carpetasAnime
    const tagsActivos = isMangaMode ? tagsManga : tagsAnime
    const filasBaseActivas = isMangaMode ? filasMangaAdaptadas : filas

    const cargando = isReadOnlyVisit ? visitedLoading : isMangaMode ? ownMangaCargando : ownCargando
    const errorCarga = isReadOnlyVisit ? visitedError : isMangaMode ? ownMangaError : ownErrorCarga
    const actualizar = isReadOnlyVisit ? () => {} : ownActualizar
    const quitar = isReadOnlyVisit ? () => {} : ownQuitar

    // --- Diálogos ---
    const [detalleId, setDetalleId] = useState<number | null>(null)
    const [detalleMangaId, setDetalleMangaId] = useState<number | null>(null)
    const [visorMangaEntry, setVisorMangaEntry] = useState<ApiUserMangaEntry | null>(null)
    const [paquete, setPaquete] = useState<Paquete | null>(null)
    const [agregarAbierto, setAgregarAbierto] = useState(false)
    const [agregarMangaAbierto, setAgregarMangaAbierto] = useState(false)
    const [importarAbierto, setImportarAbierto] = useState(false)
    const [lateralesAbierto, setLateralesAbierto] = useState(false)

    // --- Banners laterales ---
    const [lateralConfig, setLateralConfig] = useState<MiListaLateralConfig>(DEFAULT_MILISTA_LATERAL_CONFIG)

    useEffect(() => {
        if (isReadOnlyVisit) {
            setLateralConfig(DEFAULT_MILISTA_LATERAL_CONFIG)
            return
        }
        const uid = user?.id ?? 'guest'
        const storageKey = `animigos_milista_laterales_${uid}`
        const ps = (user?.preferences?.privacy_settings || {}) as Record<string, unknown>
        const backendCfg = ps.mi_lista_laterales as Partial<MiListaLateralConfig> | undefined

        try {
            const raw = localStorage.getItem(storageKey)
            const localCfg = raw ? (JSON.parse(raw) as Partial<MiListaLateralConfig>) : null
            setLateralConfig({
                ...DEFAULT_MILISTA_LATERAL_CONFIG,
                ...(backendCfg && typeof backendCfg === 'object' ? backendCfg : {}),
                ...(localCfg && typeof localCfg === 'object' ? localCfg : {}),
            })
        } catch {
            if (backendCfg && typeof backendCfg === 'object') {
                setLateralConfig({ ...DEFAULT_MILISTA_LATERAL_CONFIG, ...backendCfg })
            }
        }
    }, [user?.id, user?.preferences?.privacy_settings, isReadOnlyVisit])

    const handleGuardarLaterales = async (nextConfig: MiListaLateralConfig) => {
        setLateralConfig(nextConfig)
        const uid = user?.id ?? 'guest'
        try {
            localStorage.setItem(`animigos_milista_laterales_${uid}`, JSON.stringify(nextConfig))
        } catch {
            // ignore quota
        }

        const serializedLen = (nextConfig.leftUrl?.length || 0) + (nextConfig.rightUrl?.length || 0)
        if (isAuthenticated && user && serializedLen < 1_500_000) {
            try {
                const existingPs = (user.preferences?.privacy_settings || {}) as Record<string, unknown>
                await fetch(`${API_BASE_URL}/users/me/preferences/`, {
                    method: 'PATCH',
                    headers: getAuthHeaders(),
                    credentials: 'include',
                    body: JSON.stringify({
                        privacy_settings: {
                            ...existingPs,
                            mi_lista_laterales: nextConfig,
                        },
                    }),
                })
            } catch {
                // ignore
            }
        }
    }

    const [hoveredFila, setHoveredFila] = useState<FilaLista | null>(null)
    const [selectedFilaId, setSelectedFilaId] = useState<number | null>(null)

    const activeFila = useMemo(() => {
        if (hoveredFila) return hoveredFila
        if (selectedFilaId) {
            return filasBaseActivas.find((f) => f.malId === selectedFilaId) ?? null
        }
        return null
    }, [hoveredFila, selectedFilaId, filasBaseActivas])

    const handleAgregarAnime = async (nuevaEntrada: EntradaLista, animeData?: ApiAnimeData) => {
        if (isReadOnlyVisit) return
        if (!isAuthenticated) {
            const dialog = document.getElementById('loginDialog') as HTMLDialogElement | null
            dialog?.showModal()
            return
        }
        try {
            await agregarAnime(nuevaEntrada, animeData)
        } finally {
            setAgregarAbierto(false)
            setPestana('obras')
        }
    }

    const handleAgregarManga = async (payload: AddMangaPayload) => {
        if (isReadOnlyVisit) return
        try {
            await ownAgregarManga(payload)
        } finally {
            setAgregarMangaAbierto(false)
            setPestana('obras')
        }
    }

    // --- Métricas de resumen ---
    const vistos = filas.filter((f) => f.estado === 'visto').length
    const notaMediaAnime = promedio(filas.map((f) => f.nota))
    const horas = Math.round(
        filas.reduce(
            (total, f) => total + f.episodiosVistos * (medioDe(f.anime) === 'Película' ? 110 : 24),
            0
        ) / 60
    )

    const leidosManga = mangaEntries.filter((e) => e.status === 'leido').length
    const notaMediaManga = promedio(mangaEntries.map((e) => e.score))
    const totalCapsLeidos = mangaEntries.reduce(
        (acc, e) => acc + (e.status === 'leido' && e.chapters_read === 0 ? e.manga.chapters || 0 : e.chapters_read || 0),
        0
    )
    const totalTomosLeidos = mangaEntries.reduce(
        (acc, e) => acc + (e.status === 'leido' && e.volumes_read === 0 ? e.manga.volumes || 0 : e.volumes_read || 0),
        0
    )

    const conteoEstado = (id: FiltroEstado) =>
        id === 'todos'
            ? filas.length
            : id === 'favoritos'
              ? filas.filter((f) => f.favorito).length
              : filas.filter((f) => f.estado === id).length

    const conteoEstadoManga = (id: FiltroEstadoManga) =>
        id === 'todos'
            ? mangaEntries.length
            : id === 'favoritos'
              ? mangaEntries.filter((e) => e.is_favorite).length
              : mangaEntries.filter((e) => e.status === id).length

    const opciones = useMemo(() => {
        const unicos = (valores: (string | number | undefined)[]) =>
            [...new Set(valores.filter((v) => v !== undefined && v !== '').map(String))]
        return {
            anios: unicos(filasBaseActivas.map((f) => f.anime.year)).sort((a, b) => Number(b) - Number(a)),
            estudios: unicos(filasBaseActivas.map((f) => f.anime.studio)).sort(),
            medios: unicos(
                filasBaseActivas.map((f) => (isMangaMode ? f.anime.type || 'Manga' : medioDe(f.anime)))
            ).sort(),
            generos: unicos(filasBaseActivas.flatMap((f) => f.anime.genres)).sort(),
        }
    }, [filasBaseActivas, isMangaMode])

    // --- Filtrado Anime ---
    const visiblesAnime = useMemo(() => {
        const q = busqueda.trim().toLowerCase()
        const resultado = filas.filter((f) => {
            if (filtroEstado === 'favoritos' && !f.favorito) return false
            if (filtroEstado !== 'todos' && filtroEstado !== 'favoritos' && f.estado !== filtroEstado) return false
            if (filtros.anio && String(f.anime.year) !== filtros.anio) return false
            if (filtros.estudio && f.anime.studio !== filtros.estudio) return false
            if (filtros.medio && medioDe(f.anime) !== filtros.medio) return false
            if (filtros.genero && !f.anime.genres.includes(filtros.genero)) return false
            if (filtros.tag && !f.tags.includes(filtros.tag)) return false
            if (q) {
                const carpeta = carpetasAnime.find((c) => c.id === f.carpetaId)?.nombre ?? ''
                const texto = [f.anime.title, f.anime.titleJapanese, f.anime.studio, carpeta, ...f.tags]
                    .join(' ')
                    .toLowerCase()
                if (!texto.includes(q)) return false
            }
            return true
        })

        const posicion = new Map(filas.map((e, i) => [e.malId, i]))
        const nota = (f: FilaLista) => f.nota ?? -1
        const comparar: Record<Orden, (a: FilaLista, b: FilaLista) => number> = {
            'nota-desc': (a, b) => nota(b) - nota(a) || b.anime.score - a.anime.score,
            'nota-asc': (a, b) => nota(a) - nota(b),
            mal: (a, b) => b.anime.score - a.anime.score,
            titulo: (a, b) => a.anime.title.localeCompare(b.anime.title),
            anio: (a, b) => (b.anime.year ?? 0) - (a.anime.year ?? 0),
            agregado: (a, b) => (posicion.get(a.malId) ?? 0) - (posicion.get(b.malId) ?? 0),
        }
        return resultado.sort(comparar[orden])
    }, [filas, carpetasAnime, busqueda, filtroEstado, filtros, orden])

    // --- Filtrado Manga y Novelas ---
    const visiblesManga = useMemo(() => {
        const q = busqueda.trim().toLowerCase()
        const resultado = mangaEntries.filter((e) => {
            const m = e.manga
            const author = m.authors_data?.[0]?.name || m.subtype_display || 'Manga'
            if (filtroEstadoManga === 'favoritos' && !e.is_favorite) return false
            if (
                filtroEstadoManga !== 'todos' &&
                filtroEstadoManga !== 'favoritos' &&
                e.status !== filtroEstadoManga
            )
                return false
            if (filtros.anio && String(m.start_year) !== filtros.anio) return false
            if (filtros.estudio && author !== filtros.estudio) return false
            if (filtros.medio && (m.subtype_display || m.format) !== filtros.medio) return false
            if (filtros.genero && !(m.genres || []).includes(filtros.genero)) return false
            if (filtros.tag && !(e.tags || []).includes(filtros.tag)) return false
            if (q) {
                const carpeta = carpetasManga.find((c) => c.id === e.folder_id)?.nombre ?? ''
                const texto = [
                    m.title,
                    m.title_english,
                    m.title_native,
                    author,
                    carpeta,
                    ...(e.tags || []),
                ]
                    .join(' ')
                    .toLowerCase()
                if (!texto.includes(q)) return false
            }
            return true
        })

        const posicion = new Map(mangaEntries.map((e, i) => [e.anilist_id, i]))
        const nota = (e: ApiUserMangaEntry) => e.score ?? -1
        const gScore = (e: ApiUserMangaEntry) => (e.manga.score ? Number(e.manga.score) : 0)
        const comparar: Record<Orden, (a: ApiUserMangaEntry, b: ApiUserMangaEntry) => number> = {
            'nota-desc': (a, b) => nota(b) - nota(a) || gScore(b) - gScore(a),
            'nota-asc': (a, b) => nota(a) - nota(b),
            mal: (a, b) => gScore(b) - gScore(a),
            titulo: (a, b) => a.manga.title.localeCompare(b.manga.title),
            anio: (a, b) => (b.manga.start_year ?? 0) - (a.manga.start_year ?? 0),
            agregado: (a, b) => (posicion.get(a.anilist_id) ?? 0) - (posicion.get(b.anilist_id) ?? 0),
        }
        return resultado.sort(comparar[orden])
    }, [mangaEntries, carpetasManga, busqueda, filtroEstadoManga, filtros, orden])

    const activos = (
        [
            ['anio', 'Año'],
            ['estudio', isMangaMode ? 'Autor' : 'Estudio'],
            ['medio', 'Formato'],
            ['genero', 'Género'],
            ['tag', 'Tag'],
        ] as [keyof Filtros, string][]
    ).filter(([clave]) => filtros[clave])

    const hayFiltros =
        activos.length > 0 ||
        busqueda.trim() !== '' ||
        (isMangaMode ? filtroEstadoManga !== 'todos' : filtroEstado !== 'todos')

    const limpiarFiltros = () => {
        setFiltros(FILTROS_VACIOS)
        setBusqueda('')
        setFiltroEstado('todos')
        setFiltroEstadoManga('todos')
    }

    const filaDetalle = filas.find((f) => f.malId === detalleId) ?? null
    const entryDetalleManga = mangaEntries.find((e) => e.anilist_id === detalleMangaId) ?? null

    const notaMediaActiva = isMangaMode ? notaMediaManga : notaMediaAnime
    const totalActivas = isMangaMode ? mangaEntries.length : filas.length
    const completadasActivas = isMangaMode ? leidosManga : vistos

    return (
        <section
            className="ml-root ml-seccion-lista flex-grow-1"
            style={{ '--ml-acento': acento } as CSSProperties}
        >
            <LateralesAnime
                filas={filasBaseActivas}
                visibles={isMangaMode ? visiblesManga.map(apiMangaEntryToFila) : visiblesAnime}
                activeFila={activeFila}
                customConfig={lateralConfig}
            />

            <div className="container flex-grow-1 d-flex flex-column">
                {/* ---------- Cabecera Unificada ---------- */}
                <header className="ml-header">
                    <div className="ml-header-info">
                        {/* Selector Principal: Anime | Manga y Novelas */}
                        <div className="ml-media-switcher" role="tablist" aria-label="Tipo de colección">
                            <button
                                type="button"
                                role="tab"
                                aria-selected={!isMangaMode}
                                className="ml-media-switch-btn"
                                onClick={() => {
                                    setModoMedio('anime')
                                    setFiltros(FILTROS_VACIOS)
                                    setBusqueda('')
                                }}
                            >
                                <Film size={14} />
                                <span>Anime ({filas.length})</span>
                            </button>
                            <button
                                type="button"
                                role="tab"
                                aria-selected={isMangaMode}
                                className="ml-media-switch-btn"
                                onClick={() => {
                                    setModoMedio('manga')
                                    setFiltros(FILTROS_VACIOS)
                                    setBusqueda('')
                                }}
                            >
                                <BookOpen size={14} />
                                <span>Manga y Novelas ({mangaEntries.length})</span>
                            </button>
                        </div>

                        <span className="ml-eyebrow d-block">
                            {isReadOnlyVisit
                                ? `COLECCIÓN PÚBLICA DE @${(visitedProfile?.user?.username || visitedUsername || '').toUpperCase()} · SOLO LECTURA`
                                : isMangaMode
                                  ? 'Biblioteca personal de lectura'
                                  : 'Tu colección'}
                        </span>
                        <h1 className="ml-titulo">
                            {isReadOnlyVisit
                                ? `Lista de ${visitedProfile?.user?.display_name || visitedProfile?.user?.username || visitedUsername}`
                                : isMangaMode
                                  ? 'Mi Lista · Manga y Novelas'
                                  : 'Mi Lista'}
                        </h1>
                        <p className="ml-sub">
                            {isMangaMode ? (
                                <>
                                    <strong>{mangaEntries.length}</strong> obras guardadas ·{' '}
                                    <strong>{totalCapsLeidos.toLocaleString()}</strong> capítulos y{' '}
                                    <strong>{totalTomosLeidos.toLocaleString()}</strong> tomos leídos
                                </>
                            ) : (
                                <>
                                    <strong>{filas.length}</strong> animes guardados ·{' '}
                                    <strong>~{horas} horas</strong> frente a la pantalla
                                </>
                            )}
                        </p>

                        <div className="ml-header-acciones">
                            {isReadOnlyVisit ? (
                                <>
                                    <button
                                        type="button"
                                        className="ml-btn ml-btn-acento"
                                        onClick={() => {
                                            navigate(
                                                `/perfil/${encodeURIComponent(
                                                    visitedProfile?.user?.username || visitedUsername || ''
                                                )}`
                                            )
                                        }}
                                    >
                                        <ArrowLeft size={16} /> Volver al perfil de @
                                        {visitedProfile?.user?.username || visitedUsername}
                                    </button>
                                    <span
                                        className="ml-btn"
                                        style={{
                                            background: 'rgba(167, 139, 250, 0.12)',
                                            border: '1px solid rgba(167, 139, 250, 0.35)',
                                            color: '#e9d5ff',
                                            cursor: 'default',
                                        }}
                                    >
                                        <Eye size={15} /> Modo Solo Lectura
                                    </span>
                                </>
                            ) : (
                                <>
                                    <button
                                        type="button"
                                        className="ml-btn ml-btn-acento"
                                        onClick={() => {
                                            if (!isAuthenticated) {
                                                const dialog = document.getElementById('loginDialog') as HTMLDialogElement | null
                                                dialog?.showModal()
                                                return
                                            }
                                            if (isMangaMode) setAgregarMangaAbierto(true)
                                            else setAgregarAbierto(true)
                                        }}
                                    >
                                        <Plus size={16} />{' '}
                                        {isMangaMode ? 'Agregar manga o novela' : 'Agregar anime'}
                                    </button>
                                    {!isMangaMode && (
                                        <button
                                            type="button"
                                            className="ml-btn"
                                            style={{
                                                background: 'var(--cat-surface-2, #18181f)',
                                                border: '1px solid var(--cat-border, rgba(255, 255, 255, 0.1))',
                                                color: '#f4f4f5',
                                            }}
                                            onClick={() => setImportarAbierto(true)}
                                        >
                                            <Upload size={15} /> Importar MyAnimeList (.xml)
                                        </button>
                                    )}
                                    <button
                                        type="button"
                                        className="ml-btn"
                                        style={{
                                            background: 'var(--cat-surface-2, #18181f)',
                                            border: '1px solid var(--cat-border, rgba(255, 255, 255, 0.1))',
                                            color: '#f4f4f5',
                                        }}
                                        onClick={() => setLateralesAbierto(true)}
                                    >
                                        <ImageIcon size={15} /> Personalizar laterales
                                    </button>
                                </>
                            )}
                        </div>
                    </div>

                    {/* Ficha de resumen lateral */}
                    <aside className="ml-ficha-lista" aria-label="Resumen de tu lista">
                        <div className="ml-ficha-lista-cuerpo">
                            <div className="ml-ficha-encabezado">
                                <div>
                                    <div className="mb-1">
                                        Cómo va {isReadOnlyVisit ? 'su lista' : 'tu lista'}
                                    </div>
                                    <div className="ml-ficha-porcentaje">
                                        {totalActivas
                                            ? Math.round((completadasActivas / totalActivas) * 100)
                                            : 0}
                                        <small>%</small>
                                    </div>
                                </div>
                                <span className="text-end">
                                    <strong>{completadasActivas}</strong> de <strong>{totalActivas}</strong>
                                    <br />
                                    {isMangaMode ? 'leídos' : 'terminados'}
                                </span>
                            </div>

                            <div className="ml-barra-estados" aria-hidden="true">
                                {isMangaMode
                                    ? ESTADOS_MANGA.map((st) => (
                                          <span
                                              key={st.id}
                                              style={{
                                                  flexGrow: conteoEstadoManga(st.id),
                                                  background: `var(--ml-${st.id})`,
                                              }}
                                          />
                                      ))
                                    : ESTADOS.map((e) => (
                                          <span
                                              key={e.id}
                                              style={{
                                                  flexGrow: conteoEstado(e.id),
                                                  background: `var(--ml-${e.id})`,
                                              }}
                                          />
                                      ))}
                            </div>

                            <ul className="ml-leyenda">
                                {isMangaMode
                                    ? ESTADOS_MANGA.map((st) => (
                                          <li key={st.id}>
                                              <span className={`ml-punto ml-punto-${st.id}`} />{' '}
                                              <strong>{conteoEstadoManga(st.id)}</strong>{' '}
                                              {st.label.toLowerCase()}
                                          </li>
                                      ))
                                    : ESTADOS.map((e) => (
                                          <li key={e.id}>
                                              <span className={`ml-punto ml-punto-${e.id}`} />{' '}
                                              <strong>{conteoEstado(e.id)}</strong>{' '}
                                              {CHIPS_ESTADO.find((c) => c.id === e.id)!.label.toLowerCase()}
                                          </li>
                                      ))}
                            </ul>

                            <div className="ml-ficha-pie">
                                <SelloNota nota={notaMediaActiva} conEtiqueta={false} />
                                <div>
                                    Nota media
                                    <strong>
                                        {notaMediaActiva !== null
                                            ? `${notaMediaActiva.toFixed(1)} · ${ESCALA_NOTAS[Math.round(notaMediaActiva)]}`
                                            : 'Sin notas aún'}
                                    </strong>
                                </div>
                                {!isMangaMode && generoDominante && (
                                    <>
                                        <span className="ml-ficha-sep" />
                                        <div>
                                            Lo que más ves
                                            <strong>{generoDominante}</strong>
                                        </div>
                                    </>
                                )}
                            </div>
                        </div>
                        <span className="ml-lomo" lang="ja" aria-hidden="true">
                            {isMangaMode ? '読書記録' : 'マイリスト'}
                        </span>
                    </aside>

                    {/* Pestañas internas */}
                    <div className="ml-header-tabs">
                        <div className="ml-tabs" role="tablist" aria-label="Secciones de Mi Lista">
                            {(
                                [
                                    [
                                        'obras',
                                        isMangaMode ? 'Manga y Novelas' : 'Animes',
                                        totalActivas,
                                        <LayoutList key="i" size={16} />,
                                    ],
                                    ['carpetas', 'Carpetas', carpetasActivas.length, <Folder key="i" size={16} />],
                                    ['tags', 'Tags', tagsActivos.length, <Hash key="i" size={16} />],
                                ] as const
                            ).map(([id, label, num, icono]) => (
                                <button
                                    key={id}
                                    type="button"
                                    role="tab"
                                    className="ml-tab"
                                    aria-selected={pestana === id}
                                    onClick={() => setPestana(id)}
                                >
                                    {icono} {label} <span className="ml-tab-num">{num}</span>
                                </button>
                            ))}
                        </div>
                    </div>
                </header>
            </div>

            <div className="container pb-5">
                {pestana === 'obras' && (
                    <div className="ml-panel" role="tabpanel">
                        <div className="ml-toolbar">
                            <div className="ml-buscador">
                                <Search size={16} />
                                <input
                                    className="ml-input"
                                    placeholder={
                                        isMangaMode
                                            ? 'Buscar por título, mangaka, carpeta o #tag…'
                                            : 'Buscar por título, estudio, carpeta o #tag…'
                                    }
                                    value={busqueda}
                                    onChange={(e) => setBusqueda(e.target.value)}
                                    aria-label="Buscar en Mi Lista"
                                />
                            </div>
                            <select
                                className="ml-select"
                                value={orden}
                                onChange={(e) => setOrden(e.target.value as Orden)}
                                aria-label="Ordenar por"
                            >
                                {ORDENES.map((o) => (
                                    <option key={o.id} value={o.id}>
                                        Orden: {o.label}
                                    </option>
                                ))}
                            </select>
                            <button
                                type="button"
                                className="ml-btn"
                                aria-expanded={verFiltros}
                                onClick={() => setVerFiltros(!verFiltros)}
                            >
                                <SlidersHorizontal size={15} /> Filtros
                                {activos.length > 0 && (
                                    <span className="ml-badge-contador">{activos.length}</span>
                                )}
                            </button>
                            <button
                                type="button"
                                className="ml-btn"
                                onClick={() => {
                                    const listaPaquete = isMangaMode
                                        ? visiblesManga.map(apiMangaEntryToFila)
                                        : visiblesAnime
                                    setPaquete({
                                        titulo: isMangaMode ? 'Tu selección de lectura' : 'Tu selección',
                                        criterio: 'Selección actual de Mi Lista',
                                        filas: listaPaquete,
                                    })
                                }}
                                disabled={isMangaMode ? visiblesManga.length === 0 : visiblesAnime.length === 0}
                            >
                                <Send size={15} /> Recomendar selección
                            </button>
                        </div>

                        {verFiltros && (
                            <div className="ml-filtros">
                                <SelectFiltro
                                    label="Año"
                                    valor={filtros.anio}
                                    opciones={opciones.anios}
                                    todos="Todos los años"
                                    onCambiar={(anio) => setFiltros({ ...filtros, anio })}
                                />
                                <SelectFiltro
                                    label={isMangaMode ? 'Autor / Mangaka' : 'Estudio'}
                                    valor={filtros.estudio}
                                    opciones={opciones.estudios}
                                    todos={isMangaMode ? 'Todos los autores' : 'Todos los estudios'}
                                    onCambiar={(estudio) => setFiltros({ ...filtros, estudio })}
                                />
                                <SelectFiltro
                                    label="Formato"
                                    valor={filtros.medio}
                                    opciones={opciones.medios}
                                    todos="Todos los formatos"
                                    onCambiar={(medio) => setFiltros({ ...filtros, medio })}
                                />
                                <SelectFiltro
                                    label="Género"
                                    valor={filtros.genero}
                                    opciones={opciones.generos}
                                    todos="Todos los géneros"
                                    onCambiar={(genero) => setFiltros({ ...filtros, genero })}
                                />
                                <SelectFiltro
                                    label="Tag"
                                    valor={filtros.tag}
                                    opciones={tagsActivos}
                                    todos="Todos los tags"
                                    onCambiar={(tag) => setFiltros({ ...filtros, tag })}
                                />
                            </div>
                        )}

                        <div className="ml-chips-fila">
                            <div className="ml-chips" role="group" aria-label="Filtrar por estado">
                                {isMangaMode
                                    ? CHIPS_ESTADO_MANGA.map((c) => (
                                          <button
                                              key={c.id}
                                              type="button"
                                              className="ml-chip"
                                              aria-pressed={filtroEstadoManga === c.id}
                                              onClick={() => setFiltroEstadoManga(c.id)}
                                          >
                                              {c.id !== 'todos' && c.id !== 'favoritos' && (
                                                  <span className={`ml-punto ml-punto-${c.id}`} />
                                              )}
                                              {c.label}{' '}
                                              <span className="ml-chip-num">{conteoEstadoManga(c.id)}</span>
                                          </button>
                                      ))
                                    : CHIPS_ESTADO.map((c) => (
                                          <button
                                              key={c.id}
                                              type="button"
                                              className="ml-chip"
                                              aria-pressed={filtroEstado === c.id}
                                              onClick={() => setFiltroEstado(c.id)}
                                          >
                                              {c.id !== 'todos' && c.id !== 'favoritos' && (
                                                  <span className={`ml-punto ml-punto-${c.id}`} />
                                              )}
                                              {c.label}{' '}
                                              <span className="ml-chip-num">{conteoEstado(c.id)}</span>
                                          </button>
                                      ))}
                            </div>
                        </div>

                        {activos.length > 0 && (
                            <div className="ml-activos">
                                {activos.map(([clave, nombre]) => (
                                    <button
                                        key={clave}
                                        type="button"
                                        className="ml-pastilla"
                                        onClick={() => setFiltros({ ...filtros, [clave]: '' })}
                                    >
                                        {clave === 'tag' ? `#${filtros.tag}` : `${nombre}: ${filtros[clave]}`}{' '}
                                        <X size={13} />
                                    </button>
                                ))}
                                <button
                                    type="button"
                                    className="ml-link ms-1"
                                    onClick={() => setFiltros(FILTROS_VACIOS)}
                                >
                                    Quitar todos
                                </button>
                            </div>
                        )}

                        {errorCarga && (
                            <div
                                className="alert alert-danger py-2 px-3 mb-3 text-start d-flex align-items-center gap-2"
                                role="alert"
                                style={{
                                    background: 'rgba(239, 68, 68, 0.15)',
                                    borderColor: 'rgba(239, 68, 68, 0.4)',
                                    color: '#fca5a5',
                                }}
                            >
                                <span>⚠️ {errorCarga}</span>
                            </div>
                        )}

                        {isReadOnlyVisit && visitedProfile && !visitedProfile.privacy?.isListPublic ? (
                            <div className="ml-vacio py-5 text-center">
                                <Lock size={32} className="text-secondary mx-auto mb-2" />
                                <p className="mb-3">
                                    La lista de <strong>@{visitedProfile.user.username}</strong> es privada.
                                </p>
                                <button
                                    type="button"
                                    className="ml-btn ml-btn-acento"
                                    onClick={() =>
                                        navigate(`/perfil/${encodeURIComponent(visitedProfile.user.username)}`)
                                    }
                                >
                                    <ArrowLeft size={16} /> Volver al perfil
                                </button>
                            </div>
                        ) : cargando ? (
                            <div className="ml-vacio py-5 text-center">
                                <Loader2
                                    size={32}
                                    className="text-secondary mx-auto mb-3"
                                    style={{ animation: 'spin 1s linear infinite' }}
                                />
                                <p className="text-secondary mb-0">
                                    Cargando tu colección desde la base de datos...
                                </p>
                            </div>
                        ) : isMangaMode ? (
                            visiblesManga.length > 0 ? (
                                <div className="ml-lista">
                                    {visiblesManga.map((entry, i) => (
                                        <MangaFila
                                            key={entry.id || entry.anilist_id}
                                            entry={entry}
                                            posicion={i + 1}
                                            carpetas={carpetasManga}
                                            isSelected={selectedFilaId === entry.anilist_id}
                                            onHover={(hovered) =>
                                                setHoveredFila(hovered ? apiMangaEntryToFila(entry) : null)
                                            }
                                            onSelect={() =>
                                                setSelectedFilaId((prev) =>
                                                    prev === entry.anilist_id ? null : entry.anilist_id
                                                )
                                            }
                                            onActualizar={(cambios) => {
                                                if (isReadOnlyVisit) return
                                                void ownActualizarManga(entry.anilist_id, cambios)
                                            }}
                                            onQuitar={() => {
                                                if (isReadOnlyVisit) return
                                                void ownQuitarManga(entry.anilist_id)
                                            }}
                                            onVerDetalle={() => setDetalleMangaId(entry.anilist_id)}
                                            onAbrirVisor={() => setVisorMangaEntry(entry)}
                                            onRecomendar={() =>
                                                setPaquete({
                                                    titulo: entry.manga.title,
                                                    criterio: 'Una obra de tu lista de Manga y Novelas',
                                                    filas: [apiMangaEntryToFila(entry)],
                                                })
                                            }
                                        />
                                    ))}
                                </div>
                            ) : (
                                <div className="ml-vacio">
                                    <div className="ml-kaomoji">(・・;)ゞ</div>
                                    {mangaEntries.length === 0 ? (
                                        isReadOnlyVisit ? (
                                            <p>Este usuario aún no ha agregado mangas o novelas a su lista.</p>
                                        ) : (
                                            <>
                                                <p>
                                                    Tu lista de Manga y Novelas está vacía. ¡Empieza agregando tu primera lectura!
                                                </p>
                                                <button
                                                    type="button"
                                                    className="ml-btn ml-btn-acento"
                                                    onClick={() => setAgregarMangaAbierto(true)}
                                                >
                                                    <Plus size={16} /> Agregar mi primer manga o novela
                                                </button>
                                            </>
                                        )
                                    ) : (
                                        <>
                                            <p>Ninguna obra coincide con estos filtros.</p>
                                            {hayFiltros && (
                                                <button type="button" className="ml-btn" onClick={limpiarFiltros}>
                                                    Limpiar búsqueda y filtros
                                                </button>
                                            )}
                                        </>
                                    )}
                                </div>
                            )
                        ) : visiblesAnime.length > 0 ? (
                            <div className="ml-lista">
                                {visiblesAnime.map((fila, i) => (
                                    <AnimeFila
                                        key={fila.id || fila.malId}
                                        fila={fila}
                                        posicion={i + 1}
                                        carpetas={carpetasAnime}
                                        isSelected={selectedFilaId === fila.malId}
                                        onHover={(hovered) => setHoveredFila(hovered ? fila : null)}
                                        onSelect={() =>
                                            setSelectedFilaId((prev) => (prev === fila.malId ? null : fila.malId))
                                        }
                                        onActualizar={(cambios) => {
                                            if (isReadOnlyVisit) return
                                            actualizar(fila.malId, cambios)
                                        }}
                                        onQuitar={() => {
                                            if (isReadOnlyVisit) return
                                            quitar(fila.malId)
                                        }}
                                        onVerDetalle={() => setDetalleId(fila.malId)}
                                        onRecomendar={() =>
                                            setPaquete({
                                                titulo: fila.anime.title,
                                                criterio: 'Un anime de tu lista',
                                                filas: [fila],
                                            })
                                        }
                                    />
                                ))}
                            </div>
                        ) : (
                            <div className="ml-vacio">
                                <div className="ml-kaomoji">(・・;)ゞ</div>
                                {filas.length === 0 ? (
                                    isReadOnlyVisit ? (
                                        <p>Este usuario aún no ha agregado animes a su lista.</p>
                                    ) : (
                                        <>
                                            <p>Tu lista está vacía. ¡Hora de empezar una nueva aventura!</p>
                                            <button
                                                type="button"
                                                className="ml-btn ml-btn-acento"
                                                onClick={() => setAgregarAbierto(true)}
                                            >
                                                <Plus size={16} /> Agregar mi primer anime
                                            </button>
                                        </>
                                    )
                                ) : (
                                    <>
                                        <p>Ningún anime coincide con esto.</p>
                                        {hayFiltros && (
                                            <button type="button" className="ml-btn" onClick={limpiarFiltros}>
                                                Limpiar búsqueda y filtros
                                            </button>
                                        )}
                                    </>
                                )}
                            </div>
                        )}

                        <datalist id="ml-tags-existentes">
                            {tagsActivos.map((t) => (
                                <option key={t} value={t} />
                            ))}
                        </datalist>
                    </div>
                )}

                {pestana === 'carpetas' && (
                    <div className="ml-panel" role="tabpanel">
                        <PestanaCarpetas
                            carpetas={carpetasActivas}
                            filas={filasBaseActivas}
                            onCrear={async (nombre) => {
                                if (isReadOnlyVisit) return
                                if (isMangaMode) await ownCrearCarpetaManga(nombre)
                                else await ownCrearCarpeta(nombre)
                            }}
                            onRenombrar={async (id, nombre) => {
                                if (isReadOnlyVisit) return
                                if (isMangaMode) await ownRenombrarCarpetaManga(id, nombre)
                                else await ownRenombrarCarpeta(id, nombre)
                            }}
                            onEliminar={async (id) => {
                                if (isReadOnlyVisit) return
                                if (isMangaMode) await ownEliminarCarpetaManga(id)
                                else await ownEliminarCarpeta(id)
                            }}
                            onMover={(itemId, carpetaId) => {
                                if (isReadOnlyVisit) return
                                if (isMangaMode) {
                                    void ownActualizarManga(itemId, { folder_id: carpetaId || null })
                                } else {
                                    actualizar(itemId, { carpetaId })
                                }
                            }}
                            onRecomendar={(c) =>
                                setPaquete({
                                    titulo: c.nombre,
                                    criterio: 'Carpeta completa',
                                    filas: filasBaseActivas.filter((f) => f.carpetaId === c.id),
                                })
                            }
                            onVerDetalle={(id) => {
                                if (isMangaMode) setDetalleMangaId(id)
                                else setDetalleId(id)
                            }}
                        />
                    </div>
                )}

                {pestana === 'tags' && (
                    <div className="ml-panel" role="tabpanel">
                        <PestanaTags
                            tags={tagsActivos}
                            filas={filasBaseActivas}
                            onCrear={(t) => {
                                if (isReadOnlyVisit) return
                                if (isMangaMode) ownCrearTagManga(t)
                                else ownCrearTag(t)
                            }}
                            onEliminar={(t) => {
                                if (isReadOnlyVisit) return
                                if (isMangaMode) void ownEliminarTagManga(t)
                                else void ownEliminarTag(t)
                            }}
                            onFiltrar={(tag) => {
                                setFiltros({ ...FILTROS_VACIOS, tag })
                                setFiltroEstado('todos')
                                setFiltroEstadoManga('todos')
                                setBusqueda('')
                                setPestana('obras')
                            }}
                        />
                    </div>
                )}
            </div>

            {/* ---------- Diálogos ---------- */}
            <AnimeDetalleDialog
                fila={filaDetalle}
                onCerrar={() => setDetalleId(null)}
                onActualizar={(cambios) => {
                    if (isReadOnlyVisit || detalleId === null) return
                    actualizar(detalleId, cambios)
                }}
                onRecomendar={() => {
                    if (!filaDetalle) return
                    setDetalleId(null)
                    setPaquete({
                        titulo: filaDetalle.anime.title,
                        criterio: 'Un anime de tu lista',
                        filas: [filaDetalle],
                    })
                }}
                onEliminar={() => {
                    if (isReadOnlyVisit || detalleId === null) return
                    ownQuitar(detalleId)
                    setDetalleId(null)
                }}
                onVerFichaCompleta={(malId) => {
                    setDetalleId(null)
                    if (onOpenAnimeDetail) onOpenAnimeDetail(malId)
                    else navigate(`/anime/${malId}`)
                }}
            />

            <MangaDetalleDialog
                entry={entryDetalleManga}
                onCerrar={() => setDetalleMangaId(null)}
                onActualizar={(cambios) => {
                    if (isReadOnlyVisit || detalleMangaId === null) return
                    void ownActualizarManga(detalleMangaId, cambios)
                }}
                onRecomendar={() => {
                    if (!entryDetalleManga) return
                    setDetalleMangaId(null)
                    setPaquete({
                        titulo: entryDetalleManga.manga.title,
                        criterio: 'Una obra de tu lista de Manga y Novelas',
                        filas: [apiMangaEntryToFila(entryDetalleManga)],
                    })
                }}
                onEliminar={
                    isReadOnlyVisit
                        ? undefined
                        : () => {
                              if (detalleMangaId === null) return
                              void ownQuitarManga(detalleMangaId)
                              setDetalleMangaId(null)
                          }
                }
                onAbrirVisor={() => {
                    if (entryDetalleManga) setVisorMangaEntry(entryDetalleManga)
                }}
            />

            <MangaReaderModal
                open={visorMangaEntry !== null}
                onClose={() => setVisorMangaEntry(null)}
                mangaTitle={visorMangaEntry?.manga.title || 'Manga'}
                mangaAltTitle={visorMangaEntry?.manga.title_english}
                isNovel={
                    visorMangaEntry?.manga.subtype === 'NOVEL' ||
                    visorMangaEntry?.manga.format === 'NOVEL'
                }
                currentChapterRead={visorMangaEntry?.chapters_read || 0}
                totalChapters={visorMangaEntry?.manga.chapters}
                accentColor={acento}
                onChapterProgress={
                    !isReadOnlyVisit && visorMangaEntry
                        ? (chNum) => {
                              const done = Boolean(
                                  visorMangaEntry.manga.chapters &&
                                      chNum >= visorMangaEntry.manga.chapters
                              )
                              void ownActualizarManga(visorMangaEntry.anilist_id, {
                                  chapters_read: chNum,
                                  status: done
                                      ? 'leido'
                                      : visorMangaEntry.status === 'pendiente'
                                        ? 'leyendo'
                                        : visorMangaEntry.status,
                              })
                          }
                        : undefined
                }
            />

            <RecomendarDialog paquete={paquete} carpetas={carpetasActivas} onCerrar={() => setPaquete(null)} />

            {!isReadOnlyVisit && (
                <>
                    <AgregarDialog
                        abierto={agregarAbierto}
                        idsEnLista={filas.map((f) => f.malId)}
                        carpetas={carpetasAnime}
                        onCerrar={() => setAgregarAbierto(false)}
                        onAgregar={handleAgregarAnime}
                    />
                    <AgregarMangaDialog
                        abierto={agregarMangaAbierto}
                        idsEnLista={mangaEntries.map((e) => e.anilist_id)}
                        carpetas={carpetasManga}
                        onCerrar={() => setAgregarMangaAbierto(false)}
                        onAgregar={handleAgregarManga}
                    />
                    <ImportarMalXmlDialog
                        abierto={importarAbierto}
                        onCerrar={() => setImportarAbierto(false)}
                        onExito={() => refetch()}
                    />
                    <LateralBannerModal
                        abierto={lateralesAbierto}
                        onCerrar={() => setLateralesAbierto(false)}
                        config={lateralConfig}
                        onGuardar={handleGuardarLaterales}
                    />
                </>
            )}
        </section>
    )
}

function SelectFiltro({
    label,
    valor,
    opciones,
    todos,
    onCambiar,
}: {
    label: string
    valor: string
    opciones: string[]
    todos: string
    onCambiar: (valor: string) => void
}) {
    const id = `ml-filtro-${label.toLowerCase().replace(/\W+/g, '-')}`
    return (
        <div>
            <label className="ml-label" htmlFor={id}>
                {label}
            </label>
            <select
                id={id}
                className="ml-select"
                value={valor}
                onChange={(e) => onCambiar(e.target.value)}
            >
                <option value="">{todos}</option>
                {opciones.map((o) => (
                    <option key={o} value={o}>
                        {o}
                    </option>
                ))}
            </select>
        </div>
    )
}
