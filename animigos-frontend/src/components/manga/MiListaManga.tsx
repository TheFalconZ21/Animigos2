import React, { useEffect, useMemo, useState, type CSSProperties } from 'react'
import {
    BookOpen,
    ChevronDown,
    ChevronRight,
    Compass,
    Ellipsis,
    Folder,
    FolderInput,
    FolderPlus,
    Heart,
    Image as ImageIcon,
    Loader2,
    MessageSquare,
    Pencil,
    Plus,
    RefreshCw,
    Search,
    Send,
    Trash2,
    Upload,
    X,
} from 'lucide-react'
import {
    createMangaFolder,
    deleteMangaFolder,
    deleteMyMangaEntry,
    fetchMyMangaList,
    renameMangaFolder,
    syncMangaFromAniList,
    updateMyMangaEntry,
    type EstadoListaManga,
    type MyMangaListResponse,
    type UserMangaEntryItem,
} from '../../services/mangaApi'
import { useThemeAccent } from '../../hooks/useThemeAccent'
import { alFallarPoster, ESCALA_NOTAS, type Carpeta, type FilaLista } from '../mi-lista/mi-lista-data'
import {
    DEFAULT_MILISTA_LATERAL_CONFIG,
    LateralesAnime,
    LateralBannerModal,
    type MiListaLateralConfig,
} from '../mi-lista/LateralesAnime'
import { RecomendarDialog, type Paquete } from '../mi-lista/RecomendarDialog'
import { Menu, SelloNota } from '../mi-lista/piezas'
import { handleSpaLinkClick } from '../../utils/navigation'
import { ImportarYomiDialog } from './ImportarYomiDialog'
import { MangaReaderModal } from './reader/MangaReaderModal'
import '../mi-lista/mi-lista.css'

interface MiListaMangaProps {
    mode?: 'manga' | 'novel'
    columns?: 1 | 2 | 3
    onOpenMangaDetail: (mangaId: number) => void
    onExploreCatalog: () => void
}

type OrdenManga = 'nota' | 'reciente' | 'titulo' | 'capitulos'

const ESTADOS_MANGA: { id: EstadoListaManga; cssKey: string; label: string; plural: string }[] = [
    { id: 'leido', cssKey: 'visto', label: 'Leído', plural: 'leídos' },
    { id: 'leyendo', cssKey: 'viendo', label: 'Leyendo', plural: 'leyendo' },
    { id: 'pendiente', cssKey: 'pendiente', label: 'Pendiente', plural: 'pendientes' },
    { id: 'esperando', cssKey: 'esperando', label: 'Esperando', plural: 'esperando' },
    { id: 'dropeado', cssKey: 'dropeado', label: 'Dropeado', plural: 'dropeados' },
]

const CHIPS_ESTADO: { id: EstadoListaManga | 'todos' | 'favoritos'; cssKey?: string; label: string }[] = [
    { id: 'todos', label: 'Todos' },
    { id: 'leido', cssKey: 'visto', label: 'Leídos' },
    { id: 'leyendo', cssKey: 'viendo', label: 'Leyendo' },
    { id: 'pendiente', cssKey: 'pendiente', label: 'Pendientes' },
    { id: 'esperando', cssKey: 'esperando', label: 'Esperando' },
    { id: 'dropeado', cssKey: 'dropeado', label: 'Dropeados' },
    { id: 'favoritos', label: 'Favoritos' },
]

const CSS_KEY_BY_STATUS: Record<EstadoListaManga, string> = {
    leyendo: 'viendo',
    leido: 'visto',
    pendiente: 'pendiente',
    esperando: 'esperando',
    dropeado: 'dropeado',
}

function entryToFila(e: UserMangaEntryItem): FilaLista {
    const keyId = e.manga_id || e.anilist_id || 0
    return {
        id: e.id,
        malId: keyId,
        estado:
            e.status === 'leido'
                ? 'visto'
                : e.status === 'leyendo'
                  ? 'viendo'
                  : e.status === 'esperando'
                    ? 'esperando'
                    : e.status === 'dropeado'
                      ? 'dropeado'
                      : 'pendiente',
        nota: e.score ?? null,
        episodiosVistos: e.chapters_read || 0,
        favorito: e.is_favorite,
        carpetaId: e.folder_id || undefined,
        tags: e.tags || [],
        comentario: e.notes || '',
        anime: {
            malId: keyId,
            title: e.manga.title,
            titleEnglish: e.manga.title_english || e.manga.title,
            imageUrl: e.manga.image_url,
            score: Number(e.manga.score || 0),
            episodes: e.manga.chapters || 0,
            studio: e.manga.authors_data?.[0]?.name || e.manga.subtype_display,
            type: e.manga.subtype_display,
            year: e.manga.start_year || 0,
            rank: e.manga.rank || 0,
            status: e.manga.status_display,
            synopsis: e.manga.synopsis_display || e.manga.synopsis || '',
            genres: e.manga.genres || [],
            tagsData: [],
        },
    }
}

export const MiListaManga: React.FC<MiListaMangaProps> = ({
    mode = 'manga',
    columns = 1,
    onOpenMangaDetail,
    onExploreCatalog,
}) => {
    const isNovel = mode === 'novel'
    const { acento } = useThemeAccent()
    const [data, setData] = useState<MyMangaListResponse | null>(null)
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState<string | null>(null)
    const [statusFilter, setStatusFilter] = useState<EstadoListaManga | 'todos' | 'favoritos'>('todos')
    const [query, setQuery] = useState('')
    const [orden, setOrden] = useState<OrdenManga>('nota')
    const [readerEntry, setReaderEntry] = useState<UserMangaEntryItem | null>(null)
    const [importYomiOpen, setImportYomiOpen] = useState(false)
    const [paqueteRecomendar, setPaqueteRecomendar] = useState<Paquete | null>(null)
    const [syncingAniList, setSyncingAniList] = useState(false)
    const [syncMessage, setSyncMessage] = useState<string | null>(null)

    // Carpetas inline (idéntico a MiLista.tsx)
    const [creandoCarpeta, setCreandoCarpeta] = useState(false)
    const [nombreNuevaCarpeta, setNombreNuevaCarpeta] = useState('')
    const [carpetasAbiertas, setCarpetasAbiertas] = useState<Set<string>>(() => new Set())
    const [renombrandoCarpetaId, setRenombrandoCarpetaId] = useState<string | null>(null)
    const [nombreEditCarpeta, setNombreEditCarpeta] = useState('')

    // Edición inline de comentario por entrada
    const [editandoComentarioId, setEditandoComentarioId] = useState<string | null>(null)
    const [textoComentario, setTextoComentario] = useState('')

    const [hoveredId, setHoveredId] = useState<string | null>(null)
    const [lateralesAbierto, setLateralesAbierto] = useState(false)
    const lateralStorageKey = `animigos_laterales_${mode}`
    const [lateralConfig, setLateralConfig] = useState<MiListaLateralConfig>(() => {
        try {
            const saved = localStorage.getItem(`animigos_laterales_${mode}`)
            if (saved) return { ...DEFAULT_MILISTA_LATERAL_CONFIG, ...JSON.parse(saved) }
        } catch {
            // ignore
        }
        return DEFAULT_MILISTA_LATERAL_CONFIG
    })

    useEffect(() => {
        try {
            const saved = localStorage.getItem(lateralStorageKey)
            if (saved) {
                setLateralConfig({ ...DEFAULT_MILISTA_LATERAL_CONFIG, ...JSON.parse(saved) })
            } else {
                setLateralConfig(DEFAULT_MILISTA_LATERAL_CONFIG)
            }
        } catch {
            setLateralConfig(DEFAULT_MILISTA_LATERAL_CONFIG)
        }
    }, [lateralStorageKey])

    const handleGuardarLaterales = (nextCfg: MiListaLateralConfig) => {
        setLateralConfig(nextCfg)
        try {
            localStorage.setItem(lateralStorageKey, JSON.stringify(nextCfg))
        } catch {
            // ignore quota errors
        }
    }

    const loadList = async () => {
        setLoading(true)
        setError(null)
        try {
            const res = await fetchMyMangaList(mode)
            setData(res)
        } catch (err) {
            setError(err instanceof Error ? err.message : 'No se pudo cargar tu lista.')
        } finally {
            setLoading(false)
        }
    }

    useEffect(() => {
        loadList()
    }, [mode])

    const entries = data?.entries || []

    const carpetas: Carpeta[] = useMemo(
        () =>
            (data?.folders || []).map((f) => ({
                id: f.id,
                nombre: f.name,
            })),
        [data?.folders]
    )

    const conteoEstado = (id: EstadoListaManga | 'todos' | 'favoritos') => {
        if (id === 'todos') return entries.length
        if (id === 'favoritos') return entries.filter((e) => e.is_favorite).length
        return entries.filter((e) => e.status === id).length
    }

    const leidos = conteoEstado('leido')

    const notaMedia = useMemo(() => {
        const puntuados = entries.filter((e) => e.score !== null && e.score !== undefined)
        if (!puntuados.length) return null
        const sum = puntuados.reduce((acc, e) => acc + (e.score || 0), 0)
        return sum / puntuados.length
    }, [entries])

    const generoDominante = useMemo(() => {
        const counts = new Map<string, number>()
        entries.forEach((e) => {
            ;(e.manga.genres || []).forEach((g) => {
                counts.set(g, (counts.get(g) || 0) + 1)
            })
        })
        let top = ''
        let max = 0
        counts.forEach((cnt, g) => {
            if (cnt > max) {
                max = cnt
                top = g
            }
        })
        return top || null
    }, [entries])

    const filtered = useMemo(() => {
        const q = query.trim().toLowerCase()
        const list = entries.filter((e) => {
            if (statusFilter === 'favoritos' && !e.is_favorite) return false
            if (statusFilter !== 'todos' && statusFilter !== 'favoritos' && e.status !== statusFilter) return false
            if (
                q &&
                !e.manga.title.toLowerCase().includes(q) &&
                !(e.manga.title_english || '').toLowerCase().includes(q) &&
                !(e.folder_name || '').toLowerCase().includes(q) &&
                !(e.manga.authors_data || []).some((a) => a.name.toLowerCase().includes(q))
            ) {
                return false
            }
            return true
        })

        return [...list].sort((a, b) => {
            if (orden === 'nota') return (b.score ?? -1) - (a.score ?? -1)
            if (orden === 'titulo') return a.manga.title.localeCompare(b.manga.title)
            if (orden === 'capitulos') return (b.chapters_read || 0) - (a.chapters_read || 0)
            return new Date(b.updated_at || 0).getTime() - new Date(a.updated_at || 0).getTime()
        })
    }, [entries, statusFilter, query, orden])

    const hayFiltros = statusFilter !== 'todos' || query.trim() !== ''

    type ItemLista =
        | { tipo: 'entry'; entry: UserMangaEntryItem }
        | { tipo: 'carpeta'; carpeta: Carpeta; entries: UserMangaEntryItem[]; notaMedia: number | null }

    const itemsLista: ItemLista[] = useMemo(() => {
        if (hayFiltros || carpetas.length === 0) {
            return filtered.map((entry) => ({ tipo: 'entry', entry }))
        }
        const porCarpeta = new Map<string, UserMangaEntryItem[]>()
        const sueltos: UserMangaEntryItem[] = []
        filtered.forEach((entry) => {
            if (entry.folder_id && carpetas.some((c) => c.id === entry.folder_id)) {
                const arr = porCarpeta.get(entry.folder_id) || []
                arr.push(entry)
                porCarpeta.set(entry.folder_id, arr)
            } else {
                sueltos.push(entry)
            }
        })

        const items: ItemLista[] = []
        carpetas.forEach((carpeta) => {
            const lista = porCarpeta.get(carpeta.id) || []
            const notas = lista.map((e) => e.score).filter((n): n is number => n !== null && n !== undefined)
            const avg = notas.length ? notas.reduce((a, b) => a + b, 0) / notas.length : null
            items.push({ tipo: 'carpeta', carpeta, entries: lista, notaMedia: avg })
        })
        sueltos.forEach((entry) => items.push({ tipo: 'entry', entry }))
        return items
    }, [filtered, carpetas, hayFiltros])

    const filasAdaptadas = useMemo(() => entries.map(entryToFila), [entries])
    const visiblesAdaptadas = useMemo(() => filtered.map(entryToFila), [filtered])
    const activeFila = useMemo(() => {
        if (!hoveredId) return null
        const found = entries.find((e) => e.id === hoveredId)
        return found ? entryToFila(found) : null
    }, [hoveredId, entries])

    const toggleCarpetaAbierta = (id: string) => {
        setCarpetasAbiertas((prev) => {
            const next = new Set(prev)
            if (next.has(id)) next.delete(id)
            else next.add(id)
            return next
        })
    }

    const patchEntry = async (entry: UserMangaEntryItem, patch: Parameters<typeof updateMyMangaEntry>[1]) => {
        try {
            const updated = await updateMyMangaEntry(entry.id, patch)
            setData((prev) => {
                if (!prev) return prev
                const nextEntries = prev.entries.map((it) => (it.id === entry.id ? updated : it))
                const totalChapters = nextEntries.reduce((acc, it) => acc + (it.chapters_read || 0), 0)
                const totalVolumes = nextEntries.reduce((acc, it) => acc + (it.volumes_read || 0), 0)
                const minsPerUnit = isNovel ? 12 : 6
                return {
                    ...prev,
                    entries: nextEntries,
                    stats: {
                        total_entries: nextEntries.length,
                        total_chapters: totalChapters,
                        total_volumes: totalVolumes,
                        estimated_hours: Math.round(((totalChapters * minsPerUnit) / 60) * 10) / 10,
                    },
                }
            })
        } catch (err) {
            console.error(err)
        }
    }

    const handleRemove = async (entryId: string) => {
        try {
            await deleteMyMangaEntry(entryId)
            setData((prev) => {
                if (!prev) return prev
                const nextEntries = prev.entries.filter((it) => it.id !== entryId)
                return { ...prev, entries: nextEntries }
            })
        } catch (err) {
            console.error(err)
        }
    }

    const handleSyncMihon = async () => {
        setSyncingAniList(true)
        setSyncMessage(null)
        try {
            const res = await syncMangaFromAniList()
            setSyncMessage(res.message)
            await loadList()
        } catch (err) {
            const msg =
                err instanceof Error
                    ? err.message
                    : 'Configura tu usuario de AniList en Ajustes > Integraciones.'
            setSyncMessage(msg)
        } finally {
            setSyncingAniList(false)
        }
    }

    const handleCrearCarpeta = async (nombre: string) => {
        try {
            const created = await createMangaFolder(nombre)
            setData((prev) =>
                prev
                    ? {
                          ...prev,
                          folders: [...(prev.folders || []), created],
                      }
                    : prev
            )
        } catch (err) {
            console.error(err)
        }
    }

    const handleRenombrarCarpeta = async (folderId: string, nombre: string) => {
        try {
            const updated = await renameMangaFolder(folderId, nombre)
            setData((prev) =>
                prev
                    ? {
                          ...prev,
                          folders: (prev.folders || []).map((f) =>
                              f.id === folderId ? updated : f
                          ),
                          entries: prev.entries.map((e) =>
                              e.folder_id === folderId ? { ...e, folder_name: updated.name } : e
                          ),
                      }
                    : prev
            )
        } catch (err) {
            console.error(err)
        }
    }

    const handleEliminarCarpeta = async (folderId: string) => {
        try {
            await deleteMangaFolder(folderId)
            setData((prev) =>
                prev
                    ? {
                          ...prev,
                          folders: (prev.folders || []).filter((f) => f.id !== folderId),
                          entries: prev.entries.map((e) =>
                              e.folder_id === folderId
                                  ? { ...e, folder_id: null, folder_name: null }
                                  : e
                          ),
                      }
                    : prev
            )
        } catch (err) {
            console.error(err)
        }
    }

    const mediaNounPlural = isNovel ? 'novelas ligeras' : 'mangas'
    const mediaNounSingular = isNovel ? 'novela' : 'manga'
    const mediaSavedLabel = isNovel ? 'novelas ligeras guardadas' : 'mangas guardados'
    const detailPrefix = isNovel ? '/novelas' : '/mangas'

    const recomendarSeleccion = () => {
        setPaqueteRecomendar({
            titulo: isNovel ? 'Recomendar novelas' : 'Recomendar mangas',
            criterio: `Selecciona una o varias obras de tu lista de ${mediaNounPlural}`,
            filas: visiblesAdaptadas,
            seleccionable: true,
            mediaKind: isNovel ? 'novel' : 'manga',
        })
    }

    const renderEntryRow = (entry: UserMangaEntryItem, posicion: number) => {
        const cssKey = CSS_KEY_BY_STATUS[entry.status] || 'pendiente'
        const maxCaps = entry.manga.chapters || entry.manga.latest_chapter || null
        const maxVols = entry.manga.volumes || null
        const targetId = entry.anilist_id || entry.manga_id
        const itemHref = `${detailPrefix}/${targetId}`
        const editandoEsteComentario = editandoComentarioId === entry.id
        const carpetaActual = entry.folder_id
            ? carpetas.find((c) => c.id === entry.folder_id)
            : undefined

        return (
            <article
                key={entry.id}
                className="ml-fila"
                onMouseEnter={() => setHoveredId(entry.id)}
                onMouseLeave={() => setHoveredId(null)}
            >
                <span className="ml-posicion">{String(posicion).padStart(2, '0')}</span>

                <a
                    href={itemHref}
                    className="ml-poster-btn text-decoration-none d-block"
                    onClick={(e) => handleSpaLinkClick(e, () => onOpenMangaDetail(targetId))}
                    aria-label={`Ver ficha de ${entry.manga.title}`}
                >
                    <img
                        className="ml-poster"
                        src={entry.manga.image_url}
                        alt=""
                        loading="lazy"
                        onError={alFallarPoster}
                    />
                    {entry.is_favorite && (
                        <span className="ml-marcapaginas" title="Favorito">
                            <Heart size={10} fill="currentColor" />
                        </span>
                    )}
                </a>

                <div className="ml-fila-info" style={{ minWidth: 0 }}>
                    <div className="d-flex flex-wrap align-items-center gap-2 mb-1">
                        <select
                            className={`ml-select ml-estado ml-estado-${cssKey}`}
                            value={entry.status}
                            onChange={(e) =>
                                patchEntry(entry, {
                                    status: e.target.value as EstadoListaManga,
                                })
                            }
                            aria-label="Estado"
                        >
                            {ESTADOS_MANGA.map((st) => (
                                <option key={st.id} value={st.id}>
                                    {st.label}
                                </option>
                            ))}
                        </select>

                        {entry.status === 'leyendo' && (
                            <span className="ml-ep-actual">
                                {isNovel ? (
                                    <>
                                        Vol {entry.volumes_read || 0}/{maxVols || '?'}
                                        <button
                                            type="button"
                                            className="ml-mas-ep"
                                            onClick={() =>
                                                patchEntry(entry, {
                                                    volumes_read: (entry.volumes_read || 0) + 1,
                                                })
                                            }
                                            title="Marcar un volumen más"
                                        >
                                            +1
                                        </button>
                                    </>
                                ) : (
                                    <>
                                        Cap {entry.chapters_read || 0}/{maxCaps || '?'}
                                        <button
                                            type="button"
                                            className="ml-mas-ep"
                                            onClick={() =>
                                                patchEntry(entry, {
                                                    chapters_read: (entry.chapters_read || 0) + 1,
                                                })
                                            }
                                            title="Marcar un capítulo más"
                                        >
                                            +1
                                        </button>
                                    </>
                                )}
                            </span>
                        )}

                        <button
                            type="button"
                            className="ml-btn-ver-fila"
                            onClick={() => setReaderEntry(entry)}
                            title={`Leer ${entry.manga.title} en Animigos`}
                        >
                            <BookOpen size={10} />
                            <span>Leer</span>
                        </button>
                    </div>

                    <a
                        href={itemHref}
                        className="ml-fila-titulo text-decoration-none d-inline-block"
                        onClick={(e) => handleSpaLinkClick(e, () => onOpenMangaDetail(targetId))}
                    >
                        {entry.manga.title}
                    </a>

                    <div className="ml-meta">
                        <span>{entry.manga.subtype_display}</span>
                        <span className="ml-meta-sep ml-meta-studio" />
                        <span className="ml-meta-studio">{entry.manga.status_display}</span>
                        {entry.manga.start_year && (
                            <>
                                <span className="ml-meta-sep" />
                                <span>{entry.manga.start_year}</span>
                            </>
                        )}
                        {entry.manga.score && (
                            <>
                                <span className="ml-meta-sep" />
                                <span>★ {Number(entry.manga.score).toFixed(2)}</span>
                            </>
                        )}
                    </div>

                    {hayFiltros && carpetaActual && (
                        <div className="d-flex flex-wrap align-items-center gap-1 mt-2">
                            <span className="ml-tag ml-tag-carpeta">
                                <Folder size={11} /> {carpetaActual.nombre}
                            </span>
                        </div>
                    )}

                    {editandoEsteComentario ? (
                        <div className="ml-comentario-edicion">
                            <textarea
                                autoFocus
                                className="ml-comentario-textarea"
                                placeholder={`Escribe tu comentario o nota sobre esta ${mediaNounSingular}...`}
                                value={textoComentario}
                                onChange={(e) => setTextoComentario(e.target.value)}
                                maxLength={500}
                                rows={2}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                                        patchEntry(entry, { notes: textoComentario.trim() })
                                        setEditandoComentarioId(null)
                                    } else if (e.key === 'Escape') {
                                        setEditandoComentarioId(null)
                                    }
                                }}
                            />
                            <div className="d-flex align-items-center gap-2 mt-1">
                                <button
                                    type="button"
                                    className="ml-btn ml-btn-acento ml-btn-sm"
                                    onClick={() => {
                                        patchEntry(entry, { notes: textoComentario.trim() })
                                        setEditandoComentarioId(null)
                                    }}
                                >
                                    Guardar comentario
                                </button>
                                <button
                                    type="button"
                                    className="ml-btn ml-btn-sm"
                                    onClick={() => setEditandoComentarioId(null)}
                                >
                                    Cancelar
                                </button>
                                {entry.notes && (
                                    <button
                                        type="button"
                                        className="ml-btn ml-btn-sm text-danger ms-auto"
                                        onClick={() => {
                                            patchEntry(entry, { notes: '' })
                                            setEditandoComentarioId(null)
                                        }}
                                    >
                                        Eliminar comentario
                                    </button>
                                )}
                            </div>
                        </div>
                    ) : (
                        entry.notes && <p className="ml-comentario">“{entry.notes}”</p>
                    )}
                </div>

                <SelloNota
                    nota={entry.score ?? null}
                    onCambiar={(nota) => patchEntry(entry, { score: nota })}
                />

                <Menu etiqueta={`Acciones para ${entry.manga.title}`} boton={<Ellipsis size={18} />}>
                    {(cerrar) => (
                        <>
                            <button
                                type="button"
                                className="ml-menu-item"
                                onClick={() => {
                                    setReaderEntry(entry)
                                    cerrar()
                                }}
                            >
                                <BookOpen size={15} /> Leer en Animigos
                            </button>
                            <button
                                type="button"
                                className="ml-menu-item"
                                onClick={() => {
                                    setTextoComentario(entry.notes || '')
                                    setEditandoComentarioId(entry.id)
                                    cerrar()
                                }}
                            >
                                <MessageSquare size={15} /> {entry.notes ? 'Editar comentario' : 'Dejar comentario'}
                            </button>
                            <button
                                type="button"
                                className="ml-menu-item"
                                onClick={() => {
                                    patchEntry(entry, { is_favorite: !entry.is_favorite })
                                    cerrar()
                                }}
                            >
                                <Heart size={15} /> {entry.is_favorite ? 'Quitar de favoritos' : 'Marcar como favorito'}
                            </button>
                            <button
                                type="button"
                                className="ml-menu-item"
                                onClick={() => {
                                    setPaqueteRecomendar({
                                        titulo: entry.manga.title,
                                        criterio: `Recomendación desde tu lista de ${mediaNounPlural}`,
                                        filas: [entryToFila(entry)],
                                        mediaKind: isNovel ? 'novel' : 'manga',
                                    })
                                    cerrar()
                                }}
                            >
                                <Send size={15} /> Recomendar a un amigo
                            </button>
                            <a
                                href={itemHref}
                                className="ml-menu-item text-decoration-none"
                                onClick={(e) =>
                                    handleSpaLinkClick(e, () => {
                                        onOpenMangaDetail(targetId)
                                        cerrar()
                                    })
                                }
                            >
                                <Compass size={15} /> Ficha de {isNovel ? 'la novela' : 'del manga'}
                            </a>

                            {carpetas.length > 0 && (
                                <>
                                    <div className="ml-menu-sep" />
                                    <div className="ml-menu-titulo">Mover a carpeta</div>
                                    {carpetas.map((c) => (
                                        <button
                                            key={c.id}
                                            type="button"
                                            className={`ml-menu-item ${c.id === entry.folder_id ? 'actual' : ''}`}
                                            onClick={() => {
                                                patchEntry(entry, { folder_id: c.id })
                                                cerrar()
                                            }}
                                        >
                                            <FolderInput size={15} /> {c.nombre}
                                        </button>
                                    ))}
                                    {entry.folder_id && (
                                        <button
                                            type="button"
                                            className="ml-menu-item"
                                            onClick={() => {
                                                patchEntry(entry, { folder_id: null })
                                                cerrar()
                                            }}
                                        >
                                            <X size={15} /> Sacar de la carpeta
                                        </button>
                                    )}
                                </>
                            )}

                            <div className="ml-menu-sep" />
                            <button
                                type="button"
                                className="ml-menu-item ml-peligro"
                                onClick={() => {
                                    handleRemove(entry.id)
                                    cerrar()
                                }}
                            >
                                <Trash2 size={15} /> Quitar de Mi Lista
                            </button>
                        </>
                    )}
                </Menu>
            </article>
        )
    }

    const containerWidth = columns === 3 ? '1340px' : columns === 2 ? '1040px' : '900px'

    return (
        <section
            className={`ml-root ml-seccion-lista flex-grow-1 ${columns > 1 ? `ml-layout-cols-${columns}` : ''}`}
            style={{ '--ml-acento': acento, '--ml-ancho-contenedor': containerWidth } as CSSProperties}
        >
            {/* Banners laterales con las portadas de los mangas/novelas (igual que Anime) */}
            <LateralesAnime
                filas={filasAdaptadas}
                visibles={visiblesAdaptadas}
                activeFila={activeFila}
                customConfig={lateralConfig}
            />

            <div className="container flex-grow-1 d-flex flex-column">
                <header className="ml-header">
                    <div className="ml-header-info">
                        <span className="ml-eyebrow">Tu colección</span>
                        <h1 className="ml-titulo">
                            {isNovel ? 'Mi Lista de Novelas' : 'Mi Lista de Manga'}
                        </h1>
                        <p className="ml-sub">
                            {data ? (
                                <>
                                    <strong>{data.stats.total_entries}</strong> {mediaSavedLabel} ·{' '}
                                    <strong>~{data.stats.estimated_hours} horas</strong> de lectura
                                </>
                            ) : (
                                `Lleva el control de capítulos, volúmenes, carpetas y favoritos de tus ${mediaNounPlural}.`
                            )}
                        </p>
                        <div className="ml-header-acciones">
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
                                onClick={handleSyncMihon}
                                disabled={syncingAniList}
                                title={syncingAniList ? 'Sincronizando...' : 'Sincronizar Mihon / AniList'}
                                aria-label="Sincronizar Mihon / AniList"
                            >
                                <RefreshCw size={16} className={syncingAniList ? 'rec-spin' : ''} />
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
                                onClick={() => setImportYomiOpen(true)}
                                title="Importar respaldo .tachibk / .json (Mihon, Komikku) o Suwayomi"
                                aria-label="Importar respaldo .tachibk o Suwayomi"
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
                                onClick={() => setCreandoCarpeta((prev) => !prev)}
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
                        </div>
                        {syncMessage && (
                            <p className="small mt-2 mb-0" style={{ color: '#86efac' }}>
                                {syncMessage}
                            </p>
                        )}
                    </div>

                    {/* Ficha de la lista idéntica a MiLista.tsx */}
                    <aside className="ml-ficha-lista" aria-label="Resumen de tu lista">
                        <div className="ml-ficha-lista-cuerpo">
                            <div className="ml-ficha-encabezado">
                                <div>
                                    <div className="mb-1">Cómo va tu lista</div>
                                    <div className="ml-ficha-porcentaje">
                                        {entries.length ? Math.round((leidos / entries.length) * 100) : 0}
                                        <small>%</small>
                                    </div>
                                </div>
                                <span className="text-end">
                                    <strong>{leidos}</strong> de <strong>{entries.length}</strong>
                                    <br />
                                    terminados
                                </span>
                            </div>

                            <div className="ml-barra-estados" aria-hidden="true">
                                {ESTADOS_MANGA.map((e) => (
                                    <span
                                        key={e.id}
                                        style={{
                                            flexGrow: conteoEstado(e.id),
                                            background: `var(--ml-${e.cssKey})`,
                                        }}
                                    />
                                ))}
                            </div>

                            <ul className="ml-leyenda">
                                {ESTADOS_MANGA.map((e) => (
                                    <li key={e.id}>
                                        <span className={`ml-punto ml-punto-${e.cssKey}`} />{' '}
                                        <strong>{conteoEstado(e.id)}</strong> {e.plural}
                                    </li>
                                ))}
                            </ul>

                            <div className="ml-ficha-pie">
                                <SelloNota nota={notaMedia} conEtiqueta={false} />
                                <div>
                                    Nota media
                                    <strong>
                                        {notaMedia !== null
                                            ? `${notaMedia.toFixed(1)} · ${ESCALA_NOTAS[Math.round(notaMedia)] || ''}`
                                            : 'Sin notas aún'}
                                    </strong>
                                </div>
                                {generoDominante && (
                                    <>
                                        <span className="ml-ficha-sep" />
                                        <div>
                                            Lo que más lees
                                            <strong>{generoDominante}</strong>
                                        </div>
                                    </>
                                )}
                            </div>
                        </div>
                        <span className="ml-lomo" lang="ja" aria-hidden="true">
                            {isNovel ? '小説リスト' : '漫画リスト'}
                        </span>
                    </aside>
                </header>

                <div className="ml-panel pb-5">
                    {creandoCarpeta && (
                        <form
                            className="ml-crear-carpeta-bar mb-3 d-flex align-items-center gap-2"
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
                                placeholder={`Nombre de la saga o carpeta (ej: ${isNovel ? 'Monogatari, Re:Zero, Overlord...' : 'Tokyo Ghoul, JoJo, Berserk...'})`}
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
                                placeholder={`Buscar por título, autor o carpeta de saga…`}
                                value={query}
                                onChange={(e) => setQuery(e.target.value)}
                                aria-label="Buscar en Mi Lista"
                            />
                        </div>
                        <select
                            className="ml-select"
                            value={orden}
                            onChange={(e) => setOrden(e.target.value as OrdenManga)}
                            aria-label="Ordenar por"
                        >
                            <option value="nota">Orden: Tu nota (mayor)</option>
                            <option value="reciente">Orden: Más reciente</option>
                            <option value="capitulos">Orden: Capítulos leídos</option>
                            <option value="titulo">Orden: Título A–Z</option>
                        </select>
                        <button
                            type="button"
                            className="ml-btn"
                            onClick={recomendarSeleccion}
                            disabled={filtered.length === 0}
                            title={`Elige una o varias obras de tu lista de ${mediaNounPlural} para recomendar`}
                        >
                            <Send size={15} /> {isNovel ? 'Recomendar novelas' : 'Recomendar mangas'}
                        </button>
                    </div>

                    <div className="ml-chips-fila">
                        <div className="ml-chips" role="group" aria-label="Filtrar por estado">
                            {CHIPS_ESTADO.map((c) => (
                                <button
                                    key={c.id}
                                    type="button"
                                    className="ml-chip"
                                    aria-pressed={statusFilter === c.id}
                                    onClick={() => setStatusFilter(c.id)}
                                >
                                    {c.cssKey && (
                                        <span className={`ml-punto ml-punto-${c.cssKey}`} />
                                    )}
                                    {c.label} <span className="ml-chip-num">{conteoEstado(c.id)}</span>
                                </button>
                            ))}
                        </div>
                    </div>

                    {loading ? (
                        <div className="ml-vacio py-5 text-center">
                            <Loader2
                                size={32}
                                className="text-secondary mx-auto mb-3"
                                style={{ animation: 'spin 1s linear infinite' }}
                            />
                            <p className="text-secondary mb-0">
                                Cargando colección de {mediaNounPlural}...
                            </p>
                        </div>
                    ) : error ? (
                        <div
                            className="alert alert-danger py-2 px-3 mb-3 text-start"
                            role="alert"
                            style={{
                                background: 'rgba(239, 68, 68, 0.15)',
                                borderColor: 'rgba(239, 68, 68, 0.4)',
                                color: '#fca5a5',
                            }}
                        >
                            ⚠️ {error}
                        </div>
                    ) : itemsLista.length === 0 ? (
                        <div className="ml-vacio py-5 text-center">
                            <BookOpen size={36} className="text-secondary mx-auto mb-2" />
                            <p className="mb-3">Aún no tienes {mediaNounPlural} en esta vista.</p>
                            <button
                                type="button"
                                className="ml-btn ml-btn-acento"
                                onClick={onExploreCatalog}
                            >
                                <Plus size={15} /> Explorar Catálogo
                            </button>
                        </div>
                    ) : (
                        <div className={`ml-lista ${columns > 1 ? `ml-cols-${columns}` : ''}`}>
                            {itemsLista.map((item, idx) => {
                                if (item.tipo === 'entry') {
                                    return renderEntryRow(item.entry, idx + 1)
                                }

                                const { carpeta, entries: entriesCarpeta, notaMedia: notaSaga } = item
                                const abierta = carpetasAbiertas.has(carpeta.id)
                                const leidosSaga = entriesCarpeta.filter((e) => e.status === 'leido').length
                                const portadas = entriesCarpeta.slice(0, 3).map((e) => e.manga.image_url)

                                return (
                                    <div
                                        key={`carpeta-${carpeta.id}`}
                                        className={`ml-carpeta-inline ${abierta ? 'is-open' : ''}`}
                                    >
                                        <div
                                            className="ml-carpeta-inline-head"
                                            onClick={(e) => {
                                                const target = e.target as HTMLElement
                                                if (target.closest('button, input, .ml-menu, .ml-sello')) return
                                                toggleCarpetaAbierta(carpeta.id)
                                            }}
                                        >
                                            <span className="ml-posicion">
                                                {String(idx + 1).padStart(2, '0')}
                                            </span>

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
                                                        {entriesCarpeta.length}{' '}
                                                        {entriesCarpeta.length === 1
                                                            ? mediaNounSingular
                                                            : isNovel
                                                              ? 'novelas'
                                                              : 'mangas'}{' '}
                                                        · {leidosSaga} {leidosSaga === 1 ? 'leído' : 'leídos'}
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
                                                            style={{
                                                                maxWidth: 280,
                                                                padding: '0.25rem 0.6rem',
                                                                fontSize: '0.86rem',
                                                            }}
                                                            value={nombreEditCarpeta}
                                                            onChange={(e) => setNombreEditCarpeta(e.target.value)}
                                                        />
                                                        <button
                                                            type="submit"
                                                            className="ml-btn ml-btn-acento ml-btn-sm"
                                                        >
                                                            Guardar
                                                        </button>
                                                        <button
                                                            type="button"
                                                            className="ml-btn ml-btn-sm"
                                                            onClick={() => setRenombrandoCarpetaId(null)}
                                                        >
                                                            Cancelar
                                                        </button>
                                                    </form>
                                                ) : (
                                                    <button
                                                        type="button"
                                                        className="ml-fila-titulo d-inline-flex align-items-center gap-1.5"
                                                        onClick={() => toggleCarpetaAbierta(carpeta.id)}
                                                    >
                                                        {abierta ? (
                                                            <ChevronDown size={16} />
                                                        ) : (
                                                            <ChevronRight size={16} />
                                                        )}
                                                        <span>{carpeta.nombre}</span>
                                                    </button>
                                                )}

                                                <div className="ml-meta">
                                                    <span>
                                                        Nota media de la saga:{' '}
                                                        <strong className="text-white">
                                                            {notaSaga !== null
                                                                ? `${notaSaga.toFixed(1)} · ${ESCALA_NOTAS[Math.round(notaSaga)] || ''}`
                                                                : 'Sin notas aún'}
                                                        </strong>
                                                    </span>
                                                </div>
                                            </div>

                                            <SelloNota nota={notaSaga} conEtiqueta={false} />

                                            <Menu
                                                etiqueta={`Acciones de carpeta ${carpeta.nombre}`}
                                                boton={<Ellipsis size={18} />}
                                            >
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
                                                            {abierta ? (
                                                                <ChevronDown size={15} />
                                                            ) : (
                                                                <ChevronRight size={15} />
                                                            )}{' '}
                                                            {abierta
                                                                ? 'Contraer saga'
                                                                : `Ver ${isNovel ? 'novelas' : 'mangas'} de la saga`}
                                                        </button>
                                                        {entriesCarpeta.length > 0 && (
                                                            <button
                                                                type="button"
                                                                className="ml-menu-item"
                                                                onClick={() => {
                                                                    setPaqueteRecomendar({
                                                                        titulo: carpeta.nombre,
                                                                        criterio: `Saga completa de tu lista de ${mediaNounPlural}`,
                                                                        filas: entriesCarpeta.map(entryToFila),
                                                                        mediaKind: isNovel ? 'novel' : 'manga',
                                                                    })
                                                                    cerrar()
                                                                }}
                                                            >
                                                                <Send size={15} /> Recomendar saga completa
                                                            </button>
                                                        )}
                                                        <button
                                                            type="button"
                                                            className="ml-menu-item"
                                                            onClick={() => {
                                                                setNombreEditCarpeta(carpeta.nombre)
                                                                setRenombrandoCarpetaId(carpeta.id)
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
                                            </Menu>
                                        </div>

                                        {abierta && (
                                            <div className="ml-carpeta-inline-hijos">
                                                {entriesCarpeta.length === 0 ? (
                                                    <div className="px-4 py-3 small text-secondary">
                                                        Esta carpeta está vacía. Usa el menú «⋯» de cualquier{' '}
                                                        {mediaNounSingular} para moverlo aquí.
                                                    </div>
                                                ) : (
                                                    entriesCarpeta.map((child, childIdx) =>
                                                        renderEntryRow(child, childIdx + 1)
                                                    )
                                                )}
                                            </div>
                                        )}
                                    </div>
                                )
                            })}
                        </div>
                    )}
                </div>
            </div>

            {/* Modal para personalizar los banners laterales */}
            <LateralBannerModal
                abierto={lateralesAbierto}
                onCerrar={() => setLateralesAbierto(false)}
                config={lateralConfig}
                onGuardar={handleGuardarLaterales}
            />

            <ImportarYomiDialog
                abierto={importYomiOpen}
                onCerrar={() => setImportYomiOpen(false)}
                onImported={(res) => {
                    setSyncMessage(res.message)
                    loadList()
                }}
            />

            <RecomendarDialog
                paquete={paqueteRecomendar}
                carpetas={carpetas}
                onCerrar={() => setPaqueteRecomendar(null)}
            />

            {/* Lector web integrado */}
            {readerEntry && (
                <MangaReaderModal
                    open={Boolean(readerEntry)}
                    onClose={() => setReaderEntry(null)}
                    mangaTitle={readerEntry.manga.title}
                    mangaAltTitle={readerEntry.manga.title_english || undefined}
                    isNovel={isNovel}
                    currentChapterRead={readerEntry.chapters_read || 0}
                    totalChapters={readerEntry.manga.chapters ?? null}
                    accentColor={acento}
                    onChapterProgress={async (chapNum) => {
                        const cleanCh = Math.max(1, Math.floor(chapNum))
                        const finished = Boolean(
                            readerEntry.manga.chapters && cleanCh >= readerEntry.manga.chapters
                        )
                        const nextStatus: EstadoListaManga =
                            readerEntry.status === 'leido'
                                ? 'leido'
                                : finished
                                  ? 'leido'
                                  : 'leyendo'
                        await patchEntry(readerEntry, {
                            chapters_read: Math.max(readerEntry.chapters_read || 0, cleanCh),
                            status: nextStatus,
                        })
                    }}
                />
            )}
        </section>
    )
}
