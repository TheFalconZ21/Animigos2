import { useState } from 'react'
import {
    BookmarkCheck,
    BookmarkPlus,
    BookOpen,
    CheckCircle2,
    Clapperboard,
    Download,
    Flag,
    FolderPlus,
    Handshake,
    Heart,
    Lightbulb,
    MessageSquare,
    Plus,
    Send,
    Sparkles,
    Star,
    Target,
    Ticket,
    Trophy,
    Users,
    Vote,
} from 'lucide-react'
import type { Actividad, MediaKind, TipoActividad } from '../../services/feedApi'
import { alFallarPoster } from '../mi-lista/mi-lista-data'
import { navigate } from '../../utils/navigation'

const ETIQUETA_TIPO: Record<TipoActividad, { texto: string; icono: typeof Send }> = {
    recomendacion_directa: { texto: 'Te recomienda', icono: Send },
    recomendacion_general: { texto: 'Recomienda a todos', icono: Sparkles },
    invitacion_sala: { texto: 'Te invita a una sala', icono: Ticket },
    busco_anime: { texto: 'Pide anime', icono: Lightbulb },
    busco_manga: { texto: 'Pide manga / NL', icono: BookOpen },
    encuesta: { texto: 'Encuesta', icono: Vote },
    hito: { texto: 'Logro', icono: Trophy },
    estreno_anime: { texto: '¡Estreno Oficial!', icono: Clapperboard },
    coleccion: { texto: 'Colección curada', icono: FolderPlus },
    meta_amigos: { texto: 'Meta entre amigos', icono: Target },
}

function rutaObra(mediaKind: MediaKind | undefined, id: number): string {
    if (mediaKind === 'novel') return `/novela/${id}`
    if (mediaKind === 'manga') return `/manga/${id}`
    return `/anime/${id}`
}

interface Props {
    actividad: Actividad
    enMiLista: (malId: number) => boolean
    enMiListaManga?: (anilistId: number) => boolean
    onGuardar: (actividad: Actividad) => void
    onAgradecer: (id: string) => void
    onVotar: (id: string, opcionId: string) => void
    onSugerir: (actividad: Actividad) => void
    onEntrarSala: (codigo: string) => void
    onImportarColeccion?: (id: string) => Promise<void>
    onProgresoMeta?: (id: string, delta: number) => Promise<void>
    onReportar?: (actividad: Actividad) => void
    onVerFeedback?: (actividad: Actividad) => void
    esPropia?: boolean
}

const TIPOS_REPORTABLES = new Set<TipoActividad>([
    'recomendacion_directa',
    'recomendacion_general',
    'busco_anime',
    'busco_manga',
    'encuesta',
    'invitacion_sala',
    'coleccion',
])

export function Publicacion({
    actividad: a,
    enMiLista,
    enMiListaManga,
    onGuardar,
    onAgradecer,
    onVotar,
    onSugerir,
    onEntrarSala,
    onImportarColeccion,
    onProgresoMeta,
    onReportar,
    onVerFeedback,
    esPropia = false,
}: Props) {
    const { texto, icono: Icono } = ETIQUETA_TIPO[a.tipo] || ETIQUETA_TIPO.recomendacion_general
    const puedeReportar = Boolean(onReportar && !esPropia && TIPOS_REPORTABLES.has(a.tipo))
    const puedeVerFeedback = Boolean(esPropia && onVerFeedback)
    const feedbackCount =
        (a.respuestas?.length ?? 0) +
        (a.encuesta ? a.encuesta.opciones.reduce((s, o) => s + o.votos, 0) : 0) +
        (a.agradecimientos || 0)

    const recKind = a.recomendacion?.manga?.mediaKind || a.recomendacion?.anime.mediaKind || 'anime'
    const recId = a.recomendacion?.manga?.anilistId || a.recomendacion?.anime.anilistId || a.recomendacion?.anime.malId || 0
    const recGuardado = recKind === 'anime' ? enMiLista(recId) : Boolean(enMiListaManga?.(recId))

    const handleCardClick = (e: React.MouseEvent<HTMLElement>) => {
        if (!puedeVerFeedback) return
        const target = e.target as HTMLElement | null
        if (target?.closest('button, a, input, textarea, select')) return
        onVerFeedback?.(a)
    }

    return (
        <article
            className={`tb-post tb-post-${a.tipo} ${puedeVerFeedback ? 'tb-post-propia-clickable' : ''}`}
            onClick={handleCardClick}
            style={puedeVerFeedback ? { cursor: 'pointer' } : undefined}
            title={puedeVerFeedback ? 'Haz click para ver el feedback de tus amigos' : undefined}
        >
            <header className="tb-post-cabecera">
                <Avatar src={a.autor.avatarUrl} nombre={a.autor.nombre} />
                <div className="tb-post-autor">
                    <strong>{a.autor.nombre}</strong>
                    <span>@{a.autor.usuario} · {a.creadoHace}</span>
                </div>
                {puedeVerFeedback && (
                    <button
                        type="button"
                        onClick={() => onVerFeedback?.(a)}
                        className="ml-btn ml-btn-fantasma ml-btn-sm d-inline-flex align-items-center gap-1"
                        style={{
                            fontSize: '0.72rem',
                            padding: '0.2rem 0.55rem',
                            borderColor: 'color-mix(in srgb, var(--ml-acento, #a78bfa) 38%, transparent)',
                            color: 'var(--ml-acento, #a78bfa)',
                        }}
                        title="Ver recomendaciones, votos y opiniones recibidas"
                    >
                        <MessageSquare size={12} />
                        <span>Feedback{feedbackCount > 0 ? ` (${feedbackCount})` : ''}</span>
                    </button>
                )}
                <span className="tb-post-tipo"><Icono size={13} /> {texto}</span>
                {puedeReportar && (
                    <button
                        type="button"
                        onClick={() => onReportar?.(a)}
                        className="ml-btn ml-btn-fantasma ml-btn-sm"
                        style={{ padding: '0.25rem 0.45rem', color: 'var(--ml-texto-3, #71717a)' }}
                        title="Reportar publicación ofensiva"
                        aria-label="Reportar publicación ofensiva"
                    >
                        <Flag size={13} />
                    </button>
                )}
            </header>

            {a.tipo === 'estreno_anime' ? (
                <CuerpoEstreno actividad={a} onAgradecer={onAgradecer} />
            ) : (
                <>
                    {a.recomendacion && (
                        <CuerpoRecomendacion
                            actividad={a}
                            mediaKind={recKind}
                            mediaId={recId}
                            guardado={recGuardado}
                            onGuardar={onGuardar}
                            onAgradecer={onAgradecer}
                        />
                    )}
                    {a.invitacion && <CuerpoInvitacion actividad={a} onEntrarSala={onEntrarSala} />}
                    {a.busqueda && <CuerpoBusqueda actividad={a} onSugerir={onSugerir} />}
                    {a.encuesta && <CuerpoEncuesta actividad={a} onVotar={onVotar} />}
                    {a.coleccion && (
                        <CuerpoColeccion
                            actividad={a}
                            onImportar={onImportarColeccion}
                            onAgradecer={onAgradecer}
                        />
                    )}
                    {a.meta && (
                        <CuerpoMetaAmigos
                            actividad={a}
                            onProgreso={onProgresoMeta}
                            onAgradecer={onAgradecer}
                        />
                    )}
                    {a.hito && <CuerpoHito actividad={a} onAgradecer={onAgradecer} />}
                </>
            )}
        </article>
    )
}

function Avatar({ src, nombre }: { src: string; nombre: string }) {
    return src ? (
        <img className="tb-avatar" src={src} alt="" loading="lazy" />
    ) : (
        <span className="tb-avatar tb-avatar-inicial" aria-hidden="true">{nombre.charAt(0).toUpperCase()}</span>
    )
}

function BotonAgradecer({ a, onAgradecer, textos }: { a: Actividad; onAgradecer: (id: string) => void; textos: [string, string] }) {
    return (
        <button type="button" className="tb-accion" aria-pressed={a.agradecidoPorMi} onClick={() => onAgradecer(a.id)}>
            <Heart size={15} fill={a.agradecidoPorMi ? 'currentColor' : 'none'} />
            {a.agradecidoPorMi ? textos[1] : textos[0]}
            {a.agradecimientos > 0 && <span className="tb-accion-num">{a.agradecimientos}</span>}
        </button>
    )
}

function CuerpoRecomendacion({
    actividad: a,
    mediaKind,
    mediaId,
    guardado,
    onGuardar,
    onAgradecer,
}: {
    actividad: Actividad
    mediaKind: MediaKind
    mediaId: number
    guardado: boolean
    onGuardar: (a: Actividad) => void
    onAgradecer: (id: string) => void
}) {
    const { anime, nota, paraMi } = a.recomendacion!
    const badgeLabel = mediaKind === 'novel' ? 'Novela Ligera' : mediaKind === 'manga' ? 'Manga' : null
    return (
        <>
            <div className="tb-reco">
                <img
                    className="tb-reco-poster"
                    src={anime.imagenUrl}
                    alt=""
                    loading="lazy"
                    onError={alFallarPoster}
                    style={{ cursor: mediaId ? 'pointer' : undefined }}
                    onClick={() => mediaId && navigate(rutaObra(mediaKind, mediaId))}
                />
                <div className="tb-reco-info">
                    <div className="d-flex flex-wrap align-items-center gap-1.5 mb-1">
                        {paraMi && <span className="tb-para-ti">Para ti</span>}
                        {badgeLabel && <span className="tb-nota-chip tb-nota-chip-tag">{badgeLabel}</span>}
                    </div>
                    <h3
                        className="tb-reco-titulo"
                        style={{ cursor: mediaId ? 'pointer' : undefined }}
                        onClick={() => mediaId && navigate(rutaObra(mediaKind, mediaId))}
                    >
                        {anime.titulo}
                    </h3>
                    <div className="tb-reco-meta">
                        {anime.nota !== null && <span><Star size={12} fill="currentColor" /> {anime.nota}</span>}
                        <span>{anime.generos.slice(0, 3).join(' · ')}</span>
                    </div>
                    <blockquote className="tb-burbuja">{nota}</blockquote>
                </div>
            </div>
            <footer className="tb-post-acciones">
                <button type="button" className="tb-accion" aria-pressed={guardado} disabled={guardado} onClick={() => onGuardar(a)}>
                    {guardado ? <><BookmarkCheck size={15} /> En tu lista</> : <><BookmarkPlus size={15} /> Guardar en Mi Lista</>}
                </button>
                <BotonAgradecer a={a} onAgradecer={onAgradecer} textos={['Agradecer', '¡Gracias!']} />
            </footer>
        </>
    )
}

function CuerpoInvitacion({ actividad: a, onEntrarSala }: { actividad: Actividad; onEntrarSala: (codigo: string) => void }) {
    const inv = a.invitacion!
    return (
        <div className="tb-ticket">
            <div className="tb-ticket-cuerpo">
                <span className="tb-ticket-etiqueta">Sala grupal</span>
                <h3 className="tb-ticket-nombre">{inv.nombreSala}</h3>
                <div className="tb-ticket-meta">
                    <span><Users size={13} /> {inv.integrantes} integrantes</span>
                    {inv.candidatoTop && <span>Va ganando: <strong>{inv.candidatoTop}</strong></span>}
                </div>
            </div>
            <div className="tb-ticket-talon">
                <span className="tb-ticket-codigo">{inv.codigoSala}</span>
                <button type="button" className="ml-btn ml-btn-acento ml-btn-sm" onClick={() => onEntrarSala(inv.codigoSala)}>
                    Entrar
                </button>
            </div>
        </div>
    )
}

function CuerpoBusqueda({ actividad: a, onSugerir }: { actividad: Actividad; onSugerir: (a: Actividad) => void }) {
    const b = a.busqueda!
    const esManga = a.tipo === 'busco_manga' || b.mediaKind === 'manga' || b.mediaKind === 'novel'
    const hasChips = Boolean((b.generos && b.generos.length > 0) || (b.tags && b.tags.length > 0))
    return (
        <div className="tb-nota">
            <span className="tb-nota-sello" lang="ja" aria-hidden="true">求む</span>
            <p className="tb-nota-texto">{b.pedido}</p>
            {hasChips && (
                <div className="tb-nota-chips">
                    {(b.generos ?? []).map((g) => (
                        <span key={`g-${g}`} className="tb-nota-chip tb-nota-chip-genero">
                            {g}
                        </span>
                    ))}
                    {(b.tags ?? []).map((t) => (
                        <span key={`t-${t}`} className="tb-nota-chip tb-nota-chip-tag">
                            #{t}
                        </span>
                    ))}
                </div>
            )}
            <div className="tb-nota-pie">
                {b.referenciasAnimes && b.referenciasAnimes.length > 0 ? (
                    <div className="tb-nota-refs">
                        <span className="tb-nota-refs-label">Parecido a:</span>
                        {b.referenciasAnimes.map((refObra) => {
                            const rk = refObra.mediaKind || (esManga ? 'manga' : 'anime')
                            const rid = refObra.anilistId || refObra.malId
                            return (
                                <button
                                    key={`${rk}-${rid}`}
                                    type="button"
                                    className="tb-nota-ref-pill"
                                    onClick={() => navigate(rutaObra(rk, rid))}
                                    title={`Ver ficha de ${refObra.titulo}`}
                                >
                                    <img src={refObra.imagenUrl} alt="" onError={alFallarPoster} />
                                    <span>{refObra.titulo}</span>
                                </button>
                            )
                        })}
                    </div>
                ) : (
                    b.referencia && <span>Referencia: <strong>{b.referencia}</strong></span>
                )}
                <button type="button" className="ml-btn ml-btn-sm" onClick={() => onSugerir(a)}>
                    {esManga ? <BookOpen size={14} /> : <Lightbulb size={14} />}
                    {esManga ? ' Sugerir un manga/NL' : ' Sugerir un anime'}
                </button>
            </div>
        </div>
    )
}

function CuerpoEncuesta({ actividad: a, onVotar }: { actividad: Actividad; onVotar: (id: string, opcionId: string) => void }) {
    const e = a.encuesta!
    const total = e.opciones.reduce((s, o) => s + o.votos, 0)
    const votada = Boolean(e.miVoto)
    return (
        <div className="tb-encuesta">
            <h3 className="tb-encuesta-pregunta">{e.pregunta}</h3>
            <div className="tb-encuesta-opciones" role="group" aria-label="Opciones de la encuesta">
                {e.opciones.map((o) => {
                    const pct = total ? Math.round((o.votos / total) * 100) : 0
                    return (
                        <button
                            key={o.id}
                            type="button"
                            className={`tb-opcion ${o.anime ? 'tb-opcion-con-anime' : ''}`}
                            aria-pressed={e.miVoto === o.id}
                            disabled={votada}
                            onClick={() => onVotar(a.id, o.id)}
                        >
                            {votada && <span className="tb-opcion-barra" style={{ width: `${pct}%` }} />}
                            <span className="tb-opcion-texto tb-opcion-anime-wrap">
                                {o.anime && (
                                    <img
                                        src={o.anime.imagenUrl}
                                        alt=""
                                        className="tb-opcion-poster"
                                        loading="lazy"
                                        onError={alFallarPoster}
                                    />
                                )}
                                <span className="tb-opcion-anime-info">
                                    <span className="tb-opcion-anime-titulo">{o.texto}</span>
                                    {o.anime && o.anime.nota !== null && (
                                        <span className="tb-opcion-anime-nota">
                                            <Star size={11} fill="currentColor" /> {o.anime.nota}
                                        </span>
                                    )}
                                </span>
                            </span>
                            {votada && <span className="tb-opcion-pct">{pct}%</span>}
                        </button>
                    )
                })}
            </div>
            <p className="tb-encuesta-total">{total} {total === 1 ? 'voto' : 'votos'}{!votada && ' · toca una opción para votar'}</p>
        </div>
    )
}

function CuerpoColeccion({
    actividad: a,
    onImportar,
    onAgradecer,
}: {
    actividad: Actividad
    onImportar?: (id: string) => Promise<void>
    onAgradecer: (id: string) => void
}) {
    const col = a.coleccion!
    const [importando, setImportando] = useState(false)
    const [importadoLocal, setImportadoLocal] = useState(Boolean(col.importadoPorMi))

    const handleImport = async () => {
        if (!onImportar || importando) return
        setImportando(true)
        try {
            await onImportar(a.id)
            setImportadoLocal(true)
        } finally {
            setImportando(false)
        }
    }

    return (
        <div className="tb-coleccion">
            <div className="tb-coleccion-head">
                <div>
                    <span className="tb-nota-chip tb-nota-chip-tag">
                        {col.mediaKind === 'novel' ? 'Novelas Ligeras' : col.mediaKind === 'manga' ? 'Manga / Manhwa' : 'Anime'} · {col.items.length} obras
                    </span>
                    <h3 className="tb-reco-titulo mt-1 mb-1">{col.titulo}</h3>
                    {col.descripcion && <p className="small text-secondary mb-0">{col.descripcion}</p>}
                </div>
            </div>

            {col.items.length > 0 && (
                <div className="tb-coleccion-strip">
                    {col.items.slice(0, 6).map((item, idx) => {
                        const mk = item.mediaKind || col.mediaKind
                        const id = item.anilistId || item.mediaId || item.malId || 0
                        return (
                            <button
                                key={`${id}-${idx}`}
                                type="button"
                                className="tb-coleccion-item"
                                onClick={() => id && navigate(rutaObra(mk, id))}
                                title={item.titulo}
                            >
                                <img src={item.imagenUrl || ''} alt={item.titulo} loading="lazy" onError={alFallarPoster} />
                                <span className="text-truncate">{item.titulo}</span>
                            </button>
                        )
                    })}
                </div>
            )}

            <footer className="tb-post-acciones">
                <button
                    type="button"
                    className="tb-accion"
                    aria-pressed={importadoLocal}
                    disabled={importando}
                    onClick={handleImport}
                >
                    {importadoLocal ? (
                        <><CheckCircle2 size={15} /> Importada a Mi Lista</>
                    ) : (
                        <><Download size={15} /> {importando ? 'Importando…' : 'Importar a Mi Lista'}</>
                    )}
                    {(col.importaciones ?? 0) > 0 && <span className="tb-accion-num">{col.importaciones}</span>}
                </button>
                <BotonAgradecer a={a} onAgradecer={onAgradecer} textos={['Agradecer', '¡Gracias!']} />
            </footer>
        </div>
    )
}

function CuerpoMetaAmigos({
    actividad: a,
    onProgreso,
    onAgradecer,
}: {
    actividad: Actividad
    onProgreso?: (id: string, delta: number) => Promise<void>
    onAgradecer: (id: string) => void
}) {
    const m = a.meta!
    const [actualizando, setActualizando] = useState(false)

    const avanzar = async (delta: number) => {
        if (!onProgreso || actualizando) return
        setActualizando(true)
        try {
            await onProgreso(a.id, delta)
        } finally {
            setActualizando(false)
        }
    }

    return (
        <div className="tb-meta-card">
            <div className="d-flex justify-content-between align-items-start gap-2 mb-2">
                <div>
                    <h3 className="tb-reco-titulo mb-1">{m.titulo}</h3>
                    {m.descripcion && <p className="small text-secondary mb-0">{m.descripcion}</p>}
                </div>
                <span className="tb-nota-chip tb-nota-chip-genero flex-shrink-0">
                    Meta: {m.meta} {m.unidad}
                </span>
            </div>

            {m.obraTitulo && m.mediaId && (
                <button
                    type="button"
                    className="tb-nota-ref-pill mb-2"
                    onClick={() => navigate(rutaObra(m.mediaKind, m.mediaId!))}
                >
                    {m.imagenUrl && <img src={m.imagenUrl} alt="" onError={alFallarPoster} />}
                    <span>{m.obraTitulo}</span>
                </button>
            )}

            <div className="d-flex flex-column gap-2 mb-2">
                {m.participantes.map((p) => {
                    const pct = Math.min(100, Math.round((p.progreso / Math.max(1, m.meta)) * 100))
                    return (
                        <div key={p.usuario.id || p.usuario.usuario} className="tb-meta-row">
                            <div className="d-flex justify-content-between align-items-center small mb-1">
                                <span className="fw-semibold text-white">
                                    @{p.usuario.usuario} {p.completado ? '✓' : ''}
                                </span>
                                <span className="text-secondary">
                                    {p.progreso} / {m.meta} {m.unidad} ({pct}%)
                                </span>
                            </div>
                            <div className="tb-meta-bar">
                                <span style={{ width: `${pct}%` }} />
                            </div>
                        </div>
                    )
                })}
            </div>

            <footer className="tb-post-acciones">
                {!m.unidoPorMi ? (
                    <button type="button" className="tb-accion" disabled={actualizando} onClick={() => avanzar(0)}>
                        <Users size={15} /> {actualizando ? 'Uniendo…' : 'Unirme a la meta'}
                    </button>
                ) : (
                    <button type="button" className="tb-accion" disabled={actualizando} onClick={() => avanzar(1)}>
                        <Plus size={15} /> {actualizando ? 'Actualizando…' : `+1 ${m.unidad}`}
                    </button>
                )}
                <BotonAgradecer a={a} onAgradecer={onAgradecer} textos={['Animar', '¡Ánimo enviado!']} />
            </footer>
        </div>
    )
}

function CuerpoHito({ actividad: a, onAgradecer }: { actividad: Actividad; onAgradecer: (id: string) => void }) {
    const h = a.hito!
    const Icono = h.icono === 'amistad' ? Handshake : Trophy
    return (
        <div className="tb-hito">
            <span className="tb-hito-sello" lang="ja" aria-hidden="true">{h.icono === 'amistad' ? '祝' : '達成'}</span>
            <div className="tb-hito-info">
                <h3 className="tb-hito-titulo"><Icono size={16} /> {h.titulo}</h3>
                <p>{h.descripcion}</p>
                <BotonAgradecer a={a} onAgradecer={onAgradecer} textos={['Felicitar', '¡Felicitado!']} />
            </div>
        </div>
    )
}

function CuerpoEstreno({
    actividad: a,
    onAgradecer,
}: {
    actividad: Actividad
    onAgradecer: (id: string) => void
}) {
    const reco = a.recomendacion
    const anime = reco?.anime
    return (
        <div className="tb-estreno-bloque">
            {anime && (
                <div className="tb-reco">
                    <img className="tb-reco-poster" src={anime.imagenUrl} alt="" loading="lazy" onError={alFallarPoster} />
                    <div className="tb-reco-info">
                        <span
                            className="tb-para-ti"
                            style={{
                                background: 'linear-gradient(135deg, rgba(56, 189, 248, 0.22), rgba(167, 139, 250, 0.22))',
                                color: '#38bdf8',
                                borderColor: 'rgba(56, 189, 248, 0.4)',
                                fontWeight: 700,
                            }}
                        >
                            <Sparkles size={11} className="me-1 inline" /> Estreno Oficial
                        </span>
                        <h3 className="tb-reco-titulo">{anime.titulo}</h3>
                        <blockquote className="tb-burbuja" style={{ borderColor: 'rgba(56, 189, 248, 0.35)', background: 'rgba(56, 189, 248, 0.04)' }}>
                            {reco?.nota}
                        </blockquote>
                    </div>
                </div>
            )}
            <footer className="tb-post-acciones">
                <span className="small text-secondary d-flex align-items-center gap-1 font-mono" style={{ fontSize: '0.78rem' }}>
                    <BookmarkCheck size={14} style={{ color: 'var(--ml-esperando, #38bdf8)' }} />
                    Estado en tu lista: <strong className="text-white">Pendiente</strong>
                </span>
                <BotonAgradecer a={a} onAgradecer={onAgradecer} textos={['Celebrar', '¡Celebrado! 🎉']} />
            </footer>
        </div>
    )
}
