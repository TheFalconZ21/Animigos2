import { useState } from 'react'
import {
    BookOpen,
    Compass,
    Ellipsis,
    Folder,
    FolderInput,
    Heart,
    MessageSquare,
    Send,
    Tag,
    Trash2,
    X,
} from 'lucide-react'
import {
    ESTADOS_MANGA,
    type ApiUserMangaEntry,
    type EstadoMangaLista,
    type UpdateMangaPayload,
} from '../../services/mangaListApi'
import { navigate } from '../../utils/navigation'
import { alFallarPoster, type Carpeta } from './mi-lista-data'
import { Menu, SelloNota } from './piezas'

interface MangaFilaProps {
    entry: ApiUserMangaEntry
    posicion: number
    carpetas: Carpeta[]
    isSelected?: boolean
    onHover?: (hovered: boolean) => void
    onSelect?: () => void
    onActualizar: (cambios: UpdateMangaPayload) => void
    onQuitar: () => void
    onVerDetalle: () => void
    onAbrirVisor: () => void
    onRecomendar: () => void
}

export function MangaFila({
    entry,
    posicion,
    carpetas,
    isSelected = false,
    onHover,
    onSelect,
    onActualizar,
    onQuitar,
    onVerDetalle,
    onAbrirVisor,
    onRecomendar,
}: MangaFilaProps) {
    const { manga } = entry
    const [agregandoTag, setAgregandoTag] = useState(false)
    const [nuevoTag, setNuevoTag] = useState('')
    const [editandoComentario, setEditandoComentario] = useState(false)
    const [textoComentario, setTextoComentario] = useState(entry.notes || '')
    const carpeta = carpetas.find((c) => c.id === entry.folder_id)

    const cambiarEstado = (status: EstadoMangaLista) => {
        const updates: UpdateMangaPayload = { status }
        if (status === 'leido') {
            if (manga.chapters) updates.chapters_read = manga.chapters
            if (manga.volumes) updates.volumes_read = manga.volumes
        }
        onActualizar(updates)
    }

    const sumarCapitulo = () => {
        const maxCh = manga.chapters || 99999
        const next = Math.min(maxCh, (entry.chapters_read || 0) + 1)
        const termino = Boolean(manga.chapters && next >= manga.chapters)
        onActualizar({
            chapters_read: next,
            status: termino ? 'leido' : entry.status === 'pendiente' ? 'leyendo' : entry.status,
        })
    }

    const guardarComentario = () => {
        onActualizar({ notes: textoComentario.trim() })
        setEditandoComentario(false)
    }

    const guardarTag = () => {
        const tag = nuevoTag.trim().toLowerCase().replace(/^#/, '').replace(/\s+/g, '-')
        const currentTags = entry.tags || []
        if (tag && !currentTags.includes(tag)) {
            onActualizar({ tags: [...currentTags, tag] })
        }
        setNuevoTag('')
        setAgregandoTag(false)
    }

    const authorOrFormat = manga.authors_data?.[0]?.name || manga.subtype_display || 'Manga'
    const numScore = manga.score ? Number(manga.score).toFixed(2) : 'S/C'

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

            <button
                type="button"
                className="ml-poster-btn"
                onClick={onVerDetalle}
                aria-label={`Ver detalle de ${manga.title}`}
            >
                <img
                    className="ml-poster"
                    src={manga.image_url}
                    alt=""
                    loading="lazy"
                    onError={alFallarPoster}
                />
                {entry.is_favorite && (
                    <span className="ml-marcapaginas" title="Favorito">
                        <Heart size={10} fill="currentColor" />
                    </span>
                )}
            </button>

            <div className="ml-fila-info" style={{ minWidth: 0 }}>
                <div className="d-flex flex-wrap align-items-center gap-2 mb-1">
                    <select
                        className={`ml-select ml-estado ml-estado-${entry.status}`}
                        value={entry.status}
                        onChange={(e) => cambiarEstado(e.target.value as EstadoMangaLista)}
                        aria-label="Estado de lectura"
                    >
                        {ESTADOS_MANGA.map((st) => (
                            <option key={st.id} value={st.id}>
                                {st.label}
                            </option>
                        ))}
                    </select>

                    {(entry.status === 'leyendo' || entry.status === 'pausado' || entry.chapters_read > 0) && (
                        <span className="ml-ep-actual">
                            Cap {entry.chapters_read}/{manga.chapters || '?'}
                            <button
                                type="button"
                                className="ml-mas-ep"
                                onClick={sumarCapitulo}
                                disabled={Boolean(manga.chapters && entry.chapters_read >= manga.chapters)}
                                title="Marcar un capítulo más leído"
                            >
                                +1
                            </button>
                        </span>
                    )}

                    {entry.volumes_read > 0 && (
                        <span className="small text-secondary font-mono" style={{ fontSize: '0.73rem' }}>
                            Tomo {entry.volumes_read}
                            {manga.volumes ? `/${manga.volumes}` : ''}
                        </span>
                    )}

                    <button
                        type="button"
                        className="ml-btn-ver-fila"
                        onClick={onAbrirVisor}
                        title={`Abrir visor ligero para ${manga.title}`}
                    >
                        <BookOpen size={10} />
                        <span>Leer</span>
                    </button>
                </div>

                <button type="button" className="ml-fila-titulo" onClick={onVerDetalle}>
                    {manga.title}
                </button>

                <div className="ml-meta">
                    <span>{manga.subtype_display || 'Manga'}</span>
                    <span className="ml-meta-sep" />
                    <span>{authorOrFormat}</span>
                    {manga.start_year && (
                        <>
                            <span className="ml-meta-sep" />
                            <span>{manga.start_year}</span>
                        </>
                    )}
                    <span className="ml-meta-sep" />
                    <span>★ {numScore}</span>
                </div>

                {(carpeta || (entry.tags && entry.tags.length > 0) || agregandoTag) && (
                    <div className="d-flex flex-wrap align-items-center gap-1 mt-2">
                        {carpeta && (
                            <span className="ml-tag ml-tag-carpeta">
                                <Folder size={11} /> {carpeta.nombre}
                            </span>
                        )}
                        {(entry.tags || []).map((tag) => (
                            <span key={tag} className="ml-tag">
                                #{tag}
                                <button
                                    type="button"
                                    className="ml-tag-quitar"
                                    onClick={() =>
                                        onActualizar({ tags: (entry.tags || []).filter((t) => t !== tag) })
                                    }
                                    aria-label={`Quitar tag ${tag}`}
                                >
                                    <X size={11} />
                                </button>
                            </span>
                        ))}
                        {agregandoTag && (
                            <input
                                autoFocus
                                className="ml-input ml-tag-input"
                                placeholder="#nuevo-tag"
                                list="ml-tags-existentes"
                                value={nuevoTag}
                                onChange={(e) => setNuevoTag(e.target.value)}
                                onBlur={guardarTag}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') guardarTag()
                                    if (e.key === 'Escape') setAgregandoTag(false)
                                }}
                            />
                        )}
                    </div>
                )}

                {editandoComentario ? (
                    <div className="ml-comentario-edicion">
                        <textarea
                            autoFocus
                            className="ml-comentario-textarea"
                            placeholder="Escribe tu comentario o reseña personal sobre esta obra..."
                            value={textoComentario}
                            onChange={(e) => setTextoComentario(e.target.value)}
                            maxLength={500}
                            rows={2}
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
                                onClick={() => {
                                    setTextoComentario(entry.notes || '')
                                    setEditandoComentario(false)
                                }}
                            >
                                Cancelar
                            </button>
                        </div>
                    </div>
                ) : (
                    entry.notes && <p className="ml-comentario">“{entry.notes}”</p>
                )}
            </div>

            <SelloNota nota={entry.score} onCambiar={(score) => onActualizar({ score })} />

            <Menu etiqueta={`Acciones para ${manga.title}`} boton={<Ellipsis size={18} />}>
                {(cerrar) => (
                    <>
                        <button
                            type="button"
                            className="ml-menu-item"
                            onClick={() => {
                                setTextoComentario(entry.notes || '')
                                setEditandoComentario(true)
                                cerrar()
                            }}
                        >
                            <MessageSquare size={15} /> {entry.notes ? 'Editar comentario' : 'Dejar comentario'}
                        </button>
                        <button
                            type="button"
                            className="ml-menu-item"
                            onClick={() => {
                                setAgregandoTag(true)
                                cerrar()
                            }}
                        >
                            <Tag size={15} /> Agregar tag
                        </button>
                        <button
                            type="button"
                            className="ml-menu-item"
                            onClick={() => {
                                onActualizar({ is_favorite: !entry.is_favorite })
                                cerrar()
                            }}
                        >
                            <Heart size={15} /> {entry.is_favorite ? 'Quitar de favoritos' : 'Marcar como favorito'}
                        </button>
                        <button
                            type="button"
                            className="ml-menu-item"
                            onClick={() => {
                                onAbrirVisor()
                                cerrar()
                            }}
                        >
                            <BookOpen size={15} /> Abrir en Visor Ligero
                        </button>
                        <button
                            type="button"
                            className="ml-menu-item"
                            onClick={() => {
                                onRecomendar()
                                cerrar()
                            }}
                        >
                            <Send size={15} /> Recomendar a un amigo
                        </button>
                        <button
                            type="button"
                            className="ml-menu-item"
                            onClick={() => {
                                navigate(`/manga/${entry.anilist_id}`)
                                cerrar()
                            }}
                        >
                            <Compass size={15} /> Ficha del manga
                        </button>

                        <div className="ml-menu-sep" />
                        <div className="ml-menu-titulo">Mover a carpeta</div>
                        {carpetas.map((c) => (
                            <button
                                key={c.id}
                                type="button"
                                className={`ml-menu-item ${c.id === entry.folder_id ? 'actual' : ''}`}
                                onClick={() => {
                                    onActualizar({ folder_id: c.id })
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
                                    onActualizar({ folder_id: null })
                                    cerrar()
                                }}
                            >
                                <X size={15} /> Sacar de la carpeta
                            </button>
                        )}

                        <div className="ml-menu-sep" />
                        <button
                            type="button"
                            className="ml-menu-item ml-peligro"
                            onClick={() => {
                                onQuitar()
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
