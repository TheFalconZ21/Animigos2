import { useEffect, useMemo, useState } from 'react'
import { Check, CheckSquare, Folder, ListFilter, Search, Send, Share2, Square } from 'lucide-react'
import { alFallarPoster, type Carpeta, type FilaLista } from './mi-lista-data'
import { Dialogo } from './piezas'
import { fetchFriends, type FriendUser } from '../../services/friendsApi'
import { useAuth } from '../../context/AuthContext'
import {
    publicarColeccion,
    publicarRecomendacion,
    type AutorActividad,
    type MediaKind,
} from '../../services/feedApi'

export interface Paquete {
    titulo: string     // "Frieren", "Saga Steins;Gate" o "Recomendar animes"
    criterio: string   // Texto que explica de dónde salió el paquete
    filas: FilaLista[]
    mediaKind?: MediaKind
    seleccionable?: boolean // Si true, permite marcar/desmarcar qué obras recomendar (parte en 0)
}

export function RecomendarDialog({
    paquete,
    carpetas,
    onCerrar,
}: {
    paquete: Paquete | null
    carpetas: Carpeta[]
    onCerrar: () => void
}) {
    const [dirty, setDirty] = useState(false)
    return (
        <Dialogo
            abierto={paquete !== null}
            onCerrar={() => {
                setDirty(false)
                onCerrar()
            }}
            etiqueta="Recomendar o compartir colección"
            ancho={620}
            tieneCambiosSinGuardar={dirty}
        >
            {paquete && (
                <Contenido
                    paquete={paquete}
                    carpetas={carpetas}
                    onCerrar={() => {
                        setDirty(false)
                        onCerrar()
                    }}
                    onDirtyChange={setDirty}
                />
            )}
        </Dialogo>
    )
}

function Contenido({
    paquete,
    carpetas,
    onCerrar,
    onDirtyChange,
}: {
    paquete: Paquete
    carpetas: Carpeta[]
    onCerrar: () => void
    onDirtyChange: (d: boolean) => void
}) {
    const { user } = useAuth()
    const esSeleccionable = Boolean(paquete.seleccionable)
    const [seleccionadosIds, setSeleccionadosIds] = useState<Set<number>>(() =>
        esSeleccionable ? new Set<number>() : new Set(paquete.filas.map((f) => f.malId))
    )
    const [busquedaInterna, setBusquedaInterna] = useState('')
    const [tituloPersonalizado, setTituloPersonalizado] = useState(
        esSeleccionable ? '' : paquete.titulo
    )
    const [destinatario, setDestinatario] = useState('')
    const [mensaje, setMensaje] = useState('')
    const [amigos, setAmigos] = useState<FriendUser[]>([])
    const [enviando, setEnviando] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [enviado, setEnviado] = useState(false)
    const [modoEnvio, setModoEnvio] = useState<'amigo' | 'tablon'>(
        !esSeleccionable && paquete.filas.length > 1 ? 'tablon' : 'amigo'
    )

    const mediaKind: MediaKind = paquete.mediaKind || 'anime'
    const labelObra = mediaKind === 'novel' ? 'novela' : mediaKind === 'manga' ? 'manga' : 'anime'

    useEffect(() => {
        let active = true
        fetchFriends()
            .then((list) => {
                if (active) setAmigos(list)
            })
            .catch(() => {
                if (active) setAmigos([])
            })
        return () => {
            active = false
        }
    }, [])

    const filasFiltradas = useMemo(() => {
        const q = busquedaInterna.trim().toLowerCase()
        if (!q) return paquete.filas
        return paquete.filas.filter((f) => {
            const carpetaNombre = carpetas.find((c) => c.id === f.carpetaId)?.nombre ?? ''
            return (
                f.anime.title.toLowerCase().includes(q) ||
                (f.anime.titleJapanese || '').toLowerCase().includes(q) ||
                carpetaNombre.toLowerCase().includes(q)
            )
        })
    }, [paquete.filas, carpetas, busquedaInterna])

    const filasElegidas = useMemo(
        () =>
            esSeleccionable
                ? paquete.filas.filter((f) => seleccionadosIds.has(f.malId))
                : paquete.filas,
        [esSeleccionable, paquete.filas, seleccionadosIds]
    )

    const todosVisiblesMarcados =
        filasFiltradas.length > 0 && filasFiltradas.every((f) => seleccionadosIds.has(f.malId))

    const toggleItem = (malId: number) => {
        setSeleccionadosIds((prev) => {
            const next = new Set(prev)
            if (next.has(malId)) next.delete(malId)
            else next.add(malId)
            return next
        })
    }

    const toggleTodos = () => {
        setSeleccionadosIds((prev) => {
            const next = new Set(prev)
            if (todosVisiblesMarcados) {
                for (const f of filasFiltradas) next.delete(f.malId)
            } else {
                for (const f of filasFiltradas) next.add(f.malId)
            }
            return next
        })
    }

    useEffect(() => {
        const hasChanges =
            Boolean(mensaje.trim() || destinatario.trim() || tituloPersonalizado.trim()) ||
            (esSeleccionable && seleccionadosIds.size > 0)
        onDirtyChange(!enviado && hasChanges)
    }, [mensaje, destinatario, tituloPersonalizado, esSeleccionable, seleccionadosIds, enviado, onDirtyChange])

    const grupos = carpetas
        .map((c) => ({ carpeta: c, filas: paquete.filas.filter((f) => f.carpetaId === c.id) }))
        .filter((g) => g.filas.length > 0)
    const sueltos = paquete.filas.filter((f) => !grupos.some((g) => g.carpeta.id === f.carpetaId))

    const carpetaPorId = useMemo(() => new Map(carpetas.map((c) => [c.id, c.nombre])), [carpetas])

    const autor: AutorActividad = {
        id: String(user?.id ?? 'invitado'),
        nombre: user?.display_name || user?.username || 'Tú',
        usuario: user?.username ?? 'invitado',
        avatarUrl: user?.avatar_url || '',
    }

    const esEnvioMultiple = filasElegidas.length > 1 || (!esSeleccionable && modoEnvio === 'tablon')
    const tituloFinal =
        tituloPersonalizado.trim() ||
        (filasElegidas.length === 1
            ? filasElegidas[0].anime.title
            : esSeleccionable
              ? `Recomendación de ${filasElegidas.length} ${labelObra}s`
              : paquete.titulo)

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        if (filasElegidas.length === 0 || enviando) return
        setEnviando(true)
        setError(null)
        try {
            if (esEnvioMultiple || (filasElegidas.length === 1 && modoEnvio === 'tablon')) {
                await publicarColeccion(autor, {
                    titulo: tituloFinal,
                    descripcion:
                        mensaje.trim() ||
                        (esSeleccionable
                            ? `Te recomiendo estos ${filasElegidas.length} ${labelObra}s de mi lista`
                            : paquete.criterio),
                    mediaKind,
                    destinatarioId: destinatario.trim() || null,
                    items: filasElegidas.map((f) => ({
                        malId: mediaKind === 'anime' ? f.malId : undefined,
                        anilistId: mediaKind !== 'anime' ? f.malId : undefined,
                        mediaId: f.malId,
                        titulo: f.anime.title,
                        imagenUrl: f.anime.imageUrl,
                        mediaKind,
                    })),
                })
            } else {
                const f = filasElegidas[0]
                const isMangaOrNovel = mediaKind !== 'anime'
                await publicarRecomendacion(autor, {
                    anime: {
                        malId: f.malId,
                        anilistId: isMangaOrNovel ? f.malId : undefined,
                        titulo: f.anime.title,
                        imagenUrl: f.anime.imageUrl,
                        nota: f.nota ?? (Number(f.anime.score) || null),
                        generos: f.anime.genres ?? [],
                        mediaKind,
                    },
                    manga: isMangaOrNovel
                        ? {
                              anilistId: f.malId,
                              titulo: f.anime.title,
                              imagenUrl: f.anime.imageUrl,
                              nota: f.nota ?? (Number(f.anime.score) || null),
                              generos: f.anime.genres ?? [],
                              mediaKind: mediaKind === 'novel' ? 'novel' : 'manga',
                          }
                        : undefined,
                    nota: mensaje.trim() || `Te recomiendo ${f.anime.title}`,
                    destinatarioId: destinatario.trim() || null,
                })
            }
            setEnviado(true)
        } catch (err) {
            setError(err instanceof Error ? err.message : 'No se pudo compartir en El Tablón.')
        } finally {
            setEnviando(false)
        }
    }

    if (enviado) {
        return (
            <div className="ml-enviado">
                <div className="ml-sello lleno" lang="ja">済</div>
                <h2 className="h4 mb-1">
                    {filasElegidas.length > 1 || modoEnvio === 'tablon'
                        ? '¡Recomendación publicada!'
                        : '¡Recomendación enviada!'}
                </h2>
                <p className="mb-4">
                    {filasElegidas.length > 1 || modoEnvio === 'tablon'
                        ? `Se compartió “${tituloFinal}” (${filasElegidas.length} ${labelObra}s)${destinatario ? ` con @${destinatario}` : ' en El Tablón'}.`
                        : `Se compartió tu recomendación${destinatario ? ` con @${destinatario}` : ' en El Tablón'}.`}
                </p>
                <button type="button" className="ml-btn" onClick={onCerrar}>Listo</button>
            </div>
        )
    }

    return (
        <form onSubmit={handleSubmit}>
            <div className="ml-dialog-cuerpo d-flex flex-column gap-3">
                <div>
                    <span className="ml-eyebrow">
                        {esSeleccionable ? 'Acceso rápido · Recomendar' : 'Compartir en El Tablón'}
                    </span>
                    <h2 className="h3 mt-1 mb-1 pe-5">{paquete.titulo}</h2>
                    <p className="small mb-0 d-flex align-items-center gap-2 text-secondary">
                        <ListFilter size={14} /> {paquete.criterio}
                    </p>
                </div>

                {!esSeleccionable && paquete.filas.length === 1 && (
                    <div className="ml-segmentado" role="group" aria-label="Modo de envío">
                        <button type="button" aria-pressed={modoEnvio === 'amigo'} onClick={() => setModoEnvio('amigo')}>
                            <Send size={13} /> Recomendar
                        </button>
                        <button type="button" aria-pressed={modoEnvio === 'tablon'} onClick={() => setModoEnvio('tablon')}>
                            <Share2 size={13} /> Publicar como colección
                        </button>
                    </div>
                )}

                <div>
                    <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-2">
                        <span className="ml-label mb-0">
                            {esSeleccionable
                                ? `Elige qué ${labelObra}s recomendar`
                                : 'Qué se comparte'}
                        </span>
                        <div className="d-flex align-items-center gap-2">
                            <span className="small text-secondary">
                                {esSeleccionable ? (
                                    <>
                                        <strong className="text-white">{filasElegidas.length}</strong> de {paquete.filas.length} seleccionados
                                    </>
                                ) : (
                                    <>
                                        {paquete.filas.length} {paquete.filas.length === 1 ? labelObra : `${labelObra}s`}
                                        {grupos.length > 0 && ` · ${grupos.length} ${grupos.length === 1 ? 'carpeta' : 'carpetas'}`}
                                    </>
                                )}
                            </span>
                            {esSeleccionable && filasFiltradas.length > 0 && (
                                <button
                                    type="button"
                                    className="ml-paquete-select-all"
                                    onClick={toggleTodos}
                                >
                                    {todosVisiblesMarcados ? (
                                        <>
                                            <Square size={13} /> Deseleccionar todos
                                        </>
                                    ) : (
                                        <>
                                            <CheckSquare size={13} /> Seleccionar todos
                                        </>
                                    )}
                                </button>
                            )}
                        </div>
                    </div>

                    {esSeleccionable && (
                        <div className="ml-paquete-search mb-2">
                            <Search size={14} />
                            <input
                                type="text"
                                className="ml-input w-100"
                                placeholder={`Buscar entre tus ${paquete.filas.length} ${labelObra}s...`}
                                value={busquedaInterna}
                                onChange={(e) => setBusquedaInterna(e.target.value)}
                            />
                        </div>
                    )}

                    <div className="ml-paquete">
                        {esSeleccionable ? (
                            filasFiltradas.length === 0 ? (
                                <div className="p-3 text-center small text-secondary">
                                    No se encontraron coincidencias con “{busquedaInterna}”.
                                </div>
                            ) : (
                                filasFiltradas.map((f) => {
                                    const checked = seleccionadosIds.has(f.malId)
                                    const nombreCarpeta = f.carpetaId ? carpetaPorId.get(f.carpetaId) : null
                                    return (
                                        <button
                                            key={f.malId}
                                            type="button"
                                            className={`ml-paquete-item ml-paquete-selectable ${checked ? 'is-selected' : ''}`}
                                            onClick={() => toggleItem(f.malId)}
                                            aria-pressed={checked}
                                        >
                                            <span className={`ml-paquete-check ${checked ? 'is-checked' : ''}`} aria-hidden="true">
                                                {checked && <Check size={12} strokeWidth={3} />}
                                            </span>
                                            <img src={f.anime.imageUrl} alt="" onError={alFallarPoster} />
                                            <div className="text-start flex-grow-1" style={{ minWidth: 0 }}>
                                                <div className="fw-semibold text-truncate">{f.anime.title}</div>
                                                <div className="small text-secondary d-flex align-items-center gap-2 flex-wrap">
                                                    <span>{f.nota !== null ? `★ ${f.nota}/10` : 'Sin nota'}</span>
                                                    {nombreCarpeta && (
                                                        <span className="ml-paquete-folder-pill">
                                                            <Folder size={10} /> {nombreCarpeta}
                                                        </span>
                                                    )}
                                                </div>
                                            </div>
                                        </button>
                                    )
                                })
                            )
                        ) : (
                            <>
                                {grupos.map(({ carpeta, filas }) => (
                                    <div key={carpeta.id} className="ml-paquete-item ml-paquete-carpeta">
                                        <Folder size={18} color="#c4b5fd" />
                                        <div style={{ minWidth: 0 }}>
                                            <div className="fw-semibold">{carpeta.nombre}</div>
                                            <div className="small text-secondary text-truncate">{filas.map((f) => f.anime.title).join(' · ')}</div>
                                        </div>
                                    </div>
                                ))}
                                {sueltos.map((f) => (
                                    <div key={f.malId} className="ml-paquete-item">
                                        <img src={f.anime.imageUrl} alt="" onError={alFallarPoster} />
                                        <div style={{ minWidth: 0 }}>
                                            <div className="fw-semibold text-truncate">{f.anime.title}</div>
                                            <div className="small text-secondary">
                                                {f.nota !== null ? `Tu nota: ${f.nota}` : 'Sin nota'}
                                            </div>
                                        </div>
                                    </div>
                                ))}
                            </>
                        )}
                    </div>
                </div>

                {esSeleccionable && filasElegidas.length > 1 && (
                    <div>
                        <label className="ml-label" htmlFor="ml-titulo-rec">Título de la recomendación (opcional)</label>
                        <input
                            id="ml-titulo-rec"
                            className="ml-input w-100"
                            placeholder={`Ej. Mis ${filasElegidas.length} ${labelObra}s recomendados`}
                            value={tituloPersonalizado}
                            onChange={(e) => setTituloPersonalizado(e.target.value)}
                        />
                    </div>
                )}

                <div className="row g-3">
                    {(esSeleccionable || (modoEnvio === 'amigo' && paquete.filas.length === 1)) && (
                        <div className="col-12 col-sm-5">
                            <label className="ml-label" htmlFor="ml-destinatario">Para</label>
                            <select
                                id="ml-destinatario"
                                className="ml-select w-100"
                                value={destinatario}
                                onChange={(e) => setDestinatario(e.target.value)}
                            >
                                <option value="">Todos mis amigos</option>
                                {amigos.map((f) => (
                                    <option key={f.id} value={f.username}>
                                        {f.display_name} (@{f.username})
                                    </option>
                                ))}
                            </select>
                        </div>
                    )}
                    <div className={esSeleccionable || (modoEnvio === 'amigo' && paquete.filas.length === 1) ? 'col-12 col-sm-7' : 'col-12'}>
                        <label className="ml-label" htmlFor="ml-mensaje">Nota personal (opcional)</label>
                        <input
                            id="ml-mensaje"
                            className="ml-input w-100"
                            placeholder="“Imprescindibles si te gusta este género…”"
                            value={mensaje}
                            onChange={(e) => setMensaje(e.target.value)}
                        />
                    </div>
                </div>

                {error && <p className="small text-danger mb-0" role="alert">{error}</p>}
            </div>

            <footer className="ml-dialog-pie">
                <button type="button" className="ml-btn ml-btn-fantasma" onClick={onCerrar} disabled={enviando}>Cancelar</button>
                <button type="submit" className="ml-btn ml-btn-acento" disabled={filasElegidas.length === 0 || enviando}>
                    {filasElegidas.length > 1 || (!esSeleccionable && modoEnvio === 'tablon') ? (
                        <Share2 size={15} />
                    ) : (
                        <Send size={15} />
                    )}
                    {enviando
                        ? 'Compartiendo…'
                        : filasElegidas.length === 0
                          ? `Selecciona al menos 1 ${labelObra}`
                          : filasElegidas.length > 1
                            ? `Recomendar ${filasElegidas.length} ${labelObra}s`
                            : modoEnvio === 'tablon' && !esSeleccionable
                              ? 'Publicar colección'
                              : 'Enviar recomendación'}
                </button>
            </footer>
        </form>
    )
}
