import { BookmarkCheck, BookmarkPlus, Flag, Heart, Lightbulb, MessageSquare, Ticket, Trophy, Users, Vote, Send, Sparkles, Handshake, Star, Clapperboard } from 'lucide-react'
import type { Actividad, TipoActividad } from '../../services/feedApi'
import { alFallarPoster } from '../mi-lista/mi-lista-data'
import { navigate } from '../../utils/navigation'

const ETIQUETA_TIPO: Record<TipoActividad, { texto: string; icono: typeof Send }> = {
    recomendacion_directa: { texto: 'Te recomienda', icono: Send },
    recomendacion_general: { texto: 'Recomienda a todos', icono: Sparkles },
    invitacion_sala: { texto: 'Te invita a una sala', icono: Ticket },
    busco_anime: { texto: 'Pide sugerencias', icono: Lightbulb },
    encuesta: { texto: 'Encuesta', icono: Vote },
    hito: { texto: 'Logro', icono: Trophy },
    estreno_anime: { texto: '¡Estreno Oficial!', icono: Clapperboard },
}

interface Props {
    actividad: Actividad
    enMiLista: (malId: number, obra?: import('../../services/feedApi').AnimeResumen) => boolean
    onGuardar: (actividad: Actividad) => void
    onAgradecer: (id: string) => void
    onVotar: (id: string, opcionId: string) => void
    onSugerir: (actividad: Actividad) => void
    onEntrarSala: (codigo: string) => void
    onReportar?: (actividad: Actividad) => void
    onVerFeedback?: (actividad: Actividad) => void
    esPropia?: boolean
}

const TIPOS_REPORTABLES = new Set<TipoActividad>([
    'recomendacion_directa',
    'recomendacion_general',
    'busco_anime',
    'encuesta',
    'invitacion_sala',
])

// Una publicación del tablón. Cada tipo tiene su propia forma visual.
export function Publicacion({
    actividad: a,
    enMiLista,
    onGuardar,
    onAgradecer,
    onVotar,
    onSugerir,
    onEntrarSala,
    onReportar,
    onVerFeedback,
    esPropia = false,
}: Props) {
    const { texto, icono: Icono } = ETIQUETA_TIPO[a.tipo]
    const puedeReportar = Boolean(onReportar && !esPropia && TIPOS_REPORTABLES.has(a.tipo))
    const puedeVerFeedback = Boolean(esPropia && onVerFeedback)
    const feedbackCount =
        (a.respuestas?.length ?? 0) +
        (a.encuesta ? a.encuesta.opciones.reduce((s, o) => s + o.votos, 0) : 0) +
        (a.agradecimientos || 0)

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
                <CuerpoEstreno actividad={a} guardado={enMiLista(a.recomendacion?.anime.malId || 0)} onGuardar={onGuardar} onAgradecer={onAgradecer} />
            ) : (
                <>
                    {a.recomendacion && <CuerpoRecomendacion actividad={a} guardado={enMiLista(a.recomendacion.anime.malId, a.recomendacion.anime)} onGuardar={onGuardar} onAgradecer={onAgradecer} />}
                    {a.invitacion && <CuerpoInvitacion actividad={a} onEntrarSala={onEntrarSala} />}
                    {a.busqueda && <CuerpoBusqueda actividad={a} onSugerir={onSugerir} />}
                    {a.encuesta && <CuerpoEncuesta actividad={a} onVotar={onVotar} />}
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

// Recomendación: el comentario del amigo es un globo de diálogo junto al póster
function CuerpoRecomendacion({ actividad: a, guardado, onGuardar, onAgradecer }: {
    actividad: Actividad; guardado: boolean; onGuardar: (a: Actividad) => void; onAgradecer: (id: string) => void
}) {
    const { anime, nota, paraMi } = a.recomendacion!
    const isManga = anime.mediaType === 'manga' || Boolean(anime.anilistId && anime.formatoLabel && anime.formatoLabel !== 'Anime')
    const openTarget = () => {
        if (isManga && (anime.anilistId || anime.malId)) {
            navigate(`/manga/${anime.anilistId || anime.malId}`)
        } else if (anime.malId) {
            navigate(`/anime/${anime.malId}`)
        }
    }
    return (
        <>
            <div className="tb-reco">
                <img
                    className="tb-reco-poster"
                    src={anime.imagenUrl}
                    alt=""
                    loading="lazy"
                    onError={alFallarPoster}
                    onClick={openTarget}
                    style={{ cursor: 'pointer' }}
                />
                <div className="tb-reco-info">
                    <div className="d-flex flex-wrap align-items-center gap-1.5">
                        {paraMi && <span className="tb-para-ti">Para ti</span>}
                        {anime.formatoLabel && (
                            <span
                                className="tb-para-ti"
                                style={{
                                    background: isManga ? 'rgba(192, 132, 252, 0.16)' : 'rgba(56, 189, 248, 0.14)',
                                    color: isManga ? '#d8b4fe' : '#7dd3fc',
                                    borderColor: isManga ? 'rgba(192, 132, 252, 0.35)' : 'rgba(56, 189, 248, 0.3)',
                                }}
                            >
                                {anime.formatoLabel}
                            </span>
                        )}
                    </div>
                    <h3
                        className="tb-reco-titulo"
                        onClick={openTarget}
                        style={{ cursor: 'pointer' }}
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

// Invitación: una entrada de cine con su talón recortable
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

// "Busco anime parecido a…": nota adhesiva con 求む ("se busca")
function CuerpoBusqueda({ actividad: a, onSugerir }: { actividad: Actividad; onSugerir: (a: Actividad) => void }) {
    const b = a.busqueda!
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
                        {b.referenciasAnimes.map((refAnime) => (
                            <button
                                key={`${refAnime.mediaType || 'anime'}-${refAnime.anilistId || refAnime.malId}`}
                                type="button"
                                className="tb-nota-ref-pill"
                                onClick={() =>
                                    navigate(
                                        refAnime.mediaType === 'manga'
                                            ? `/manga/${refAnime.anilistId || refAnime.malId}`
                                            : `/anime/${refAnime.malId}`
                                    )
                                }
                                title={`Ver ficha de ${refAnime.titulo}`}
                            >
                                <img src={refAnime.imagenUrl} alt="" onError={alFallarPoster} />
                                <span>{refAnime.titulo}</span>
                            </button>
                        ))}
                    </div>
                ) : (
                    b.referencia && <span>Referencia: <strong>{b.referencia}</strong></span>
                )}
                <button type="button" className="ml-btn ml-btn-sm" onClick={() => onSugerir(a)}>
                    <Lightbulb size={14} /> Sugerir un anime
                </button>
            </div>
        </div>
    )
}

// Encuesta: se vota tocando una opción de anime; después se ven los porcentajes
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
            <p className="tb-encuesta-total">{total} {total === 1 ? 'voto' : 'votos'}{!votada && ' · toca un anime para votar'}</p>
        </div>
    )
}

// Logro: un sello hanko grande, como los de las tarjetas de sellos japonesas
function CuerpoHito({ actividad: a, onAgradecer }: { actividad: Actividad; onAgradecer: (id: string) => void }) {
    const h = a.hito!
    const Icono = h.icono === 'amistad' ? Handshake : h.icono === 'estrella' ? Star : Trophy
    const obra = h.obra
    return (
        <div className="tb-hito">
            <span className="tb-hito-sello" lang="ja" aria-hidden="true">{h.icono === 'amistad' ? '祝' : '達成'}</span>
            <div className="tb-hito-info">
                <h3 className="tb-hito-titulo"><Icono size={16} /> {h.titulo}</h3>
                <p>{h.descripcion}</p>
                {obra && (
                    <div className="mb-2">
                        <button
                            type="button"
                            className="tb-nota-ref-pill"
                            onClick={() =>
                                navigate(
                                    obra.mediaType === 'manga'
                                        ? `/manga/${obra.anilistId || obra.malId}`
                                        : `/anime/${obra.malId}`
                                )
                            }
                        >
                            <img src={obra.imagenUrl} alt="" onError={alFallarPoster} />
                            <span>
                                {obra.formatoLabel ? `${obra.formatoLabel}: ` : ''}
                                {obra.titulo}
                            </span>
                        </button>
                    </div>
                )}
                <BotonAgradecer a={a} onAgradecer={onAgradecer} textos={['Felicitar', '¡Felicitado!']} />
            </div>
        </div>
    )
}

// Estreno oficial de un anime que estaba en "Esperando su estreno"
function CuerpoEstreno({
    actividad: a,
    guardado: _guardado,
    onGuardar: _onGuardar,
    onAgradecer,
}: {
    actividad: Actividad
    guardado: boolean
    onGuardar: (a: Actividad) => void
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
