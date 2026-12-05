import { useEffect, useState } from 'react'
import { BookOpen, Compass, Heart, Send, Star, Trash2 } from 'lucide-react'
import {
    ESTADOS_MANGA,
    type ApiUserMangaEntry,
    type EstadoMangaLista,
    type UpdateMangaPayload,
} from '../../services/mangaListApi'
import { navigate } from '../../utils/navigation'
import { alFallarPoster } from './mi-lista-data'
import { Dialogo, ProgresoEpisodios, SelloNota } from './piezas'

export function MangaDetalleDialog({
    entry,
    onCerrar,
    onActualizar,
    onRecomendar,
    onEliminar,
    onAbrirVisor,
}: {
    entry: ApiUserMangaEntry | null
    onCerrar: () => void
    onActualizar: (cambios: UpdateMangaPayload) => void
    onRecomendar: () => void
    onEliminar?: () => void
    onAbrirVisor: () => void
}) {
    return (
        <Dialogo
            abierto={entry !== null}
            onCerrar={onCerrar}
            etiqueta={entry ? `Detalle de ${entry.manga.title}` : 'Detalle de obra'}
        >
            {entry && (
                <Contenido
                    entry={entry}
                    onCerrar={onCerrar}
                    onActualizar={onActualizar}
                    onRecomendar={onRecomendar}
                    onEliminar={onEliminar}
                    onAbrirVisor={onAbrirVisor}
                />
            )}
        </Dialogo>
    )
}

function Contenido({
    entry,
    onCerrar,
    onActualizar,
    onRecomendar,
    onEliminar,
    onAbrirVisor,
}: {
    entry: ApiUserMangaEntry
    onCerrar: () => void
    onActualizar: (cambios: UpdateMangaPayload) => void
    onRecomendar: () => void
    onEliminar?: () => void
    onAbrirVisor: () => void
}) {
    const { manga } = entry
    const [localCh, setLocalCh] = useState(String(entry.chapters_read ?? 0))
    const [localVol, setLocalVol] = useState(String(entry.volumes_read ?? 0))

    useEffect(() => {
        setLocalCh(String(entry.chapters_read ?? 0))
        setLocalVol(String(entry.volumes_read ?? 0))
    }, [entry.chapters_read, entry.volumes_read])

    const irAFicha = () => {
        onCerrar()
        navigate(`/manga/${entry.anilist_id}`)
    }

    const maxCh = manga.chapters || 99999
    const maxVol = manga.volumes || 9999

    const commitCh = (raw: string) => {
        const val = Math.max(0, Math.min(maxCh, parseInt(raw, 10) || 0))
        setLocalCh(String(val))
        const done = Boolean(manga.chapters && val >= manga.chapters)
        onActualizar({
            chapters_read: val,
            status: done ? 'leido' : entry.status === 'pendiente' && val > 0 ? 'leyendo' : entry.status,
        })
    }

    const commitVol = (raw: string) => {
        const val = Math.max(0, Math.min(maxVol, parseInt(raw, 10) || 0))
        setLocalVol(String(val))
        onActualizar({ volumes_read: val })
    }

    const scoreNum = manga.score ? Number(manga.score).toFixed(2) : null
    const sinopsis = manga.synopsis_display || manga.synopsis_es || manga.synopsis || ''

    return (
        <>
            <div className="ml-dialog-cuerpo">
                <div className="ml-dialog-cabecera">
                    <img
                        className="ml-dialog-poster"
                        src={manga.image_url}
                        alt={manga.title}
                        onError={alFallarPoster}
                        onClick={irAFicha}
                        style={{ cursor: 'pointer' }}
                    />
                    <div className="ml-dialog-titulares">
                        <div className="ml-dialog-titulares-top">
                            <div className="min-w-0">
                                <h2
                                    className="ml-dialog-titulo"
                                    onClick={irAFicha}
                                    style={{ cursor: 'pointer' }}
                                >
                                    {manga.title}
                                </h2>
                                {manga.title_english && manga.title_english !== manga.title && (
                                    <p className="ml-dialog-ingles">{manga.title_english}</p>
                                )}
                            </div>
                            <button
                                type="button"
                                className="ml-btn-ficha-badge"
                                onClick={irAFicha}
                            >
                                <Compass size={13} />
                                <span>Ver ficha</span>
                            </button>
                        </div>

                        <div className="ml-dialog-chips">
                            <span className="ml-chip">{manga.subtype_display || 'Manga'}</span>
                            {Boolean(manga.start_year) && <span className="ml-chip">{manga.start_year}</span>}
                            {scoreNum && (
                                <span className="ml-chip ml-chip-nota">
                                    <Star size={12} fill="currentColor" /> {scoreNum}
                                </span>
                            )}
                        </div>

                        <div className="ml-dialog-generos">
                            {(manga.genres || []).map((g) => (
                                <span key={g} className="ml-genero-tag">
                                    {g}
                                </span>
                            ))}
                        </div>
                    </div>
                </div>

                {sinopsis && <p className="ml-dialog-sinopsis">{sinopsis.replace(/\[\/?spoiler\]/gi, '')}</p>}

                <section>
                    <h3 className="ml-label">Progreso de lectura en tu lista</h3>
                    <div className="d-flex flex-wrap align-items-center gap-3">
                        <SelloNota nota={entry.score} onCambiar={(score) => onActualizar({ score })} />
                        <div className="d-flex flex-column gap-2" style={{ flex: 1, minWidth: 230 }}>
                            <div className="d-flex flex-wrap gap-2">
                                <div className="ml-segmentado" role="group" aria-label="Estado de lectura">
                                    {ESTADOS_MANGA.map((st) => (
                                        <button
                                            key={st.id}
                                            type="button"
                                            aria-pressed={entry.status === st.id}
                                            onClick={() => {
                                                const updates: UpdateMangaPayload = {
                                                    status: st.id as EstadoMangaLista,
                                                }
                                                if (st.id === 'leido') {
                                                    if (manga.chapters) updates.chapters_read = manga.chapters
                                                    if (manga.volumes) updates.volumes_read = manga.volumes
                                                }
                                                onActualizar(updates)
                                            }}
                                        >
                                            <span className={`ml-punto ml-punto-${st.id}`} /> {st.label}
                                        </button>
                                    ))}
                                </div>
                                <button
                                    type="button"
                                    className="ml-btn ml-btn-sm ml-fav"
                                    aria-pressed={entry.is_favorite}
                                    onClick={() => onActualizar({ is_favorite: !entry.is_favorite })}
                                >
                                    <Heart size={14} fill={entry.is_favorite ? 'currentColor' : 'none'} /> Favorito
                                </button>
                            </div>

                            {/* Capítulos y Volúmenes */}
                            <div className="ml-episodios-fila">
                                <div className="ml-episodios-stepper">
                                    <button
                                        type="button"
                                        className="ml-ep-btn"
                                        disabled={(entry.chapters_read || 0) <= 0}
                                        onClick={() => commitCh(String((entry.chapters_read || 0) - 1))}
                                        aria-label="Restar 1 capítulo"
                                    >
                                        -
                                    </button>
                                    <div className="ml-ep-input-wrap">
                                        <input
                                            type="text"
                                            inputMode="numeric"
                                            value={localCh}
                                            onChange={(e) => setLocalCh(e.target.value.replace(/[^0-9]/g, ''))}
                                            onBlur={() => commitCh(localCh)}
                                            onKeyDown={(e) => {
                                                if (e.key === 'Enter') commitCh(localCh)
                                            }}
                                            className="ml-ep-input"
                                            aria-label="Capítulos leídos"
                                        />
                                        <span className="ml-ep-total">/ {manga.chapters || '?'} cap</span>
                                    </div>
                                    <button
                                        type="button"
                                        className="ml-ep-btn ml-ep-btn-sumar"
                                        disabled={Boolean(manga.chapters && entry.chapters_read >= manga.chapters)}
                                        onClick={() => commitCh(String((entry.chapters_read || 0) + 1))}
                                        aria-label="Sumar 1 capítulo"
                                    >
                                        +1
                                    </button>
                                </div>

                                <div className="ml-episodios-stepper">
                                    <button
                                        type="button"
                                        className="ml-ep-btn"
                                        disabled={(entry.volumes_read || 0) <= 0}
                                        onClick={() => commitVol(String((entry.volumes_read || 0) - 1))}
                                        aria-label="Restar 1 tomo"
                                    >
                                        -
                                    </button>
                                    <div className="ml-ep-input-wrap">
                                        <input
                                            type="text"
                                            inputMode="numeric"
                                            value={localVol}
                                            onChange={(e) => setLocalVol(e.target.value.replace(/[^0-9]/g, ''))}
                                            onBlur={() => commitVol(localVol)}
                                            onKeyDown={(e) => {
                                                if (e.key === 'Enter') commitVol(localVol)
                                            }}
                                            className="ml-ep-input"
                                            aria-label="Tomos leídos"
                                        />
                                        <span className="ml-ep-total">/ {manga.volumes || '?'} vol</span>
                                    </div>
                                    <button
                                        type="button"
                                        className="ml-ep-btn ml-ep-btn-sumar"
                                        disabled={Boolean(manga.volumes && entry.volumes_read >= manga.volumes)}
                                        onClick={() => commitVol(String((entry.volumes_read || 0) + 1))}
                                        aria-label="Sumar 1 tomo"
                                    >
                                        +1
                                    </button>
                                </div>

                                <button
                                    type="button"
                                    className="ml-btn-ver"
                                    onClick={() => {
                                        onCerrar()
                                        onAbrirVisor()
                                    }}
                                >
                                    <BookOpen size={12} />
                                    <span>Visor Ligero</span>
                                </button>
                            </div>

                            {manga.chapters && manga.chapters > 1 ? (
                                <ProgresoEpisodios vistos={entry.chapters_read} total={manga.chapters} />
                            ) : null}

                            {entry.notes && (
                                <div className="mt-2">
                                    <h4 className="ml-label mb-1" style={{ fontSize: '0.78rem' }}>
                                        Comentario:
                                    </h4>
                                    <p className="ml-comentario m-0">“{entry.notes}”</p>
                                </div>
                            )}
                        </div>
                    </div>
                </section>
            </div>

            <footer className="ml-dialog-pie d-flex flex-wrap align-items-center justify-content-between gap-2">
                {onEliminar && (
                    <button
                        type="button"
                        className="ml-btn ml-btn-sm ml-peligro-suave"
                        onClick={onEliminar}
                    >
                        <Trash2 size={14} /> Quitar de mi lista
                    </button>
                )}
                <div className="d-flex align-items-center gap-2 ms-auto">
                    <button type="button" className="ml-btn ml-btn-secundario" onClick={irAFicha}>
                        <Compass size={14} />
                        <span>Ficha del manga</span>
                    </button>
                    <button type="button" className="ml-btn ml-btn-acento" onClick={onRecomendar}>
                        <Send size={15} /> Recomendar a un amigo
                    </button>
                </div>
            </footer>
        </>
    )
}
