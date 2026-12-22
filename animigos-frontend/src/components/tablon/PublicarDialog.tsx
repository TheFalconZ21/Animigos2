import { useEffect, useMemo, useState } from 'react'
import { BookOpen, Lightbulb, Plus, Search, Send, Sparkles, Tag, Tv, Vote, X } from 'lucide-react'
import { fetchFriends, type FriendUser } from '../../services/friendsApi'
import type { AnimeResumen, MediaKind, NuevaRecomendacion } from '../../services/feedApi'
import { useBuscarObrasCatalogo } from '../../hooks/useTablon'
import { searchRegisteredTags } from '../../shared/tagDescriptions'
import { Dialogo } from '../mi-lista/piezas'
import { alFallarPoster } from '../mi-lista/mi-lista-data'

export type ModoPublicar = 'recomendar' | 'buscar' | 'encuesta'

export interface Borrador {
    modo: ModoPublicar
    mediaKind?: MediaKind
    destinatarioId?: string | null
    nota?: string
    respuestaAId?: string | null
}

const MODOS: { id: ModoPublicar; label: string; icono: typeof Send }[] = [
    { id: 'recomendar', label: 'Recomendar', icono: Send },
    { id: 'buscar', label: 'Pedir sugerencia', icono: Lightbulb },
    { id: 'encuesta', label: 'Encuesta', icono: Vote },
]

const MEDIA_OPTIONS: { id: MediaKind; label: string; icono: typeof Tv }[] = [
    { id: 'anime', label: 'Anime', icono: Tv },
    { id: 'manga', label: 'Manga / Manhwa', icono: BookOpen },
    { id: 'novel', label: 'Novela Ligera', icono: BookOpen },
]

const GENEROS_SUGERIDOS = [
    'Acción',
    'Aventura',
    'Comedia',
    'Drama',
    'Fantasía',
    'Misterio',
    'Romance',
    'Sci-Fi',
    'Slice of Life',
    'Suspenso',
    'Deportes',
    'Psicológico',
    'Seinen',
    'Shounen',
]

interface Acciones {
    onRecomendar: (datos: NuevaRecomendacion) => Promise<unknown>
    onBuscar: (datos: {
        pedido: string
        referencia?: string
        generos?: string[]
        tags?: string[]
        referenciasAnimes?: AnimeResumen[]
        mediaKind?: MediaKind
    }) => Promise<unknown>
    onEncuesta: (datos: { pregunta: string; opciones: AnimeResumen[] }) => Promise<unknown>
}

export function PublicarDialog({
    borrador,
    onCerrar,
    ...acciones
}: Acciones & { borrador: Borrador | null; onCerrar: () => void }) {
    const [dirty, setDirty] = useState(false)
    return (
        <Dialogo
            abierto={borrador !== null}
            onCerrar={() => {
                setDirty(false)
                onCerrar()
            }}
            etiqueta="Publicar en el tablón"
            ancho={660}
            tieneCambiosSinGuardar={dirty}
        >
            {borrador && (
                <Contenido
                    borrador={borrador}
                    onCerrar={() => {
                        setDirty(false)
                        onCerrar()
                    }}
                    onDirtyChange={setDirty}
                    {...acciones}
                />
            )}
        </Dialogo>
    )
}

function Contenido({
    borrador,
    onCerrar,
    onDirtyChange,
    onRecomendar,
    onBuscar,
    onEncuesta,
}: Acciones & { borrador: Borrador; onCerrar: () => void; onDirtyChange: (d: boolean) => void }) {
    const [modo, setModo] = useState<ModoPublicar>(borrador.modo)
    const [mediaKind, setMediaKind] = useState<MediaKind>(borrador.mediaKind || 'anime')
    const [enviando, setEnviando] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [amigos, setAmigos] = useState<FriendUser[]>([])

    // Recomendar
    const [busqueda, setBusqueda] = useState('')
    const [textoBuscado, setTextoBuscado] = useState('')
    const [obraElegida, setObraElegida] = useState<AnimeResumen | null>(null)
    const [destinatario, setDestinatario] = useState<string>(borrador.destinatarioId ?? '')
    const [nota, setNota] = useState(borrador.nota ?? '')

    // Pedir sugerencia
    const [pedido, setPedido] = useState('')
    const [referenciasAnimes, setReferenciasAnimes] = useState<AnimeResumen[]>([])
    const [busquedaRef, setBusquedaRef] = useState('')
    const [textoBuscadoRef, setTextoBuscadoRef] = useState('')
    const [generosSeleccionados, setGenerosSeleccionados] = useState<string[]>([])
    const [tagsSeleccionados, setTagsSeleccionados] = useState<string[]>([])
    const [tagInput, setTagInput] = useState('')
    const [extraPanel, setExtraPanel] = useState<'generos' | 'tags' | 'ref' | null>(null)

    // Encuesta
    const [pregunta, setPregunta] = useState('')
    const [opcionesAnime, setOpcionesAnime] = useState<AnimeResumen[]>([])
    const [busquedaEncuesta, setBusquedaEncuesta] = useState('')
    const [textoBuscadoEncuesta, setTextoBuscadoEncuesta] = useState('')

    useEffect(() => {
        const hayCambios = Boolean(
            obraElegida ||
                (nota && nota !== (borrador.nota ?? '')) ||
                pedido.trim() ||
                referenciasAnimes.length > 0 ||
                pregunta.trim() ||
                opcionesAnime.length > 0
        )
        onDirtyChange(hayCambios)
    }, [
        obraElegida,
        nota,
        borrador.nota,
        pedido,
        referenciasAnimes.length,
        pregunta,
        opcionesAnime.length,
        onDirtyChange,
    ])

    useEffect(() => {
        let montado = true
        fetchFriends()
            .then((list) => {
                if (montado) setAmigos(list)
            })
            .catch(() => {
                if (montado) setAmigos([])
            })
        return () => {
            montado = false
        }
    }, [])

    useEffect(() => {
        const t = setTimeout(() => setTextoBuscado(busqueda), 280)
        return () => clearTimeout(t)
    }, [busqueda])
    const resultados = useBuscarObrasCatalogo(textoBuscado, mediaKind)

    useEffect(() => {
        const t = setTimeout(() => setTextoBuscadoEncuesta(busquedaEncuesta), 280)
        return () => clearTimeout(t)
    }, [busquedaEncuesta])
    const resultadosEncuesta = useBuscarObrasCatalogo(textoBuscadoEncuesta, mediaKind)

    useEffect(() => {
        const t = setTimeout(() => setTextoBuscadoRef(busquedaRef), 280)
        return () => clearTimeout(t)
    }, [busquedaRef])
    const resultadosRef = useBuscarObrasCatalogo(textoBuscadoRef, mediaKind)

    const agregarReferenciaAnime = (elegido: AnimeResumen) => {
        if (referenciasAnimes.length >= 3) return
        if (referenciasAnimes.some((r) => r.malId === elegido.malId && r.mediaKind === elegido.mediaKind)) return
        setReferenciasAnimes((prev) => [...prev, elegido])
        setBusquedaRef('')
        setTextoBuscadoRef('')
    }

    const toggleGenero = (g: string) => {
        setGenerosSeleccionados((prev) =>
            prev.includes(g) ? prev.filter((x) => x !== g) : prev.length < 5 ? [...prev, g] : prev
        )
    }

    const toggleTag = (t: string) => {
        const clean = t.trim()
        if (!clean) return
        setTagsSeleccionados((prev) =>
            prev.some((x) => x.toLowerCase() === clean.toLowerCase())
                ? prev.filter((x) => x.toLowerCase() !== clean.toLowerCase())
                : prev.length < 6
                  ? [...prev, clean]
                  : prev
        )
    }

    const sugerenciasTag = useMemo(
        () => searchRegisteredTags(tagInput, tagsSeleccionados, 7),
        [tagInput, tagsSeleccionados]
    )

    const agregarTagRegistrado = (tagName: string) => {
        if (tagsSeleccionados.length >= 6) return
        if (!tagsSeleccionados.some((x) => x.toLowerCase() === tagName.toLowerCase())) {
            setTagsSeleccionados((prev) => [...prev, tagName])
        }
        setTagInput('')
    }

    const agregarOpcionAnime = (elegido: AnimeResumen) => {
        if (opcionesAnime.length >= 4) return
        if (opcionesAnime.some((o) => o.malId === elegido.malId && o.mediaKind === elegido.mediaKind)) return
        setOpcionesAnime((prev) => [...prev, elegido])
        setBusquedaEncuesta('')
        setTextoBuscadoEncuesta('')
    }

    const listo =
        modo === 'recomendar'
            ? obraElegida !== null && nota.trim() !== ''
            : modo === 'buscar'
              ? pedido.trim() !== ''
              : pregunta.trim() !== '' && opcionesAnime.length >= 2

    const publicar = async () => {
        setEnviando(true)
        setError(null)
        try {
            if (modo === 'recomendar' && obraElegida) {
                const isMangaOrNovel = mediaKind === 'manga' || mediaKind === 'novel'
                await onRecomendar({
                    anime: obraElegida,
                    manga: isMangaOrNovel
                        ? {
                              anilistId: obraElegida.anilistId || obraElegida.malId,
                              titulo: obraElegida.titulo,
                              imagenUrl: obraElegida.imagenUrl,
                              nota: obraElegida.nota,
                              generos: obraElegida.generos,
                              mediaKind: mediaKind === 'novel' ? 'novel' : 'manga',
                          }
                        : undefined,
                    nota: nota.trim(),
                    destinatarioId: destinatario || null,
                    respuestaAId: borrador.respuestaAId || null,
                })
            } else if (modo === 'buscar') {
                await onBuscar({
                    pedido: pedido.trim(),
                    referencia: referenciasAnimes.map((a) => a.titulo).join(', '),
                    referenciasAnimes,
                    generos: generosSeleccionados,
                    tags: tagsSeleccionados,
                    mediaKind,
                })
            } else if (modo === 'encuesta') {
                await onEncuesta({ pregunta: pregunta.trim(), opciones: opcionesAnime })
            }
            onCerrar()
        } catch {
            setError('No se pudo publicar. Inténtalo de nuevo.')
        } finally {
            setEnviando(false)
        }
    }

    const mediaNoun = mediaKind === 'novel' ? 'novela ligera' : mediaKind === 'manga' ? 'manga o manhwa' : 'anime'

    return (
        <form
            className="tb-pub-form"
            onSubmit={(e) => {
                e.preventDefault()
                if (listo) publicar()
            }}
        >
            <div className="tb-pub-body">
                {/* Cabecera limpia y espaciosa */}
                <header className="tb-pub-header">
                    <span className="ml-eyebrow">El Tablón</span>
                    <h2 className="tb-pub-title">Nueva publicación</h2>

                    {/* Tabs de modo con línea inferior (sin caja) */}
                    <nav className="tb-pub-tabs" role="tablist" aria-label="Tipo de publicación">
                        {MODOS.map(({ id, label, icono: Icono }) => (
                            <button
                                key={id}
                                type="button"
                                role="tab"
                                aria-selected={modo === id}
                                className={`tb-pub-tab ${modo === id ? 'is-active' : ''}`}
                                onClick={() => setModo(id)}
                            >
                                <Icono size={15} />
                                <span>{label}</span>
                            </button>
                        ))}
                    </nav>

                    {/* Selector de medio limpio (sin bordes duros) */}
                    <div className="tb-pub-media-row" role="group" aria-label="Medio">
                        {MEDIA_OPTIONS.map(({ id, label, icono: Icono }) => (
                            <button
                                key={id}
                                type="button"
                                className={`tb-pub-media-btn ${mediaKind === id ? 'is-active' : ''}`}
                                onClick={() => {
                                    setMediaKind(id)
                                    setObraElegida(null)
                                }}
                            >
                                <Icono size={13} />
                                <span>{label}</span>
                            </button>
                        ))}
                    </div>
                </header>

                {/* MODO: RECOMENDAR */}
                {modo === 'recomendar' && (
                    <div className="tb-pub-fields">
                        {obraElegida ? (
                            <div className="tb-pub-selected-card">
                                <img src={obraElegida.imagenUrl} alt="" onError={alFallarPoster} />
                                <div className="flex-grow-1" style={{ minWidth: 0 }}>
                                    <div className="fw-semibold text-white text-truncate">{obraElegida.titulo}</div>
                                    <div className="small text-secondary text-truncate">
                                        {obraElegida.generos.slice(0, 3).join(' · ') || 'Obra seleccionada'}
                                    </div>
                                </div>
                                <button
                                    type="button"
                                    className="tb-pub-clear-btn"
                                    onClick={() => setObraElegida(null)}
                                    aria-label="Elegir otra obra"
                                >
                                    <X size={16} />
                                </button>
                            </div>
                        ) : (
                            <div className="tb-pub-field">
                                <label className="tb-pub-label" htmlFor="tb-buscar">
                                    ¿Qué {mediaNoun} recomiendas?
                                </label>
                                <div className="tb-pub-search">
                                    <Search size={16} />
                                    <input
                                        id="tb-buscar"
                                        data-autofocus
                                        className="tb-pub-input"
                                        placeholder={`Buscar ${mediaNoun} por título…`}
                                        value={busqueda}
                                        onChange={(e) => setBusqueda(e.target.value)}
                                    />
                                </div>
                                {(resultados.isFetching || resultados.isError || (resultados.data && resultados.data.length > 0)) && (
                                    <div className="tb-pub-results">
                                        {resultados.isFetching && <p className="small text-secondary mb-0 p-2">Buscando…</p>}
                                        {resultados.isError && <p className="small text-secondary mb-0 p-2">No se pudo buscar en el catálogo.</p>}
                                        {(resultados.data ?? []).map((r) => (
                                            <button
                                                key={`${r.mediaKind}-${r.malId}`}
                                                type="button"
                                                className="ml-resultado"
                                                onClick={() => setObraElegida(r)}
                                            >
                                                <img src={r.imagenUrl} alt="" loading="lazy" onError={alFallarPoster} />
                                                <span style={{ minWidth: 0 }}>
                                                    <span className="d-block fw-semibold text-truncate">{r.titulo}</span>
                                                    <span className="small text-secondary">{r.nota !== null ? `★ ${r.nota}` : 'Sin nota'}</span>
                                                </span>
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>
                        )}

                        <div className="tb-pub-field">
                            <div className="tb-pub-label-row">
                                <label className="tb-pub-label" htmlFor="tb-nota">
                                    ¿Por qué lo recomiendas?
                                </label>
                                <span className="tb-pub-counter">{nota.length}/280</span>
                            </div>
                            <textarea
                                id="tb-nota"
                                className="tb-pub-textarea"
                                rows={3}
                                maxLength={280}
                                placeholder="“Te va a enganchar desde el primer capítulo…”"
                                value={nota}
                                onChange={(e) => setNota(e.target.value)}
                            />
                        </div>

                        <div className="tb-pub-field">
                            <label className="tb-pub-label" htmlFor="tb-para">
                                Destinatario
                            </label>
                            <select
                                id="tb-para"
                                className="tb-pub-select"
                                value={destinatario}
                                onChange={(e) => setDestinatario(e.target.value)}
                            >
                                <option value="">Todos mis amigos (El Tablón)</option>
                                {amigos.map((f) => (
                                    <option key={f.id} value={f.username}>
                                        {f.display_name} (@{f.username})
                                    </option>
                                ))}
                            </select>
                        </div>
                    </div>
                )}

                {/* MODO: PEDIR SUGERENCIA */}
                {modo === 'buscar' && (
                    <div className="tb-pub-fields">
                        <div className="tb-pub-field">
                            <div className="tb-pub-label-row">
                                <label className="tb-pub-label" htmlFor="tb-pedido">
                                    ¿Qué {mediaNoun} estás buscando?
                                </label>
                                <span className="tb-pub-counter">{pedido.length}/280</span>
                            </div>
                            <textarea
                                id="tb-pedido"
                                data-autofocus
                                className="tb-pub-textarea"
                                rows={3}
                                maxLength={280}
                                placeholder="Ej. Algo de misterio oscuro, con giros inesperados y personajes memorables…"
                                value={pedido}
                                onChange={(e) => setPedido(e.target.value)}
                            />
                        </div>

                        {/* Resumen compacto de opcionales seleccionados */}
                        {(generosSeleccionados.length > 0 || tagsSeleccionados.length > 0 || referenciasAnimes.length > 0) && (
                            <div className="tb-pub-active-pills">
                                {generosSeleccionados.map((g) => (
                                    <span key={`g-${g}`} className="tb-pub-pill tb-pub-pill-genre">
                                        {g}
                                        <button type="button" onClick={() => toggleGenero(g)} aria-label={`Quitar ${g}`}>
                                            <X size={11} />
                                        </button>
                                    </span>
                                ))}
                                {tagsSeleccionados.map((t) => (
                                    <span key={`t-${t}`} className="tb-pub-pill tb-pub-pill-tag">
                                        #{t}
                                        <button type="button" onClick={() => toggleTag(t)} aria-label={`Quitar tag ${t}`}>
                                            <X size={11} />
                                        </button>
                                    </span>
                                ))}
                                {referenciasAnimes.map((r) => (
                                    <span key={`r-${r.mediaKind}-${r.malId}`} className="tb-pub-pill tb-pub-pill-ref">
                                        Parecido a {r.titulo}
                                        <button
                                            type="button"
                                            onClick={() => setReferenciasAnimes((prev) => prev.filter((x) => x.malId !== r.malId))}
                                            aria-label={`Quitar ${r.titulo}`}
                                        >
                                            <X size={11} />
                                        </button>
                                    </span>
                                ))}
                            </div>
                        )}

                        {/* Botones desplegables para opcionales (sin saturar la pantalla) */}
                        <div className="tb-pub-extras-bar">
                            <button
                                type="button"
                                className={`tb-pub-extra-trigger ${extraPanel === 'generos' ? 'is-open' : ''}`}
                                onClick={() => setExtraPanel((prev) => (prev === 'generos' ? null : 'generos'))}
                            >
                                <Sparkles size={13} />
                                <span>Géneros</span>
                                {generosSeleccionados.length > 0 && (
                                    <span className="tb-pub-extra-count">{generosSeleccionados.length}</span>
                                )}
                            </button>
                            <button
                                type="button"
                                className={`tb-pub-extra-trigger ${extraPanel === 'tags' ? 'is-open' : ''}`}
                                onClick={() => setExtraPanel((prev) => (prev === 'tags' ? null : 'tags'))}
                            >
                                <Tag size={13} />
                                <span>Tags</span>
                                {tagsSeleccionados.length > 0 && (
                                    <span className="tb-pub-extra-count">{tagsSeleccionados.length}</span>
                                )}
                            </button>
                            <button
                                type="button"
                                className={`tb-pub-extra-trigger ${extraPanel === 'ref' ? 'is-open' : ''}`}
                                onClick={() => setExtraPanel((prev) => (prev === 'ref' ? null : 'ref'))}
                            >
                                <Plus size={13} />
                                <span>Parecido a</span>
                                {referenciasAnimes.length > 0 && (
                                    <span className="tb-pub-extra-count">{referenciasAnimes.length}</span>
                                )}
                            </button>
                        </div>

                        {extraPanel === 'generos' && (
                            <div className="tb-pub-extra-drawer">
                                <div className="tb-pub-label-row mb-2">
                                    <span className="tb-pub-label mb-0">Elige hasta 5 géneros</span>
                                    <span className="tb-pub-counter">{generosSeleccionados.length}/5</span>
                                </div>
                                <div className="tb-pub-genre-grid">
                                    {GENEROS_SUGERIDOS.map((g) => (
                                        <button
                                            key={g}
                                            type="button"
                                            onClick={() => toggleGenero(g)}
                                            className={`tb-pub-genre-btn ${generosSeleccionados.includes(g) ? 'is-selected' : ''}`}
                                        >
                                            {g}
                                        </button>
                                    ))}
                                </div>
                            </div>
                        )}

                        {extraPanel === 'tags' && (
                            <div className="tb-pub-extra-drawer">
                                <div className="tb-pub-label-row mb-2">
                                    <span className="tb-pub-label mb-0">Añade hasta 6 tags temáticos</span>
                                    <span className="tb-pub-counter">{tagsSeleccionados.length}/6</span>
                                </div>
                                {tagsSeleccionados.length < 6 && (
                                    <div className="position-relative">
                                        <div className="tb-pub-search">
                                            <Search size={15} />
                                            <input
                                                type="text"
                                                className="tb-pub-input"
                                                maxLength={40}
                                                placeholder="Ej: venganza, viajes en el tiempo, dungeon…"
                                                value={tagInput}
                                                onChange={(e) => setTagInput(e.target.value)}
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Enter' && sugerenciasTag.length > 0) {
                                                        e.preventDefault()
                                                        agregarTagRegistrado(sugerenciasTag[0].name)
                                                    }
                                                }}
                                            />
                                        </div>
                                        {tagInput.trim().length > 0 && (
                                            <div className="tb-tag-autocomplete" role="listbox" aria-label="Sugerencias de tags">
                                                {sugerenciasTag.length > 0 ? (
                                                    sugerenciasTag.map((sug) => (
                                                        <button
                                                            key={sug.name}
                                                            type="button"
                                                            role="option"
                                                            className="tb-tag-suggestion-item"
                                                            onClick={() => agregarTagRegistrado(sug.name)}
                                                        >
                                                            <div className="tb-tag-suggestion-top">
                                                                <span className="tb-tag-suggestion-name">#{sug.name}</span>
                                                                {sug.spanishLabel && sug.spanishLabel.toLowerCase() !== sug.name.toLowerCase() && (
                                                                    <span className="tb-tag-suggestion-es">{sug.spanishLabel}</span>
                                                                )}
                                                            </div>
                                                            <span className="tb-tag-suggestion-desc">{sug.description}</span>
                                                        </button>
                                                    ))
                                                ) : (
                                                    <div className="tb-tag-suggestion-empty">
                                                        Sin tags registrados que coincidan con “{tagInput.trim()}”.
                                                    </div>
                                                )}
                                            </div>
                                        )}
                                    </div>
                                )}
                            </div>
                        )}

                        {extraPanel === 'ref' && (
                            <div className="tb-pub-extra-drawer">
                                <div className="tb-pub-label-row mb-2">
                                    <label className="tb-pub-label mb-0" htmlFor="tb-ref">
                                        Obras de referencia (máx. 3)
                                    </label>
                                    <span className="tb-pub-counter">{referenciasAnimes.length}/3</span>
                                </div>
                                {referenciasAnimes.length < 3 && (
                                    <>
                                        <div className="tb-pub-search">
                                            <Search size={15} />
                                            <input
                                                id="tb-ref"
                                                className="tb-pub-input"
                                                placeholder={`Busca un ${mediaNoun} similar…`}
                                                value={busquedaRef}
                                                onChange={(e) => setBusquedaRef(e.target.value)}
                                            />
                                        </div>
                                        {resultadosRef.data && resultadosRef.data.length > 0 && (
                                            <div className="tb-pub-results">
                                                {resultadosRef.data.map((r) => (
                                                    <button
                                                        key={`${r.mediaKind}-${r.malId}`}
                                                        type="button"
                                                        className="ml-resultado"
                                                        onClick={() => agregarReferenciaAnime(r)}
                                                    >
                                                        <img src={r.imagenUrl} alt="" loading="lazy" onError={alFallarPoster} />
                                                        <span className="d-block fw-semibold text-truncate">{r.titulo}</span>
                                                    </button>
                                                ))}
                                            </div>
                                        )}
                                    </>
                                )}
                            </div>
                        )}
                    </div>
                )}

                {/* MODO: ENCUESTA */}
                {modo === 'encuesta' && (
                    <div className="tb-pub-fields">
                        <div className="tb-pub-field">
                            <div className="tb-pub-label-row">
                                <label className="tb-pub-label" htmlFor="tb-pregunta">
                                    Pregunta para tus amigos
                                </label>
                                <span className="tb-pub-counter">{pregunta.length}/160</span>
                            </div>
                            <input
                                id="tb-pregunta"
                                data-autofocus
                                className="tb-pub-input"
                                maxLength={160}
                                placeholder="Ej: ¿Qué deberíamos ver o leer primero?"
                                value={pregunta}
                                onChange={(e) => setPregunta(e.target.value)}
                            />
                        </div>

                        <div className="tb-pub-field">
                            <div className="tb-pub-label-row">
                                <span className="tb-pub-label">Opciones (mín. 2, máx. 4)</span>
                                <span className="tb-pub-counter">{opcionesAnime.length}/4</span>
                            </div>

                            {opcionesAnime.length > 0 && (
                                <div className="d-flex flex-column gap-2 mb-2">
                                    {opcionesAnime.map((op, idx) => (
                                        <div key={`${op.mediaKind}-${op.malId}`} className="tb-pub-selected-card">
                                            <span className="tb-opcion-num">#{idx + 1}</span>
                                            <img src={op.imagenUrl} alt="" onError={alFallarPoster} />
                                            <div className="flex-grow-1 fw-semibold text-white text-truncate">{op.titulo}</div>
                                            <button
                                                type="button"
                                                className="tb-pub-clear-btn"
                                                onClick={() => setOpcionesAnime((prev) => prev.filter((x) => x.malId !== op.malId))}
                                                aria-label={`Quitar opción ${op.titulo}`}
                                            >
                                                <X size={15} />
                                            </button>
                                        </div>
                                    ))}
                                </div>
                            )}

                            {opcionesAnime.length < 4 && (
                                <>
                                    <div className="tb-pub-search">
                                        <Search size={16} />
                                        <input
                                            id="tb-buscar-encuesta"
                                            className="tb-pub-input"
                                            placeholder={`Buscar ${mediaNoun} para opción ${opcionesAnime.length + 1}…`}
                                            value={busquedaEncuesta}
                                            onChange={(e) => setBusquedaEncuesta(e.target.value)}
                                        />
                                    </div>
                                    {resultadosEncuesta.data && resultadosEncuesta.data.length > 0 && (
                                        <div className="tb-pub-results">
                                            {resultadosEncuesta.data.map((r) => (
                                                <button
                                                    key={`${r.mediaKind}-${r.malId}`}
                                                    type="button"
                                                    className="ml-resultado"
                                                    onClick={() => agregarOpcionAnime(r)}
                                                >
                                                    <img src={r.imagenUrl} alt="" loading="lazy" onError={alFallarPoster} />
                                                    <span className="d-block fw-semibold text-truncate">{r.titulo}</span>
                                                </button>
                                            ))}
                                        </div>
                                    )}
                                </>
                            )}
                        </div>
                    </div>
                )}

                {error && (
                    <p className="small mb-0" role="alert" style={{ color: '#f87171' }}>
                        {error}
                    </p>
                )}
            </div>

            <footer className="tb-pub-footer">
                <button type="button" className="tb-pub-cancel" onClick={onCerrar}>
                    Cancelar
                </button>
                <button type="submit" className="ml-btn ml-btn-acento px-4" disabled={!listo || enviando}>
                    <Send size={15} /> {enviando ? 'Publicando…' : 'Publicar'}
                </button>
            </footer>
        </form>
    )
}
