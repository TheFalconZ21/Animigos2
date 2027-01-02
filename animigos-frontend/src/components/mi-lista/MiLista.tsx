import { useMemo, useState, useEffect, useRef, type CSSProperties } from 'react'
import { navigate } from '../../utils/navigation'
import { ArrowLeft, ChevronDown, ChevronRight, Ellipsis, Eye, Folder, FolderPlus, Image as ImageIcon, Loader2, Lock, Pencil, Plus, Search, Send, SlidersHorizontal, Trash2, Upload, X } from 'lucide-react'
import {
    alFallarPoster,
    apiEntryToFila,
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
import { fetchPublicProfile, type PublicUserProfileData } from '../../services/friendsApi'
import { useAuth } from '../../context/AuthContext'
import { useMyList } from '../../hooks/useMyList'
import { useThemeAccent } from '../../hooks/useThemeAccent'
import { AnimeFila } from './AnimeFila'
import { RecomendarDialog, type Paquete } from './RecomendarDialog'
import { AgregarDialog } from './AgregarDialog'
import { ImportarMalXmlDialog } from './ImportarMalXmlDialog'
import {
    LateralesAnime,
    LateralBannerModal,
    DEFAULT_MILISTA_LATERAL_CONFIG,
    type MiListaLateralConfig,
} from './LateralesAnime'
import { API_BASE_URL } from '../../services/apiConfig'
import { getAuthHeaders } from '../../services/authApi'
import { Menu, SelloNota } from './piezas'
import './mi-lista.css'

// ============================================================
// MI LISTA — Colección personal reactiva con TanStack Query y DRF
// ============================================================

type FiltroEstado = 'todos' | EstadoLista | 'favoritos'
type Orden = 'nota-desc' | 'nota-asc' | 'mal' | 'titulo' | 'anio' | 'agregado'

interface Filtros {
    anio: string
    estudio: string
    medio: string
    genero: string
}

const FILTROS_VACIOS: Filtros = { anio: '', estudio: '', medio: '', genero: '' }

const ORDENES: { id: Orden; label: string }[] = [
    { id: 'nota-desc', label: 'Tu nota (mayor)' },
    { id: 'nota-asc', label: 'Tu nota (menor)' },
    { id: 'mal', label: 'Nota MAL' },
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

export function MiLista({
    visitedUsername,
    onOpenAnimeDetail,
    columns = 1,
}: {
    visitedUsername?: string
    onOpenAnimeDetail?: (malId: number) => void
    columns?: 1 | 2 | 3
} = {}) {
    const { user, isAuthenticated } = useAuth()
    // --- Capa de Lógica / Hooks Reactivos (Pilar 1.2 y 4.3 de la Directiva de Arquitectura) ---
    const {
        filas: ownFilas,
        carpetas: ownCarpetas,
        cargando: ownCargando,
        errorCarga: ownErrorCarga,
        actualizar: ownActualizar,
        quitar: ownQuitar,
        agregarAnime,
        crearCarpeta: ownCrearCarpeta,
        renombrarCarpeta: ownRenombrarCarpeta,
        eliminarCarpeta: ownEliminarCarpeta,
        refetch,
    } = useMyList()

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
            .catch((err: any) => {
                if (!cancelled) setVisitedError(err?.message || 'No se pudo cargar la lista de este usuario.')
            })
            .finally(() => {
                if (!cancelled) setVisitedLoading(false)
            })
        return () => {
            cancelled = true
        }
    }, [isReadOnlyVisit, visitedUsername])

    const filas: FilaLista[] = useMemo(() => {
        if (!isReadOnlyVisit) return ownFilas
        if (!visitedProfile || !visitedProfile.privacy?.isListPublic) return []
        return (visitedProfile.entries || []).map(apiEntryToFila)
    }, [isReadOnlyVisit, ownFilas, visitedProfile])

    const carpetas: Carpeta[] = useMemo(() => {
        if (!isReadOnlyVisit) return ownCarpetas
        if (!visitedProfile || !visitedProfile.privacy?.isListPublic) return []
        return (visitedProfile.folders || []).map((f) => ({ id: f.id, nombre: f.name }))
    }, [isReadOnlyVisit, ownCarpetas, visitedProfile])

    const cargando = isReadOnlyVisit ? visitedLoading : ownCargando
    const errorCarga = isReadOnlyVisit ? visitedError : ownErrorCarga
    const actualizar = isReadOnlyVisit ? () => {} : ownActualizar
    const quitar = isReadOnlyVisit ? () => {} : ownQuitar
    const crearCarpeta = isReadOnlyVisit ? async () => {} : ownCrearCarpeta
    const renombrarCarpeta = isReadOnlyVisit ? async () => {} : ownRenombrarCarpeta
    const eliminarCarpeta = isReadOnlyVisit ? async () => {} : ownEliminarCarpeta

    // --- Interfaz Local ---
    const [busqueda, setBusqueda] = useState('')
    const [filtroEstado, setFiltroEstado] = useState<FiltroEstado>('todos')
    const [orden, setOrden] = useState<Orden>('nota-desc')
    const [filtros, setFiltros] = useState<Filtros>(FILTROS_VACIOS)
    const [verFiltros, setVerFiltros] = useState(false)
    const [carpetasAbiertas, setCarpetasAbiertas] = useState<Set<string>>(() => new Set())
    const [creandoCarpeta, setCreandoCarpeta] = useState(false)
    const [nombreNuevaCarpeta, setNombreNuevaCarpeta] = useState('')
    const [renombrandoCarpetaId, setRenombrandoCarpetaId] = useState<string | null>(null)
    const [nombreEditCarpeta, setNombreEditCarpeta] = useState('')
    const { acento, generoDominante } = useThemeAccent()

    // --- Diálogos ---
    const [paquete, setPaquete] = useState<Paquete | null>(null)
    const [agregarAbierto, setAgregarAbierto] = useState(false)
    const [importarAbierto, setImportarAbierto] = useState(false)
    const [lateralesAbierto, setLateralesAbierto] = useState(false)

    const abrirFichaAnime = (malId: number) => {
        if (onOpenAnimeDetail) {
            onOpenAnimeDetail(malId)
        } else {
            navigate(`/anime/${malId}`)
        }
        window.scrollTo({ top: 0, behavior: 'smooth' })
    }

    // --- Configuración de banners laterales personalizables (IMG / GIF) ---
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
            const merged: MiListaLateralConfig = {
                ...DEFAULT_MILISTA_LATERAL_CONFIG,
                ...(backendCfg && typeof backendCfg === 'object' ? backendCfg : {}),
                ...(localCfg && typeof localCfg === 'object' ? localCfg : {}),
            }
            setLateralConfig(merged)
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
            // Si el GIF local supera la cuota de localStorage, se mantiene en memoria para la sesión
        }

        // Sincronizar con backend cuando no supere ~1.5MB (URLs o imágenes ligeras)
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
                // Silencioso; ya persistido en localStorage
            }
        }
    }

    // --- Interacción con afiches laterales ---
    const [hoveredFila, setHoveredFila] = useState<FilaLista | null>(null)
    const [selectedFilaId, setSelectedFilaId] = useState<number | null>(null)

    const activeFila = useMemo(() => {
        if (hoveredFila) return hoveredFila
        if (selectedFilaId) {
            return filas.find((f) => f.malId === selectedFilaId) ?? null
        }
        return null
    }, [hoveredFila, selectedFilaId, filas])

    const handleAgregarAnime = async (nuevaEntrada: EntradaLista, animeData?: ApiAnimeData) => {
        if (isReadOnlyVisit) return
        if (!isAuthenticated) {
            const dialog = document.getElementById('loginDialog') as HTMLDialogElement | null
            dialog?.showModal()
            return
        }
        try {
            await agregarAnime(nuevaEntrada, animeData)
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Error al agregar anime a la lista'
            if (msg.includes('iniciar sesión') || msg.includes('credenciales')) {
                const dialog = document.getElementById('loginDialog') as HTMLDialogElement | null
                dialog?.showModal()
            }
            console.error('Error al agregar anime a la lista:', err)
        } finally {
            setAgregarAbierto(false)
        }
    }

    const handleCrearCarpeta = async (nombre: string) => {
        if (isReadOnlyVisit) return
        try {
            await crearCarpeta(nombre)
        } catch (err) {
            console.error('Error al crear carpeta:', err)
        }
    }

    const handleRenombrarCarpeta = async (id: string, nombre: string) => {
        if (isReadOnlyVisit) return
        try {
            await renombrarCarpeta(id, nombre)
        } catch (err) {
            console.error('Error al renombrar carpeta:', err)
        }
    }

    const handleEliminarCarpeta = async (id: string) => {
        if (isReadOnlyVisit) return
        try {
            await eliminarCarpeta(id)
        } catch (err) {
            console.error('Error al eliminar carpeta:', err)
        }
    }

    const recomendarUno = (fila: FilaLista) =>
        setPaquete({ titulo: fila.anime.title, criterio: 'Un anime de tu lista', filas: [fila] })

    // --- Resúmenes de la cabecera ---
    const vistos = filas.filter((f) => f.estado === 'visto').length
    const notaMedia = promedio(filas.map((f) => f.nota))
    const horas = Math.round(
        filas.reduce((total, f) => total + f.episodiosVistos * (medioDe(f.anime) === 'Película' ? 110 : 24), 0) / 60,
    )

    const conteoEstado = (id: FiltroEstado) =>
        id === 'todos' ? filas.length : id === 'favoritos' ? filas.filter((f) => f.favorito).length : filas.filter((f) => f.estado === id).length

    // Opciones de los filtros, sacadas de la propia lista
    const opciones = useMemo(() => {
        const unicos = (valores: (string | number | undefined)[]) =>
            [...new Set(valores.filter((v) => v !== undefined).map(String))]
        return {
            anios: unicos(filas.map((f) => f.anime.year)).sort((a, b) => Number(b) - Number(a)),
            estudios: unicos(filas.map((f) => f.anime.studio)).sort(),
            medios: unicos(filas.map((f) => medioDe(f.anime))).sort(),
            generos: unicos(filas.flatMap((f) => f.anime.genres)).sort(),
        }
    }, [filas])

    // Congela la nota usada para ordenar cuando el usuario edita la nota de un anime,
    // evitando que la fila salte de posición mientras decide qué nota dejar.
    // Se restablece al cambiar de orden/filtro o al recargar/volver a entrar a Mi Lista.
    const frozenScoresRef = useRef<Map<number, number | null>>(new Map())

    useEffect(() => {
        frozenScoresRef.current.clear()
    }, [orden, filtroEstado, filtros, busqueda, visitedUsername])

    const handleActualizarFila = (fila: FilaLista, cambios: Partial<EntradaLista>) => {
        if (isReadOnlyVisit) return
        if (cambios.nota !== undefined && !frozenScoresRef.current.has(fila.malId)) {
            frozenScoresRef.current.set(fila.malId, fila.nota)
        }
        actualizar(fila.malId, cambios)
    }

    const notaParaOrden = (f: FilaLista): number => {
        const val = frozenScoresRef.current.has(f.malId)
            ? frozenScoresRef.current.get(f.malId)
            : f.nota
        return val ?? -1
    }

    // --- Filtrado y orden ---
    const visibles = useMemo(() => {
        const q = busqueda.trim().toLowerCase()
        const resultado = filas.filter((f) => {
            if (filtroEstado === 'favoritos' && !f.favorito) return false
            if (filtroEstado !== 'todos' && filtroEstado !== 'favoritos' && f.estado !== filtroEstado) return false
            if (filtros.anio && String(f.anime.year) !== filtros.anio) return false
            if (filtros.estudio && f.anime.studio !== filtros.estudio) return false
            if (filtros.medio && medioDe(f.anime) !== filtros.medio) return false
            if (filtros.genero && !f.anime.genres.includes(filtros.genero)) return false
            if (q) {
                const carpeta = carpetas.find((c) => c.id === f.carpetaId)?.nombre ?? ''
                const texto = [f.anime.title, f.anime.titleJapanese, f.anime.studio, carpeta].join(' ').toLowerCase()
                if (!texto.includes(q)) return false
            }
            return true
        })

        const posicion = new Map(filas.map((e, i) => [e.malId, i]))
        const comparar: Record<Orden, (a: FilaLista, b: FilaLista) => number> = {
            'nota-desc': (a, b) => notaParaOrden(b) - notaParaOrden(a) || b.anime.score - a.anime.score,
            'nota-asc': (a, b) => notaParaOrden(a) - notaParaOrden(b),
            mal: (a, b) => b.anime.score - a.anime.score,
            titulo: (a, b) => a.anime.title.localeCompare(b.anime.title),
            anio: (a, b) => (b.anime.year ?? 0) - (a.anime.year ?? 0),
            agregado: (a, b) => posicion.get(b.malId)! - posicion.get(a.malId)!,
        }
        return resultado.sort(comparar[orden])
    }, [filas, carpetas, busqueda, filtroEstado, filtros, orden])

    // Filtros activos como pastillas que se pueden quitar
    const activos = (
        [
            ['anio', 'Año'],
            ['estudio', 'Estudio'],
            ['medio', 'Medio'],
            ['genero', 'Género'],
        ] as [keyof Filtros, string][]
    ).filter(([clave]) => filtros[clave])

    const hayFiltros = activos.length > 0 || busqueda.trim() !== '' || filtroEstado !== 'todos'

    const limpiarFiltros = () => {
        setFiltros(FILTROS_VACIOS)
        setBusqueda('')
        setFiltroEstado('todos')
    }

    const toggleCarpetaAbierta = (id: string) => {
        setCarpetasAbiertas((prev) => {
            const next = new Set(prev)
            if (next.has(id)) next.delete(id)
            else next.add(id)
            return next
        })
    }

    // Elementos unificados de la lista: carpetas de saga inline + animes sin carpeta
    const itemsListaUnificada = useMemo(() => {
        type ItemLista =
            | {
                  tipo: 'carpeta'
                  carpeta: Carpeta
                  filas: FilaLista[]
                  notaMedia: number | null
                  notaMediaOrden: number | null
                  malMedia: number
                  anioMax: number
              }
            | { tipo: 'anime'; fila: FilaLista }

        const porCarpeta = new Map<string, FilaLista[]>()
        const sueltos: FilaLista[] = []

        for (const f of visibles) {
            if (f.carpetaId && carpetas.some((c) => c.id === f.carpetaId)) {
                const arr = porCarpeta.get(f.carpetaId) || []
                arr.push(f)
                porCarpeta.set(f.carpetaId, arr)
            } else {
                sueltos.push(f)
            }
        }

        const items: ItemLista[] = []
        for (const c of carpetas) {
            const groupFilas = porCarpeta.get(c.id) || []
            // Mostrar la carpeta si tiene animes coincidentes, o si está vacía y no hay filtros activos
            if (groupFilas.length > 0 || !hayFiltros) {
                const notas = groupFilas.map((x) => x.nota)
                const notasOrden = groupFilas.map((x) =>
                    frozenScoresRef.current.has(x.malId) ? (frozenScoresRef.current.get(x.malId) ?? null) : x.nota
                )
                const malAvg =
                    groupFilas.length > 0
                        ? groupFilas.reduce((acc, x) => acc + (x.anime.score || 0), 0) / groupFilas.length
                        : 0
                const anioMax = groupFilas.reduce((acc, x) => Math.max(acc, x.anime.year || 0), 0)
                items.push({
                    tipo: 'carpeta',
                    carpeta: c,
                    filas: groupFilas,
                    notaMedia: promedio(notas),
                    notaMediaOrden: promedio(notasOrden),
                    malMedia: malAvg,
                    anioMax,
                })
            }
        }

        for (const f of sueltos) {
            items.push({ tipo: 'anime', fila: f })
        }

        const getNota = (it: ItemLista) =>
            it.tipo === 'carpeta' ? (it.notaMediaOrden ?? -1) : notaParaOrden(it.fila)
        const getMal = (it: ItemLista) =>
            it.tipo === 'carpeta' ? it.malMedia : (it.fila.anime.score || 0)
        const getTitulo = (it: ItemLista) =>
            it.tipo === 'carpeta' ? it.carpeta.nombre : it.fila.anime.title
        const getAnio = (it: ItemLista) =>
            it.tipo === 'carpeta' ? it.anioMax : (it.fila.anime.year ?? 0)

        items.sort((a, b) => {
            if (orden === 'nota-desc') return getNota(b) - getNota(a) || getMal(b) - getMal(a)
            if (orden === 'nota-asc') return getNota(a) - getNota(b)
            if (orden === 'mal') return getMal(b) - getMal(a)
            if (orden === 'titulo') return getTitulo(a).localeCompare(getTitulo(b))
            if (orden === 'anio') return getAnio(b) - getAnio(a)
            return 0
        })

        return items
    }, [visibles, carpetas, hayFiltros, orden])

    const recomendarSeleccion = () => {
        const partes = [
            filtroEstado !== 'todos' && CHIPS_ESTADO.find((c) => c.id === filtroEstado)?.label,
            ...activos.map(([clave]) => filtros[clave]),
            busqueda.trim() && `“${busqueda.trim()}”`,
        ].filter(Boolean)
        setPaquete({
            titulo: 'Recomendar animes',
            criterio: partes.length
                ? `Desde tu filtro actual (${partes.join(' · ')}) · elige uno, varios o todos`
                : 'Selecciona uno, varios o todos los animes que quieras recomendar',
            filas: visibles,
            seleccionable: true,
        })
    }


    const containerWidth = columns === 3 ? '1340px' : columns === 2 ? '1040px' : '900px'

    return (
        <section
            className={`ml-root ml-seccion-lista flex-grow-1 ${columns > 1 ? `ml-layout-cols-${columns}` : ''}`}
            style={{ '--ml-acento': acento, '--ml-ancho-contenedor': containerWidth } as CSSProperties}
        >
            <LateralesAnime
                filas={filas}
                visibles={visibles}
                activeFila={activeFila}
                customConfig={lateralConfig}
            />

            <div className="container flex-grow-1 d-flex flex-column">
                {/* ---------- Cabecera ---------- */}
                <header className="ml-header">
                    <div className="ml-header-info">
                        <span className="ml-eyebrow">
                            {isReadOnlyVisit
                                ? `COLECCIÓN PÚBLICA DE @${(visitedProfile?.user?.username || visitedUsername || '').toUpperCase()} · SOLO LECTURA`
                                : 'Tu colección'}
                        </span>
                        <h1 className="ml-titulo">
                            {isReadOnlyVisit
                                ? `Lista de ${visitedProfile?.user?.display_name || visitedProfile?.user?.username || visitedUsername}`
                                : 'Mi Lista de Anime'}
                        </h1>
                        <p className="ml-sub">
                            <strong>{filas.length}</strong> animes guardados · <strong>~{horas} horas</strong> frente a la pantalla
                        </p>
                        <div className="ml-header-acciones">
                            {isReadOnlyVisit ? (
                                <>
                                    <button
                                        type="button"
                                        className="ml-btn ml-btn-acento"
                                        onClick={() => {
                                            navigate(`/perfil/${encodeURIComponent(
                                                visitedProfile?.user?.username || visitedUsername || ''
                                            )}`)
                                        }}
                                    >
                                        <ArrowLeft size={16} /> Volver al perfil de @{visitedProfile?.user?.username || visitedUsername}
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
                                        className="ml-btn"
                                        style={{
                                            width: 38,
                                            height: 38,
                                            padding: 0,
                                            justifyContent: 'center',
                                            background: 'var(--cat-surface-2, #18181f)',
                                            border: '1px solid var(--cat-border, rgba(255, 255, 255, 0.1))',
                                            color: '#f4f4f5',
                                        }}
                                        onClick={() => {
                                            if (!isAuthenticated) {
                                                const dialog = document.getElementById('loginDialog') as HTMLDialogElement | null
                                                dialog?.showModal()
                                                return
                                            }
                                            setImportarAbierto(true)
                                        }}
                                        title="Importar lista desde MyAnimeList (.xml)"
                                        aria-label="Importar lista desde MyAnimeList (.xml)"
                                    >
                                        <Upload size={16} />
                                    </button>
                                    <button
                                        type="button"
                                        className="ml-btn"
                                        style={{
                                            width: 38,
                                            height: 38,
                                            padding: 0,
                                            justifyContent: 'center',
                                            background: 'var(--cat-surface-2, #18181f)',
                                            border: '1px solid var(--cat-border, rgba(255, 255, 255, 0.1))',
                                            color: '#f4f4f5',
                                        }}
                                        onClick={() => {
                                            if (!isAuthenticated) {
                                                const dialog = document.getElementById('loginDialog') as HTMLDialogElement | null
                                                dialog?.showModal()
                                                return
                                            }
                                            setCreandoCarpeta((prev) => !prev)
                                        }}
                                        title="Nueva carpeta de saga"
                                        aria-label="Nueva carpeta de saga"
                                    >
                                        <FolderPlus size={16} />
                                    </button>
                                    <button
                                        type="button"
                                        className="ml-btn"
                                        style={{
                                            width: 38,
                                            height: 38,
                                            padding: 0,
                                            justifyContent: 'center',
                                            background: 'var(--cat-surface-2, #18181f)',
                                            border: '1px solid var(--cat-border, rgba(255, 255, 255, 0.1))',
                                            color: '#f4f4f5',
                                        }}
                                        onClick={() => setLateralesAbierto(true)}
                                        title="Personalizar banners laterales"
                                        aria-label="Personalizar banners laterales"
                                    >
                                        <ImageIcon size={16} />
                                    </button>
                                </>
                            )}
                        </div>
                    </div>

                    {/* Ficha de la lista: reparto por estado + nota media */}
                    <aside className="ml-ficha-lista" aria-label="Resumen de tu lista">
                        <div className="ml-ficha-lista-cuerpo">
                            <div className="ml-ficha-encabezado">
                                <div>
                                    <div className="mb-1">Cómo va {isReadOnlyVisit ? 'su lista' : 'tu lista'}</div>
                                    <div className="ml-ficha-porcentaje">
                                        {filas.length ? Math.round((vistos / filas.length) * 100) : 0}<small>%</small>
                                    </div>
                                </div>
                                <span className="text-end"><strong>{vistos}</strong> de <strong>{filas.length}</strong><br />terminados</span>
                            </div>
                            <div className="ml-barra-estados" aria-hidden="true">
                                {ESTADOS.map((e) => (
                                    <span key={e.id} style={{ flexGrow: conteoEstado(e.id), background: `var(--ml-${e.id})` }} />
                                ))}
                            </div>
                            <ul className="ml-leyenda">
                                {ESTADOS.map((e) => (
                                    <li key={e.id}>
                                        <span className={`ml-punto ml-punto-${e.id}`} /> <strong>{conteoEstado(e.id)}</strong> {CHIPS_ESTADO.find((c) => c.id === e.id)!.label.toLowerCase()}
                                    </li>
                                ))}
                            </ul>
                            <div className="ml-ficha-pie">
                                <SelloNota nota={notaMedia} conEtiqueta={false} />
                                <div>
                                    Nota media
                                    <strong>{notaMedia !== null ? `${notaMedia.toFixed(1)} · ${ESCALA_NOTAS[Math.round(notaMedia)]}` : 'Sin notas aún'}</strong>
                                </div>
                                {generoDominante && (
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
                        <span className="ml-lomo" lang="ja" aria-hidden="true">マイリスト</span>
                    </aside>

                    {/* Sin pestañas separadas: carpetas de saga y animes viven en la misma lista */}
                </header>
            </div>

            <div className="container pb-5">
                <div className="ml-panel">
                    {creandoCarpeta && !isReadOnlyVisit && (
                        <form
                            className="ml-nueva-carpeta-bar mb-3"
                            onSubmit={async (e) => {
                                e.preventDefault()
                                const clean = nombreNuevaCarpeta.trim()
                                if (!clean) return
                                await handleCrearCarpeta(clean)
                                setNombreNuevaCarpeta('')
                                setCreandoCarpeta(false)
                            }}
                        >
                            <Folder size={16} style={{ color: 'var(--ml-acento)' }} />
                            <input
                                autoFocus
                                className="ml-input flex-grow-1"
                                placeholder="Nombre de la saga o carpeta (ej: Saga Fate, Monogatari, Naruto...)"
                                value={nombreNuevaCarpeta}
                                onChange={(e) => setNombreNuevaCarpeta(e.target.value)}
                                maxLength={80}
                            />
                            <button type="submit" className="ml-btn ml-btn-acento ml-btn-sm">
                                Crear carpeta
                            </button>
                            <button
                                type="button"
                                className="ml-btn ml-btn-sm"
                                onClick={() => {
                                    setCreandoCarpeta(false)
                                    setNombreNuevaCarpeta('')
                                }}
                            >
                                Cancelar
                            </button>
                        </form>
                    )}

                    <div className="ml-toolbar">
                        <div className="ml-buscador">
                            <Search size={16} />
                            <input
                                className="ml-input"
                                placeholder="Buscar por título, estudio o carpeta de saga…"
                                value={busqueda}
                                onChange={(e) => setBusqueda(e.target.value)}
                                aria-label="Buscar en Mi Lista"
                            />
                        </div>
                        <select className="ml-select" value={orden} onChange={(e) => setOrden(e.target.value as Orden)} aria-label="Ordenar por">
                            {ORDENES.map((o) => <option key={o.id} value={o.id}>Orden: {o.label}</option>)}
                        </select>
                        <button type="button" className="ml-btn" aria-expanded={verFiltros} onClick={() => setVerFiltros(!verFiltros)}>
                            <SlidersHorizontal size={15} /> Filtros
                            {activos.length > 0 && <span className="ml-badge-contador">{activos.length}</span>}
                        </button>
                        <button
                            type="button"
                            className="ml-btn"
                            onClick={recomendarSeleccion}
                            disabled={visibles.length === 0}
                            title="Elige uno o varios animes de tu lista para recomendar"
                        >
                            <Send size={15} /> Recomendar animes
                        </button>
                    </div>

                    {verFiltros && (
                        <div className="ml-filtros">
                            <SelectFiltro label="Año de estreno" valor={filtros.anio} opciones={opciones.anios} todos="Todos los años"
                                onCambiar={(anio) => setFiltros({ ...filtros, anio })} />
                            <SelectFiltro label="Estudio" valor={filtros.estudio} opciones={opciones.estudios} todos="Todos los estudios"
                                onCambiar={(estudio) => setFiltros({ ...filtros, estudio })} />
                            <SelectFiltro label="Medio / Formato" valor={filtros.medio} opciones={opciones.medios} todos="Todos los medios"
                                onCambiar={(medio) => setFiltros({ ...filtros, medio })} />
                            <SelectFiltro label="Género" valor={filtros.genero} opciones={opciones.generos} todos="Todos los géneros"
                                onCambiar={(genero) => setFiltros({ ...filtros, genero })} />
                        </div>
                    )}

                    <div className="ml-chips-fila">
                        <div className="ml-chips" role="group" aria-label="Filtrar por estado">
                            {CHIPS_ESTADO.map((c) => (
                                <button
                                    key={c.id}
                                    type="button"
                                    className="ml-chip"
                                    aria-pressed={filtroEstado === c.id}
                                    onClick={() => setFiltroEstado(c.id)}
                                >
                                    {c.id !== 'todos' && c.id !== 'favoritos' && <span className={`ml-punto ml-punto-${c.id}`} />}
                                    {c.label} <span className="ml-chip-num">{conteoEstado(c.id)}</span>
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
                                    aria-label={`Quitar filtro ${nombre}`}
                                >
                                    {`${nombre}: ${filtros[clave]}`} <X size={13} />
                                </button>
                            ))}
                            <button type="button" className="ml-link ms-1" onClick={() => setFiltros(FILTROS_VACIOS)}>
                                Quitar todos
                            </button>
                        </div>
                    )}

                    {errorCarga && (
                        <div className="alert alert-danger py-2 px-3 mb-3 text-start d-flex align-items-center gap-2" role="alert" style={{ background: 'rgba(239, 68, 68, 0.15)', borderColor: 'rgba(239, 68, 68, 0.4)', color: '#fca5a5' }}>
                            <span>⚠️ {errorCarga}</span>
                        </div>
                    )}

                    {isReadOnlyVisit && visitedProfile && !visitedProfile.privacy?.isListPublic ? (
                        <div className="ml-vacio py-5 text-center">
                            <Lock size={32} className="text-secondary mx-auto mb-2" />
                            <p className="mb-3">
                                La lista de animes de <strong>@{visitedProfile.user.username}</strong> es privada.
                            </p>
                            <button
                                type="button"
                                className="ml-btn ml-btn-acento"
                                onClick={() => {
                                    navigate(`/perfil/${encodeURIComponent(visitedProfile.user.username)}`)
                                }}
                            >
                                <ArrowLeft size={16} /> Volver al perfil
                            </button>
                        </div>
                    ) : cargando ? (
                        <div className="ml-vacio py-5 text-center">
                            <Loader2 size={32} className="text-secondary mx-auto mb-3" style={{ animation: 'spin 1s linear infinite' }} />
                            <p className="text-secondary mb-0">Cargando colección de animes desde la base de datos...</p>
                        </div>
                    ) : itemsListaUnificada.length > 0 ? (
                        <div
                            className={`ml-lista ${columns > 1 ? `ml-cols-${columns}` : ''}`}
                            style={isReadOnlyVisit ? { pointerEvents: 'auto' } : undefined}
                        >
                            {itemsListaUnificada.map((item, idx) => {
                                if (item.tipo === 'anime') {
                                    const fila = item.fila
                                    return (
                                        <AnimeFila
                                            key={fila.id || fila.malId}
                                            fila={fila}
                                            posicion={idx + 1}
                                            carpetas={carpetas}
                                            isSelected={selectedFilaId === fila.malId}
                                            onHover={(hovered) => setHoveredFila(hovered ? fila : null)}
                                            onSelect={() => setSelectedFilaId((prev) => (prev === fila.malId ? null : fila.malId))}
                                            onActualizar={(cambios) => handleActualizarFila(fila, cambios)}
                                            onQuitar={() => {
                                                if (isReadOnlyVisit) return
                                                quitar(fila.malId)
                                            }}
                                            onVerDetalle={() => abrirFichaAnime(fila.malId)}
                                            onRecomendar={() => recomendarUno(fila)}
                                        />
                                    )
                                }

                                const { carpeta, filas: filasCarpeta, notaMedia: notaSaga } = item
                                const abierta = carpetasAbiertas.has(carpeta.id)
                                const vistosSaga = filasCarpeta.filter((f) => f.estado === 'visto').length
                                const portadas = filasCarpeta.slice(0, 3).map((f) => f.anime.imageUrl)

                                return (
                                    <div key={`carpeta-${carpeta.id}`} className={`ml-carpeta-inline ${abierta ? 'is-open' : ''}`}>
                                        <div
                                            className="ml-carpeta-inline-head"
                                            onClick={(e) => {
                                                const target = e.target as HTMLElement
                                                if (target.closest('button, input, .ml-menu, .ml-sello')) return
                                                toggleCarpetaAbierta(carpeta.id)
                                            }}
                                        >
                                            <span className="ml-posicion">{String(idx + 1).padStart(2, '0')}</span>

                                            <button
                                                type="button"
                                                className="ml-carpeta-inline-collage"
                                                onClick={() => toggleCarpetaAbierta(carpeta.id)}
                                                aria-expanded={abierta}
                                                aria-label={`Desplegar saga ${carpeta.nombre}`}
                                            >
                                                {portadas.length > 0 ? (
                                                    portadas.map((url, pIdx) => (
                                                        <img
                                                            key={pIdx}
                                                            src={url}
                                                            alt=""
                                                            loading="lazy"
                                                            onError={alFallarPoster}
                                                            className={`ml-collage-img img-${pIdx}`}
                                                        />
                                                    ))
                                                ) : (
                                                    <div className="ml-collage-empty">
                                                        <Folder size={20} />
                                                    </div>
                                                )}
                                            </button>

                                            <div className="ml-fila-info" style={{ minWidth: 0 }}>
                                                <div className="d-flex align-items-center gap-2 mb-1">
                                                    <span className="ml-tag ml-tag-carpeta">
                                                        <Folder size={11} /> Saga / Carpeta
                                                    </span>
                                                    <span className="small text-secondary">
                                                        {filasCarpeta.length} {filasCarpeta.length === 1 ? 'anime' : 'animes'} · {vistosSaga} {vistosSaga === 1 ? 'visto' : 'vistos'}
                                                    </span>
                                                </div>

                                                {renombrandoCarpetaId === carpeta.id ? (
                                                    <form
                                                        className="d-flex align-items-center gap-2 mt-1"
                                                        onSubmit={async (e) => {
                                                            e.preventDefault()
                                                            const clean = nombreEditCarpeta.trim()
                                                            if (clean) await handleRenombrarCarpeta(carpeta.id, clean)
                                                            setRenombrandoCarpetaId(null)
                                                        }}
                                                    >
                                                        <input
                                                            autoFocus
                                                            className="ml-input"
                                                            style={{ maxWidth: 280, padding: '0.25rem 0.6rem', fontSize: '0.86rem' }}
                                                            value={nombreEditCarpeta}
                                                            onChange={(e) => setNombreEditCarpeta(e.target.value)}
                                                        />
                                                        <button type="submit" className="ml-btn ml-btn-acento ml-btn-sm">Guardar</button>
                                                        <button type="button" className="ml-btn ml-btn-sm" onClick={() => setRenombrandoCarpetaId(null)}>Cancelar</button>
                                                    </form>
                                                ) : (
                                                    <button
                                                        type="button"
                                                        className="ml-fila-titulo d-inline-flex align-items-center gap-1.5"
                                                        onClick={() => toggleCarpetaAbierta(carpeta.id)}
                                                    >
                                                        {abierta ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                                                        <span>{carpeta.nombre}</span>
                                                    </button>
                                                )}

                                                <div className="ml-meta">
                                                    <span>
                                                        Nota media de la saga:{' '}
                                                        <strong className="text-white">
                                                            {notaSaga !== null ? `${notaSaga.toFixed(1)} · ${ESCALA_NOTAS[Math.round(notaSaga)]}` : 'Sin notas aún'}
                                                        </strong>
                                                    </span>
                                                </div>
                                            </div>

                                            <SelloNota nota={notaSaga} conEtiqueta={false} />

                                            <Menu etiqueta={`Acciones de carpeta ${carpeta.nombre}`} boton={<Ellipsis size={18} />}>
                                                {(cerrar) => (
                                                    <>
                                                        <button
                                                            type="button"
                                                            className="ml-menu-item"
                                                            onClick={() => {
                                                                toggleCarpetaAbierta(carpeta.id)
                                                                cerrar()
                                                            }}
                                                        >
                                                            {abierta ? <ChevronDown size={15} /> : <ChevronRight size={15} />} {abierta ? 'Contraer saga' : 'Ver animes de la saga'}
                                                        </button>
                                                        {filasCarpeta.length > 0 && (
                                                            <button
                                                                type="button"
                                                                className="ml-menu-item"
                                                                onClick={() => {
                                                                    setPaquete({
                                                                        titulo: carpeta.nombre,
                                                                        criterio: 'Saga completa de tu lista',
                                                                        filas: filasCarpeta,
                                                                    })
                                                                    cerrar()
                                                                }}
                                                            >
                                                                <Send size={15} /> Recomendar saga completa
                                                            </button>
                                                        )}
                                                        {!isReadOnlyVisit && (
                                                            <>
                                                                <button
                                                                    type="button"
                                                                    className="ml-menu-item"
                                                                    onClick={() => {
                                                                        setRenombrandoCarpetaId(carpeta.id)
                                                                        setNombreEditCarpeta(carpeta.nombre)
                                                                        cerrar()
                                                                    }}
                                                                >
                                                                    <Pencil size={15} /> Renombrar carpeta
                                                                </button>
                                                                <div className="ml-menu-sep" />
                                                                <button
                                                                    type="button"
                                                                    className="ml-menu-item ml-peligro"
                                                                    onClick={() => {
                                                                        handleEliminarCarpeta(carpeta.id)
                                                                        cerrar()
                                                                    }}
                                                                >
                                                                    <Trash2 size={15} /> Eliminar carpeta
                                                                </button>
                                                            </>
                                                        )}
                                                    </>
                                                )}
                                            </Menu>
                                        </div>

                                        {abierta && (
                                            <div className="ml-carpeta-inline-hijos">
                                                {filasCarpeta.length === 0 ? (
                                                    <div className="small text-secondary py-2 px-3">
                                                        Esta carpeta aún no tiene animes. Usa el menú “⋯ → Mover a carpeta” en cualquier anime para agregarlo a esta saga.
                                                    </div>
                                                ) : (
                                                    filasCarpeta.map((fila, subIdx) => (
                                                        <AnimeFila
                                                            key={fila.id || fila.malId}
                                                            fila={fila}
                                                            posicion={subIdx + 1}
                                                            carpetas={carpetas}
                                                            isSelected={selectedFilaId === fila.malId}
                                                            onHover={(hovered) => setHoveredFila(hovered ? fila : null)}
                                                            onSelect={() => setSelectedFilaId((prev) => (prev === fila.malId ? null : fila.malId))}
                                                            onActualizar={(cambios) => handleActualizarFila(fila, cambios)}
                                                            onQuitar={() => {
                                                                if (isReadOnlyVisit) return
                                                                quitar(fila.malId)
                                                            }}
                                                            onVerDetalle={() => abrirFichaAnime(fila.malId)}
                                                            onRecomendar={() => recomendarUno(fila)}
                                                        />
                                                    ))
                                                )}
                                            </div>
                                        )}
                                    </div>
                                )
                            })}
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
                                        <button type="button" className="ml-btn ml-btn-acento" onClick={() => setAgregarAbierto(true)}>
                                            <Plus size={16} /> Agregar mi primer anime
                                        </button>
                                    </>
                                )
                            ) : (
                                <>
                                    <p>Ningún anime coincide con esto.</p>
                                    {hayFiltros && <button type="button" className="ml-btn" onClick={limpiarFiltros}>Limpiar búsqueda y filtros</button>}
                                </>
                            )}
                        </div>
                    )}
                </div>
            </div>

            {/* ---------- Diálogos ---------- */}
            <RecomendarDialog paquete={paquete} carpetas={carpetas} onCerrar={() => setPaquete(null)} />
            {!isReadOnlyVisit && (
                <>
                    <AgregarDialog
                        abierto={agregarAbierto}
                        idsEnLista={filas.map((f) => f.malId)}
                        carpetas={carpetas}
                        onCerrar={() => setAgregarAbierto(false)}
                        onAgregar={handleAgregarAnime}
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
            <label className="ml-label" htmlFor={id}>{label}</label>
            <select id={id} className="ml-select" value={valor} onChange={(e) => onCambiar(e.target.value)}>
                <option value="">{todos}</option>
                {opciones.map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
        </div>
    )
}
