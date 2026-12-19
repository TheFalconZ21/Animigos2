import { useEffect, useState } from 'react'
import { Folder, ListFilter, Send, Share2 } from 'lucide-react'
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
    titulo: string     // "Frieren", "Saga Steins;Gate" o "Selección filtrada"
    criterio: string   // Texto que explica de dónde salió el paquete
    filas: FilaLista[]
    mediaKind?: MediaKind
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
            ancho={600}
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
    const [destinatario, setDestinatario] = useState('')
    const [mensaje, setMensaje] = useState('')
    const [amigos, setAmigos] = useState<FriendUser[]>([])
    const [enviando, setEnviando] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [enviado, setEnviado] = useState(false)
    const [modoEnvio, setModoEnvio] = useState<'amigo' | 'tablon'>(
        paquete.filas.length > 1 ? 'tablon' : 'amigo'
    )

    const mediaKind: MediaKind = paquete.mediaKind || 'anime'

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

    useEffect(() => {
        onDirtyChange(!enviado && Boolean(mensaje.trim() || destinatario.trim()))
    }, [mensaje, destinatario, enviado, onDirtyChange])

    const grupos = carpetas
        .map((c) => ({ carpeta: c, filas: paquete.filas.filter((f) => f.carpetaId === c.id) }))
        .filter((g) => g.filas.length > 0)
    const sueltos = paquete.filas.filter((f) => !grupos.some((g) => g.carpeta.id === f.carpetaId))

    const autor: AutorActividad = {
        id: String(user?.id ?? 'invitado'),
        nombre: user?.display_name || user?.username || 'Tú',
        usuario: user?.username ?? 'invitado',
        avatarUrl: user?.avatar_url || '',
    }

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        if (paquete.filas.length === 0 || enviando) return
        setEnviando(true)
        setError(null)
        try {
            if (modoEnvio === 'tablon' || paquete.filas.length > 1) {
                await publicarColeccion(autor, {
                    titulo: paquete.titulo,
                    descripcion: mensaje.trim() || paquete.criterio,
                    mediaKind,
                    items: paquete.filas.map((f) => ({
                        malId: mediaKind === 'anime' ? f.malId : undefined,
                        anilistId: mediaKind !== 'anime' ? f.malId : undefined,
                        mediaId: f.malId,
                        titulo: f.anime.title,
                        imagenUrl: f.anime.imageUrl,
                        mediaKind,
                    })),
                })
            } else {
                const f = paquete.filas[0]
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
                    {modoEnvio === 'tablon' || paquete.filas.length > 1
                        ? '¡Colección publicada en El Tablón!'
                        : '¡Recomendación enviada!'}
                </h2>
                <p className="mb-4">
                    {modoEnvio === 'tablon' || paquete.filas.length > 1
                        ? `Tus amigos ya pueden explorar e importar “${paquete.titulo}” (${paquete.filas.length} obras) a su propia Mi Lista.`
                        : `Se compartió tu recomendación${destinatario ? ` con @${destinatario}` : ' en El Tablón'}.`}
                </p>
                <button type="button" className="ml-btn" onClick={onCerrar}>Listo</button>
            </div>
        )
    }

    const labelObra = mediaKind === 'novel' ? 'novela' : mediaKind === 'manga' ? 'manga' : 'anime'

    return (
        <form onSubmit={handleSubmit}>
            <div className="ml-dialog-cuerpo d-flex flex-column gap-3">
                <div>
                    <span className="ml-eyebrow">Compartir en El Tablón</span>
                    <h2 className="h3 mt-1 mb-1 pe-5">{paquete.titulo}</h2>
                    <p className="small mb-0 d-flex align-items-center gap-2">
                        <ListFilter size={14} /> {paquete.criterio}
                    </p>
                </div>

                {paquete.filas.length === 1 && (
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
                    <div className="d-flex justify-content-between align-items-baseline">
                        <span className="ml-label">Qué se comparte</span>
                        <span className="small">
                            {paquete.filas.length} {paquete.filas.length === 1 ? labelObra : `${labelObra}s`}
                            {grupos.length > 0 && ` · ${grupos.length} ${grupos.length === 1 ? 'carpeta' : 'carpetas'}`}
                        </span>
                    </div>
                    <div className="ml-paquete">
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
                    </div>
                </div>

                <div className="row g-3">
                    {modoEnvio === 'amigo' && paquete.filas.length === 1 && (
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
                    <div className={modoEnvio === 'amigo' && paquete.filas.length === 1 ? 'col-12 col-sm-7' : 'col-12'}>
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
                <button type="submit" className="ml-btn ml-btn-acento" disabled={paquete.filas.length === 0 || enviando}>
                    {modoEnvio === 'tablon' || paquete.filas.length > 1 ? <Share2 size={15} /> : <Send size={15} />}
                    {enviando
                        ? 'Compartiendo…'
                        : modoEnvio === 'tablon' || paquete.filas.length > 1
                          ? 'Publicar colección'
                          : 'Enviar recomendación'}
                </button>
            </footer>
        </form>
    )
}
