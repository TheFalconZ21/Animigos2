import { useEffect, useMemo, useState } from 'react'
import { BookOpen, Lightbulb, Search, Send, Tag, Target, Trophy, Tv, Vote, X } from 'lucide-react'
import { fetchFriends, type FriendUser } from '../../services/friendsApi'
import type { AnimeResumen, MediaKind, NuevaRecomendacion } from '../../services/feedApi'
import { useBuscarObrasCatalogo } from '../../hooks/useTablon'
import { searchRegisteredTags } from '../../shared/tagDescriptions'
import { Dialogo } from '../mi-lista/piezas'
import { alFallarPoster } from '../mi-lista/mi-lista-data'

export type ModoPublicar = 'recomendar' | 'buscar' | 'encuesta' | 'meta' | 'hito'

export interface Borrador {
    modo: ModoPublicar
    mediaKind?: MediaKind
    destinatarioId?: string | null
    nota?: string
    respuestaAId?: string | null
}

const MODOS: { id: ModoPublicar; label: string; icono: typeof Send }[] = [
    { id: 'recomendar', label: 'Recomendar', icono: Send },
    { id: 'buscar', label: 'Pedir', icono: Lightbulb },
    { id: 'encuesta', label: 'Encuesta', icono: Vote },
    { id: 'meta', label: 'Meta grupal', icono: Target },
    { id: 'hito', label: 'Hito', icono: Trophy },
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
    onMeta: (datos: {
        titulo: string
        descripcion?: string
        mediaKind: MediaKind
        mediaId?: number | null
        imagenUrl?: string
        obraTitulo?: string
        meta: number
        unidad: string
        progresoInicial?: number
    }) => Promise<unknown>
    onHito: (datos: { titulo: string; descripcion: string; icono?: 'trofeo' | 'amistad' | 'estrella' }) => Promise<unknown>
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
            ancho={620}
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
    onMeta,
    onHito,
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

    // Encuesta
    const [pregunta, setPregunta] = useState('')
    const [opcionesAnime, setOpcionesAnime] = useState<AnimeResumen[]>([])
    const [busquedaEncuesta, setBusquedaEncuesta] = useState('')
    const [textoBuscadoEncuesta, setTextoBuscadoEncuesta] = useState('')

    // Meta grupal
    const [metaTitulo, setMetaTitulo] = useState('')
    const [metaDesc, setMetaDesc] = useState('')
    const [metaObjetivo, setMetaObjetivo] = useState('12')
    const [metaInicial, setMetaInicial] = useState('0')
    const [metaObra, setMetaObra] = useState<AnimeResumen | null>(null)
    const [busquedaMeta, setBusquedaMeta] = useState('')
    const [textoBuscadoMeta, setTextoBuscadoMeta] = useState('')

    // Hito / Logro
    const [hitoTitulo, setHitoTitulo] = useState('')
    const [hitoDesc, setHitoDesc] = useState('')
    const [hitoIcono, setHitoIcono] = useState<'trofeo' | 'amistad' | 'estrella'>('trofeo')

    useEffect(() => {
        const hayCambios = Boolean(
            obraElegida ||
                (nota && nota !== (borrador.nota ?? '')) ||
                pedido.trim() ||
                referenciasAnimes.length > 0 ||
                pregunta.trim() ||
                opcionesAnime.length > 0 ||
                metaTitulo.trim() ||
                metaDesc.trim() ||
                hitoTitulo.trim() ||
                hitoDesc.trim()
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
        metaTitulo,
        metaDesc,
        hitoTitulo,
        hitoDesc,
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

    useEffect(() => {
        const t = setTimeout(() => setTextoBuscadoMeta(busquedaMeta), 280)
        return () => clearTimeout(t)
    }, [busquedaMeta])
    const resultadosMeta = useBuscarObrasCatalogo(textoBuscadoMeta, mediaKind)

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
              : modo === 'encuesta'
                ? pregunta.trim() !== '' && opcionesAnime.length >= 2
                : modo === 'meta'
                  ? metaTitulo.trim() !== '' && Math.max(1, Number(metaObjetivo) || 0) >= 1
                  : hitoTitulo.trim() !== '' && hitoDesc.trim() !== ''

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
            } else if (modo === 'meta') {
                const targetNum = Math.max(1, parseInt(metaObjetivo, 10) || 1)
                const initNum = Math.max(0, Math.min(targetNum, parseInt(metaInicial, 10) || 0))
                await onMeta({
                    titulo: metaTitulo.trim(),
                    descripcion: metaDesc.trim() || undefined,
                    mediaKind,
                    mediaId: metaObra ? metaObra.anilistId || metaObra.malId : null,
                    imagenUrl: metaObra?.imagenUrl,
                    obraTitulo: metaObra?.titulo,
                    meta: targetNum,
                    unidad: mediaKind === 'anime' ? 'ep' : 'cap',
                    progresoInicial: initNum,
                })
            } else if (modo === 'hito') {
                await onHito({
                    titulo: hitoTitulo.trim(),
                    descripcion: hitoDesc.trim(),
                    icono: hitoIcono,
                })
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
        <form onSubmit={(e) => { e.preventDefault(); if (listo) publicar() }}>
            <div className="ml-dialog-cuerpo d-flex flex-column gap-3">
                <div>
                    <span className="ml-eyebrow">El Tablón</span>
                    <h2 className="h3 mt-1 mb-3 pe-5">Nueva publicación</h2>
                    <div className="ml-segmentado" style={{ flexWrap: 'wrap' }} role="group" aria-label="Tipo de publicación">
                        {MODOS.map(({ id, label, icono: Icono }) => (
                            <button key={id} type="button" aria-pressed={modo === id} onClick={() => setModo(id)}>
                                <Icono size={14} /> {label}
                            </button>
                        ))}
                    </div>
                </div>

                {modo !== 'hito' && (
                    <div className="d-flex flex-wrap align-items-center gap-2">
                        <span className="ml-label mb-0">Medio:</span>
                        <div className="tb-chip-picker">
                            {MEDIA_OPTIONS.map(({ id, label, icono: Icono }) => (
                                <button
                                    key={id}
                                    type="button"
                                    className={`tb-picker-chip d-inline-flex align-items-center gap-1 ${mediaKind === id ? 'is-selected' : ''}`}
                                    onClick={() => {
                                        setMediaKind(id)
                                        setObraElegida(null)
                                        setMetaObra(null)
                                    }}
                                >
                                    <Icono size={12} /> {label}
                                </button>
                            ))}
                        </div>
                    </div>
                )}

                {modo === 'recomendar' && (
                    <>
                        {obraElegida ? (
                            <div className="tb-elegido">
                                <img src={obraElegida.imagenUrl} alt="" onError={alFallarPoster} />
                                <div className="flex-grow-1" style={{ minWidth: 0 }}>
                                    <div className="fw-semibold text-white text-truncate">{obraElegida.titulo}</div>
                                    <div className="small">{obraElegida.generos.slice(0, 3).join(' · ')}</div>
                                </div>
                                <button type="button" className="ml-icon-btn" onClick={() => setObraElegida(null)} aria-label="Elegir otra obra">
                                    <X size={16} />
                                </button>
                            </div>
                        ) : (
                            <div>
                                <label className="ml-label" htmlFor="tb-buscar">¿Qué {mediaNoun} recomiendas?</label>
                                <div className="ml-buscador">
                                    <Search size={16} />
                                    <input
                                        id="tb-buscar"
                                        data-autofocus
                                        className="ml-input"
                                        placeholder={`Escribe al menos 2 letras para buscar ${mediaNoun}…`}
                                        value={busqueda}
                                        onChange={(e) => setBusqueda(e.target.value)}
                                    />
                                </div>
                                <div className="ml-resultados">
                                    {resultados.isFetching && <p className="small mb-0 mt-2">Buscando…</p>}
                                    {resultados.isError && <p className="small mb-0 mt-2">No se pudo buscar en el catálogo.</p>}
                                    {(resultados.data ?? []).map((r) => (
                                        <button key={`${r.mediaKind}-${r.malId}`} type="button" className="ml-resultado" onClick={() => setObraElegida(r)}>
                                            <img src={r.imagenUrl} alt="" loading="lazy" onError={alFallarPoster} />
                                            <span style={{ minWidth: 0 }}>
                                                <span className="d-block fw-semibold text-truncate">{r.titulo}</span>
                                                <span className="small text-secondary">{r.nota !== null ? `★ ${r.nota}` : 'Sin nota'}</span>
                                            </span>
                                        </button>
                                    ))}
                                </div>
                            </div>
                        )}
                        <div>
                            <label className="ml-label" htmlFor="tb-para">Para</label>
                            <select id="tb-para" className="ml-select w-100" value={destinatario} onChange={(e) => setDestinatario(e.target.value)}>
                                <option value="">Todos mis amigos (recomendación general)</option>
                                {amigos.map((f) => (
                                    <option key={f.id} value={f.username}>
                                        {f.display_name} (@{f.username})
                                    </option>
                                ))}
                            </select>
                        </div>
                        <div>
                            <label className="ml-label" htmlFor="tb-nota">¿Por qué lo recomiendas?</label>
                            <textarea
                                id="tb-nota"
                                className="ml-input w-100"
                                rows={3}
                                maxLength={280}
                                placeholder="“Te va a enganchar desde el primer capítulo…”"
                                value={nota}
                                onChange={(e) => setNota(e.target.value)}
                            />
                        </div>
                    </>
                )}

                {modo === 'buscar' && (
                    <>
                        <div>
                            <label className="ml-label" htmlFor="tb-pedido">¿Qué {mediaNoun} estás buscando?</label>
                            <textarea
                                id="tb-pedido"
                                data-autofocus
                                className="ml-input w-100"
                                rows={3}
                                maxLength={280}
                                placeholder="Algo de misterio oscuro, con giros inesperados…"
                                value={pedido}
                                onChange={(e) => setPedido(e.target.value)}
                            />
                        </div>

                        <div>
                            <div className="d-flex align-items-center justify-content-between mb-1.5">
                                <span className="ml-label mb-0">Géneros (opcional · máx. 5)</span>
                                {generosSeleccionados.length > 0 && (
                                    <span className="small text-secondary" style={{ fontSize: '0.72rem' }}>
                                        {generosSeleccionados.length}/5 seleccionados
                                    </span>
                                )}
                            </div>
                            <div className="tb-chip-picker">
                                {GENEROS_SUGERIDOS.map((g) => (
                                    <button
                                        key={g}
                                        type="button"
                                        onClick={() => toggleGenero(g)}
                                        className={`tb-picker-chip ${generosSeleccionados.includes(g) ? 'is-selected' : ''}`}
                                    >
                                        {g}
                                    </button>
                                ))}
                            </div>
                        </div>

                        <div>
                            <span className="ml-label mb-1">Tags (opcional · máx. 6)</span>
                            {tagsSeleccionados.length > 0 && (
                                <div className="d-flex flex-wrap gap-1.5 mb-2">
                                    {tagsSeleccionados.map((t) => (
                                        <span key={t} className="tb-tag-selected">
                                            <Tag size={11} />
                                            <span>#{t}</span>
                                            <button type="button" onClick={() => toggleTag(t)} aria-label={`Quitar tag ${t}`}>
                                                <X size={11} />
                                            </button>
                                        </span>
                                    ))}
                                </div>
                            )}
                            {tagsSeleccionados.length < 6 && (
                                <div className="position-relative">
                                    <div className="ml-buscador">
                                        <Search size={15} />
                                        <input
                                            type="text"
                                            className="ml-input"
                                            maxLength={40}
                                            placeholder="Escribe en español o inglés (ej: venganza, tiempo, dungeon)…"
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

                        <div>
                            <label className="ml-label mb-1" htmlFor="tb-ref">Parecido a (opcional · máx. 3 obras)</label>
                            {referenciasAnimes.length > 0 && (
                                <div className="d-flex flex-column gap-1.5 mb-2">
                                    {referenciasAnimes.map((refObra) => (
                                        <div key={`${refObra.mediaKind}-${refObra.malId}`} className="tb-elegido">
                                            <img src={refObra.imagenUrl} alt="" onError={alFallarPoster} />
                                            <div className="flex-grow-1" style={{ minWidth: 0 }}>
                                                <div className="fw-semibold text-white text-truncate">{refObra.titulo}</div>
                                            </div>
                                            <button
                                                type="button"
                                                className="ml-icon-btn"
                                                onClick={() => setReferenciasAnimes((prev) => prev.filter((x) => x.malId !== refObra.malId))}
                                            >
                                                <X size={15} />
                                            </button>
                                        </div>
                                    ))}
                                </div>
                            )}
                            {referenciasAnimes.length < 3 && (
                                <div>
                                    <div className="ml-buscador">
                                        <Search size={15} />
                                        <input
                                            id="tb-ref"
                                            className="ml-input"
                                            placeholder={`Busca un ${mediaNoun} de referencia…`}
                                            value={busquedaRef}
                                            onChange={(e) => setBusquedaRef(e.target.value)}
                                        />
                                    </div>
                                    <div className="ml-resultados">
                                        {(resultadosRef.data ?? []).map((r) => (
                                            <button key={`${r.mediaKind}-${r.malId}`} type="button" className="ml-resultado" onClick={() => agregarReferenciaAnime(r)}>
                                                <img src={r.imagenUrl} alt="" loading="lazy" onError={alFallarPoster} />
                                                <span className="d-block fw-semibold text-truncate">{r.titulo}</span>
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </div>
                    </>
                )}

                {modo === 'encuesta' && (
                    <>
                        <div>
                            <label className="ml-label" htmlFor="tb-pregunta">Pregunta para tus amigos</label>
                            <input
                                id="tb-pregunta"
                                data-autofocus
                                className="ml-input w-100"
                                maxLength={160}
                                placeholder="Ej: ¿Qué deberíamos leer o ver primero?"
                                value={pregunta}
                                onChange={(e) => setPregunta(e.target.value)}
                            />
                        </div>

                        <div className="d-flex flex-column gap-2">
                            <span className="ml-label mb-0">Opciones (mín. 2, máx. 4) — {opcionesAnime.length}/4</span>
                            {opcionesAnime.map((op, idx) => (
                                <div key={`${op.mediaKind}-${op.malId}`} className="tb-elegido">
                                    <span className="tb-opcion-num">#{idx + 1}</span>
                                    <img src={op.imagenUrl} alt="" onError={alFallarPoster} />
                                    <div className="flex-grow-1 fw-semibold text-white text-truncate">{op.titulo}</div>
                                    <button
                                        type="button"
                                        className="ml-icon-btn"
                                        onClick={() => setOpcionesAnime((prev) => prev.filter((x) => x.malId !== op.malId))}
                                    >
                                        <X size={15} />
                                    </button>
                                </div>
                            ))}
                            {opcionesAnime.length < 4 && (
                                <div>
                                    <div className="ml-buscador">
                                        <Search size={16} />
                                        <input
                                            id="tb-buscar-encuesta"
                                            className="ml-input"
                                            placeholder={`Buscar ${mediaNoun} para opción ${opcionesAnime.length + 1}…`}
                                            value={busquedaEncuesta}
                                            onChange={(e) => setBusquedaEncuesta(e.target.value)}
                                        />
                                    </div>
                                    <div className="ml-resultados">
                                        {(resultadosEncuesta.data ?? []).map((r) => (
                                            <button key={`${r.mediaKind}-${r.malId}`} type="button" className="ml-resultado" onClick={() => agregarOpcionAnime(r)}>
                                                <img src={r.imagenUrl} alt="" loading="lazy" onError={alFallarPoster} />
                                                <span className="d-block fw-semibold text-truncate">{r.titulo}</span>
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </div>
                    </>
                )}

                {modo === 'meta' && (
                    <>
                        <div>
                            <label className="ml-label" htmlFor="tb-meta-titulo">Título de la meta grupal</label>
                            <input
                                id="tb-meta-titulo"
                                data-autofocus
                                className="ml-input w-100"
                                maxLength={120}
                                placeholder="Ej: Terminar Solo Leveling antes del domingo"
                                value={metaTitulo}
                                onChange={(e) => setMetaTitulo(e.target.value)}
                            />
                        </div>
                        <div className="row g-2">
                            <div className="col-6">
                                <label className="ml-label" htmlFor="tb-meta-obj">
                                    Meta ({mediaKind === 'anime' ? 'episodios' : 'capítulos'})
                                </label>
                                <input
                                    id="tb-meta-obj"
                                    type="number"
                                    min={1}
                                    max={2000}
                                    className="ml-input w-100"
                                    value={metaObjetivo}
                                    onChange={(e) => setMetaObjetivo(e.target.value)}
                                />
                            </div>
                            <div className="col-6">
                                <label className="ml-label" htmlFor="tb-meta-init">Tu avance actual</label>
                                <input
                                    id="tb-meta-init"
                                    type="number"
                                    min={0}
                                    max={2000}
                                    className="ml-input w-100"
                                    value={metaInicial}
                                    onChange={(e) => setMetaInicial(e.target.value)}
                                />
                            </div>
                        </div>
                        <div>
                            <label className="ml-label" htmlFor="tb-meta-obra">Obra asociada (opcional)</label>
                            {metaObra ? (
                                <div className="tb-elegido">
                                    <img src={metaObra.imagenUrl} alt="" onError={alFallarPoster} />
                                    <div className="flex-grow-1 fw-semibold text-white text-truncate">{metaObra.titulo}</div>
                                    <button type="button" className="ml-icon-btn" onClick={() => setMetaObra(null)}>
                                        <X size={15} />
                                    </button>
                                </div>
                            ) : (
                                <div>
                                    <div className="ml-buscador">
                                        <Search size={15} />
                                        <input
                                            id="tb-meta-obra"
                                            className="ml-input"
                                            placeholder={`Buscar ${mediaNoun}…`}
                                            value={busquedaMeta}
                                            onChange={(e) => setBusquedaMeta(e.target.value)}
                                        />
                                    </div>
                                    <div className="ml-resultados">
                                        {(resultadosMeta.data ?? []).map((r) => (
                                            <button key={`${r.mediaKind}-${r.malId}`} type="button" className="ml-resultado" onClick={() => setMetaObra(r)}>
                                                <img src={r.imagenUrl} alt="" loading="lazy" onError={alFallarPoster} />
                                                <span className="d-block fw-semibold text-truncate">{r.titulo}</span>
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </div>
                        <div>
                            <label className="ml-label" htmlFor="tb-meta-desc">Nota o reglas (opcional)</label>
                            <textarea
                                id="tb-meta-desc"
                                className="ml-input w-100"
                                rows={2}
                                maxLength={240}
                                placeholder="Sin spoilers hasta el viernes…"
                                value={metaDesc}
                                onChange={(e) => setMetaDesc(e.target.value)}
                            />
                        </div>
                    </>
                )}

                {modo === 'hito' && (
                    <>
                        <div>
                            <label className="ml-label" htmlFor="tb-hito-titulo">Logro o hito</label>
                            <input
                                id="tb-hito-titulo"
                                data-autofocus
                                className="ml-input w-100"
                                maxLength={120}
                                placeholder="Ej: ¡Llegué a 100 capítulos de One Piece!"
                                value={hitoTitulo}
                                onChange={(e) => setHitoTitulo(e.target.value)}
                            />
                        </div>
                        <div>
                            <label className="ml-label" htmlFor="tb-hito-desc">Cuéntale a tus amigos</label>
                            <textarea
                                id="tb-hito-desc"
                                className="ml-input w-100"
                                rows={3}
                                maxLength={260}
                                placeholder="Qué te pareció este arco o cuánto tardaste…"
                                value={hitoDesc}
                                onChange={(e) => setHitoDesc(e.target.value)}
                            />
                        </div>
                        <div className="tb-chip-picker">
                            {(
                                [
                                    ['trofeo', 'Trofeo'],
                                    ['estrella', 'Destacado'],
                                    ['amistad', 'Con amigos'],
                                ] as const
                            ).map(([id, label]) => (
                                <button
                                    key={id}
                                    type="button"
                                    className={`tb-picker-chip ${hitoIcono === id ? 'is-selected' : ''}`}
                                    onClick={() => setHitoIcono(id)}
                                >
                                    {label}
                                </button>
                            ))}
                        </div>
                    </>
                )}

                {error && <p className="small mb-0" role="alert" style={{ color: '#f87171' }}>{error}</p>}
            </div>

            <footer className="ml-dialog-pie">
                <button type="button" className="ml-btn ml-btn-fantasma" onClick={onCerrar}>Cancelar</button>
                <button type="submit" className="ml-btn ml-btn-acento" disabled={!listo || enviando}>
                    <Send size={15} /> {enviando ? 'Publicando…' : 'Publicar'}
                </button>
            </footer>
        </form>
    )
}
