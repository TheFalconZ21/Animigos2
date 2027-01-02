import { useState } from 'react'
import { navigate, handleSpaLinkClick } from '../../utils/navigation'
import { Compass, Ellipsis, Folder, FolderInput, Heart, MessageSquare, Send, Trash2, X, Play, ExternalLink } from 'lucide-react'
import { ESTADOS, medioDe, type Carpeta, type EntradaLista, type EstadoLista, type FilaLista, alFallarPoster } from './mi-lista-data'
import { Menu, SelloNota } from './piezas'
import { useAssociatedLinks } from '../../hooks/useAssociatedLinks'

interface Props {
    fila: FilaLista
    posicion: number
    carpetas: Carpeta[]
    isSelected?: boolean
    onHover?: (hovered: boolean) => void
    onSelect?: () => void
    onActualizar: (cambios: Partial<EntradaLista>) => void
    onQuitar: () => void
    onVerDetalle: () => void
    onRecomendar: () => void
}

export function AnimeFila({
    fila,
    posicion,
    carpetas,
    isSelected = false,
    onHover,
    onSelect,
    onActualizar,
    onQuitar,
    onVerDetalle,
    onRecomendar,
}: Props) {
    const { anime } = fila
    const animeHref = `/anime/${fila.malId || anime.malId}`
    const { openAnimeLink, isEnabled: isLinksEnabled } = useAssociatedLinks()
    const [editandoComentario, setEditandoComentario] = useState(false)
    const [textoComentario, setTextoComentario] = useState(fila.comentario || '')
    const carpeta = carpetas.find((c) => c.id === fila.carpetaId)

    const cambiarEstado = (estado: EstadoLista) => {
        // Al marcar como visto, completar solo si conocemos los episodios reales del anime
        if (estado === 'visto') {
            const targetEps = anime.episodes && anime.episodes > 0 ? anime.episodes : Math.max(1, fila.episodiosVistos || 1)
            onActualizar({ estado, episodiosVistos: targetEps })
        } else {
            onActualizar({ estado })
        }
    }

    const sumarEpisodio = () => {
        const next = (fila.episodiosVistos || 0) + 1
        const maxEps = anime.episodes && anime.episodes > 0 ? anime.episodes : 1500
        const capped = Math.min(maxEps, next)
        const termino = Boolean(anime.episodes && anime.episodes > 0 && capped >= anime.episodes)
        onActualizar({
            episodiosVistos: capped,
            estado: termino ? 'visto' : fila.estado === 'pendiente' ? 'viendo' : fila.estado,
        })
    }

    const guardarComentario = () => {
        const comentarioLimpio = textoComentario.trim()
        onActualizar({ comentario: comentarioLimpio })
        setEditandoComentario(false)
    }

    const cancelarEdicionComentario = () => {
        setTextoComentario(fila.comentario || '')
        setEditandoComentario(false)
    }

    const eliminarComentario = () => {
        onActualizar({ comentario: '' })
        setTextoComentario('')
        setEditandoComentario(false)
    }

    return (
        <article
            className={`ml-fila ${isSelected ? 'is-selected' : ''}`}
            onMouseEnter={() => onHover?.(true)}
            onMouseLeave={() => onHover?.(false)}
            onClick={(e) => {
                const target = e.target as HTMLElement
                if (target.closest('button, select, input, textarea, a, .ml-menu, .ml-sello')) {
                    return
                }
                onSelect?.()
            }}
        >
            <span className="ml-posicion">{String(posicion).padStart(2, '0')}</span>

            <a
                href={animeHref}
                className="ml-poster-btn text-decoration-none d-block"
                onClick={(e) => handleSpaLinkClick(e, onVerDetalle)}
                aria-label={`Ver ficha de ${anime.title}`}
            >
                <img className="ml-poster" src={anime.imageUrl} alt="" loading="lazy" onError={alFallarPoster} />
                {fila.favorito && (
                    <span className="ml-marcapaginas" title="Favorito">
                        <Heart size={10} fill="currentColor" />
                    </span>
                )}
            </a>

            <div className="ml-fila-info" style={{ minWidth: 0 }}>
                <div className="d-flex flex-wrap align-items-center gap-2 mb-1">
                    <select
                        className={`ml-select ml-estado ml-estado-${fila.estado}`}
                        value={fila.estado}
                        onChange={(e) => cambiarEstado(e.target.value as EstadoLista)}
                        aria-label="Estado"
                    >
                        {ESTADOS.map((e) => (
                            <option key={e.id} value={e.id}>{e.label}</option>
                        ))}
                    </select>
                    {/* Solo mientras lo está viendo: en qué episodio va y +1 */}
                    {fila.estado === 'viendo' && (
                        <span className="ml-ep-actual">
                            Ep {fila.episodiosVistos}/{anime.episodes || '?'}
                            <button
                                type="button"
                                className="ml-mas-ep"
                                onClick={sumarEpisodio}
                                disabled={Boolean(anime.episodes && fila.episodiosVistos >= anime.episodes)}
                                title="Marcar un episodio más"
                            >
                                +1
                            </button>
                        </span>
                    )}

                    {isLinksEnabled && (
                        <button
                            type="button"
                            className="ml-btn-ver-fila"
                            onClick={(e) => openAnimeLink({ title: anime.title, titleEnglish: anime.titleEnglish }, e)}
                            title={`Abrir enlace asociado a ${anime.title}`}
                        >
                            <Play size={10} fill="currentColor" />
                            <span>Ver</span>
                        </button>
                    )}
                </div>

                <a
                    href={animeHref}
                    className="ml-fila-titulo text-decoration-none d-inline-block"
                    onClick={(e) => handleSpaLinkClick(e, onVerDetalle)}
                >
                    {anime.title}
                </a>

                <div className="ml-meta">
                    <span>{medioDe(anime)}</span>
                    <span className="ml-meta-sep ml-meta-studio" />
                    <span className="ml-meta-studio">{anime.studio}</span>
                    <span className="ml-meta-sep" />
                    <span>{anime.year}</span>
                    <span className="ml-meta-sep" />
                    <span>★ {anime.score} MAL</span>
                </div>

                {carpeta && (
                    <div className="d-flex flex-wrap align-items-center gap-1 mt-2">
                        <span className="ml-tag ml-tag-carpeta">
                            <Folder size={11} /> {carpeta.nombre}
                        </span>
                    </div>
                )}

                {editandoComentario ? (
                    <div className="ml-comentario-edicion">
                        <textarea
                            autoFocus
                            className="ml-comentario-textarea"
                            placeholder="Escribe tu comentario o nota sobre este anime..."
                            value={textoComentario}
                            onChange={(e) => setTextoComentario(e.target.value)}
                            maxLength={500}
                            rows={2}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                                    guardarComentario()
                                } else if (e.key === 'Escape') {
                                    cancelarEdicionComentario()
                                }
                            }}
                        />
                        <div className="d-flex align-items-center gap-2 mt-1">
                            <button
                                type="button"
                                className="ml-btn ml-btn-acento ml-btn-sm"
                                onClick={guardarComentario}
                            >
                                Guardar comentario
                            </button>
                            <button
                                type="button"
                                className="ml-btn ml-btn-sm"
                                onClick={cancelarEdicionComentario}
                            >
                                Cancelar
                            </button>
                            {fila.comentario && (
                                <button
                                    type="button"
                                    className="ml-btn ml-btn-sm text-danger ms-auto"
                                    onClick={eliminarComentario}
                                >
                                    Eliminar comentario
                                </button>
                            )}
                        </div>
                    </div>
                ) : (
                    fila.comentario && <p className="ml-comentario">“{fila.comentario}”</p>
                )}
            </div>

            <SelloNota nota={fila.nota} onCambiar={(nota) => onActualizar({ nota })} />

            <Menu etiqueta={`Acciones para ${anime.title}`} boton={<Ellipsis size={18} />}>
                {(cerrar) => (
                    <>
                        <button
                            type="button"
                            className="ml-menu-item"
                            onClick={() => {
                                setTextoComentario(fila.comentario || '')
                                setEditandoComentario(true)
                                cerrar()
                            }}
                        >
                            <MessageSquare size={15} /> {fila.comentario ? 'Editar comentario' : 'Dejar comentario'}
                        </button>
                        <button type="button" className="ml-menu-item" onClick={() => { onActualizar({ favorito: !fila.favorito }); cerrar() }}>
                            <Heart size={15} /> {fila.favorito ? 'Quitar de favoritos' : 'Marcar como favorito'}
                        </button>
                        <button type="button" className="ml-menu-item" onClick={() => { onRecomendar(); cerrar() }}>
                            <Send size={15} /> Recomendar a un amigo
                        </button>
                        <a
                            href={animeHref}
                            className="ml-menu-item text-decoration-none"
                            onClick={(e) =>
                                handleSpaLinkClick(e, () => {
                                    navigate(animeHref)
                                    cerrar()
                                })
                            }
                        >
                            <Compass size={15} /> Ficha del anime
                        </a>
                        {isLinksEnabled && (
                            <button
                                type="button"
                                className="ml-menu-item"
                                onClick={() => {
                                    openAnimeLink({ title: anime.title, titleEnglish: anime.titleEnglish })
                                    cerrar()
                                }}
                            >
                                <ExternalLink size={15} /> Ver en enlace asociado
                            </button>
                        )}

                        <div className="ml-menu-sep" />
                        <div className="ml-menu-titulo">Mover a carpeta</div>
                        {carpetas.map((c) => (
                            <button
                                key={c.id}
                                type="button"
                                className={`ml-menu-item ${c.id === fila.carpetaId ? 'actual' : ''}`}
                                onClick={() => { onActualizar({ carpetaId: c.id }); cerrar() }}
                            >
                                <FolderInput size={15} /> {c.nombre}
                            </button>
                        ))}
                        {fila.carpetaId && (
                            <button type="button" className="ml-menu-item" onClick={() => { onActualizar({ carpetaId: undefined }); cerrar() }}>
                                <X size={15} /> Sacar de la carpeta
                            </button>
                        )}

                        <div className="ml-menu-sep" />
                        <button type="button" className="ml-menu-item ml-peligro" onClick={() => { onQuitar(); cerrar() }}>
                            <Trash2 size={15} /> Quitar de Mi Lista
                        </button>
                    </>
                )}
            </Menu>
        </article>
    )
}
