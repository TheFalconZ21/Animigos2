import { useMemo, useState } from 'react'
import { navigate } from '../../utils/navigation'
import { MessagesSquare, Newspaper } from 'lucide-react'
import { useTablon } from '../../hooks/useTablon'
import { useHorario } from '../../hooks/useCalendario'
import { useAhora } from '../../hooks/useAhora'
import { useMyList } from '../../hooks/useMyList'
import { useMyMangaList } from '../../hooks/useMyMangaList'
import { useAuth } from '../../context/AuthContext'
import { filtrarActividades, type Actividad, type AnimeResumen, type FiltroTablon } from '../../services/feedApi'
import { TablonBanner, type PosterBanner } from './TablonBanner'
import { NoticiaFijada } from './NoticiaFijada'
import { Publicacion } from './Publicacion'
import { PostFeedbackDialog } from './PostFeedbackDialog'
import { SalasLateral } from './SalasLateral'
import { PublicarDialog, type Borrador, type ModoPublicar } from './PublicarDialog'
import { PestanaNoticias } from './PestanaNoticias'
import { HoyEnEmision } from './HoyEnEmision'
import { AgendaInicioWidget } from './AgendaInicioWidget'
import { BannerRotativo } from './BannerRotativo'
import { FondoAfiches } from './FondoAfiches'
import { ReportDialog, type ReportTarget } from '../shared/ReportDialog'
import type { ReportContentType } from '../../services/reportsApi'
import '../mi-lista/mi-lista.css'
import './tablon.css'

// ============================================================
// EL TABLÓN (回覧板) — Dashboard social de Animigos
// Reutiliza el sistema visual de Mi Lista (clases ml-) y agrega
// las piezas propias del tablón con el prefijo tb-.
// ============================================================

type Seccion = 'actividad' | 'noticias'

const FILTROS: { id: FiltroTablon; label: string; soloConSesion?: boolean }[] = [
    { id: 'todo', label: 'Todo' },
    { id: 'mios', label: 'Solo míos', soloConSesion: true },
    { id: 'recomendaciones', label: 'Recomendaciones' },
    { id: 'invitaciones', label: 'Invitaciones' },
    { id: 'publicaciones', label: 'Encuestas y logros' },
]

const abrirLogin = () => (document.getElementById('loginDialog') as HTMLDialogElement | null)?.showModal()

export function Tablon() {
    const tablon = useTablon()
    const horario = useHorario()
    const ahora = useAhora()
    const { filas, agregarAnime } = useMyList()
    const { entriesByAnilistId: mangaEntriesByAnilistId, agregarManga } = useMyMangaList()
    const { isAuthenticated, user } = useAuth()
    const [seccion, setSeccion] = useState<Seccion>('actividad')
    const [filtro, setFiltro] = useState<FiltroTablon>('todo')
    const [borrador, setBorrador] = useState<Borrador | null>(null)
    const [reportTarget, setReportTarget] = useState<ReportTarget | null>(null)
    const [feedbackPostId, setFeedbackPostId] = useState<string | null>(null)

    const reportarPublicacion = (a: Actividad) => {
        let contentType: ReportContentType = 'other'
        let contextLabel = 'El Tablón'
        let excerpt = ''

        if (a.tipo === 'recomendacion_directa' || a.tipo === 'recomendacion_general') {
            contentType = 'recommendation'
            contextLabel = 'El Tablón · Recomendación'
            excerpt = `${a.recomendacion?.anime.titulo || ''}: ${a.recomendacion?.nota || ''}`.trim()
        } else if (a.tipo === 'busco_anime') {
            contentType = 'suggestion'
            contextLabel = 'El Tablón · Sugerencia / Búsqueda'
            excerpt = a.busqueda?.pedido || ''
        } else if (a.tipo === 'encuesta') {
            contentType = 'poll'
            contextLabel = 'El Tablón · Encuesta'
            excerpt = a.encuesta?.pregunta || ''
        } else if (a.tipo === 'invitacion_sala') {
            contentType = 'other'
            contextLabel = 'El Tablón · Invitación a sala'
            excerpt = a.invitacion?.nombreSala || ''
        }

        setReportTarget({
            contentType,
            reportedUsername: a.autor.usuario || a.autor.nombre,
            targetId: `tablon_${a.id}`,
            targetExcerpt: excerpt,
            contextLabel,
        })
    }

    // Sin sesión no hay lista propia: no marcamos nada como "En tu lista"
    const idsEnLista = useMemo(() => new Set(isAuthenticated ? filas.map((f) => f.malId) : []), [filas, isAuthenticated])
    const visibles = filtrarActividades(tablon.actividades, filtro, user?.username)
    const feedbackPost = useMemo(
        () => (feedbackPostId ? tablon.actividades.find((x) => x.id === feedbackPostId) ?? null : null),
        [feedbackPostId, tablon.actividades]
    )
    const salasEsperando = tablon.salas.filter((s) => s.status === 'voting' || s.status === 'candidates').length

    // Portadas del corcho: animes recomendados reales en el tablón (sin datos falsos)
    const posters = useMemo<PosterBanner[]>(() => {
        const recomendados = tablon.actividades
            .filter((a) => a.recomendacion)
            .map((a) => ({
                clave: `r${a.recomendacion!.anime.malId}-${a.id}`,
                titulo: a.recomendacion!.anime.titulo,
                imagenUrl: a.recomendacion!.anime.imagenUrl,
            }))
        const unicos = new Map(recomendados.map((p) => [p.titulo, p]))
        return [...unicos.values()].slice(0, 5)
    }, [tablon.actividades])

    // Publicar requiere sesión; si no hay, se abre el login
    const publicar = (b: Borrador) => (isAuthenticated ? setBorrador(b) : abrirLogin())

    const guardar = (a: Actividad) => {
        if (!isAuthenticated) return abrirLogin()
        const obra = a.recomendacion!.anime
        if (obra.mediaType === 'manga' || obra.anilistId) {
            agregarManga({
                anilist_id: obra.anilistId || obra.malId,
                status: 'pendiente',
                title: obra.titulo,
                image_url: obra.imagenUrl,
            }).catch((err) => {
                console.error('Error al guardar manga desde tablón:', err)
            })
            return
        }
        agregarAnime({ malId: obra.malId, estado: 'pendiente', nota: null, episodiosVistos: 0, favorito: false, tags: [] }).catch((err) => {
            console.error('Error al guardar anime desde tablón:', err)
        })
    }

    const guardarAnimeResumen = (anime: AnimeResumen) => {
        if (!isAuthenticated) return abrirLogin()
        if (anime.mediaType === 'manga' || anime.anilistId) {
            agregarManga({
                anilist_id: anime.anilistId || anime.malId,
                status: 'pendiente',
                title: anime.titulo,
                image_url: anime.imagenUrl,
            }).catch((err) => {
                console.error('Error al guardar manga desde tablón:', err)
            })
            return
        }
        agregarAnime({ malId: anime.malId, estado: 'pendiente', nota: null, episodiosVistos: 0, favorito: false, tags: [] }).catch((err) => {
            console.error('Error al guardar anime desde tablón:', err)
        })
    }

    // Responder a un "busco anime": recomendación directa al autor, enlazada al post original
    const sugerir = (a: Actividad) =>
        publicar({
            modo: 'recomendar',
            destinatarioId: a.autor.usuario,
            respuestaAId: a.id,
            nota: `Por lo que pediste (“${a.busqueda!.pedido.slice(0, 60)}…”), te sugiero este:`,
        })

    const entrarSala = (codigo?: string) => {
        navigate(codigo ? `/sala/${codigo}` : '/listas')
    }

    return (
        <section className="ml-root tb-root">
            <FondoAfiches />

            <div className="container pb-5">
                {/* Recuadro principal: alterna cada 15 s entre el tablón y las noticias del día */}
                <BannerRotativo
                    noticias={tablon.noticias}
                    ahora={ahora}
                    onVerTodas={() => setSeccion('noticias')}
                    bannerTablon={
                        <TablonBanner
                            posters={posters}
                            publicacionesHoy={tablon.actividades.length}
                            salasEsperando={salasEsperando}
                            onPublicar={(modo: ModoPublicar) => publicar({ modo })}
                        />
                    }
                />

                <div className="tb-grid">
                    <div className="tb-principal">
                        <div className="ml-tabs tb-filtros" role="tablist" aria-label="Secciones del tablón">
                            {(
                                [
                                    ['actividad', 'Actividad', tablon.actividades.length, MessagesSquare],
                                    ['noticias', 'Noticias', tablon.noticias.length, Newspaper],
                                ] as const
                            ).map(([id, label, num, Icono]) => (
                                <button key={id} type="button" role="tab" className="ml-tab" aria-selected={seccion === id} onClick={() => setSeccion(id)}>
                                    <Icono size={15} /> {label}
                                    {num > 0 && <span className="ml-tab-num">{num}</span>}
                                </button>
                            ))}
                        </div>

                        {seccion === 'noticias' && (
                            <PestanaNoticias
                                noticias={tablon.noticias}
                                cargando={tablon.cargandoNoticias}
                                error={tablon.errorNoticias}
                                actualizando={tablon.actualizandoNoticias}
                                onActualizar={tablon.refrescarNoticias}
                            />
                        )}

                        {seccion === 'actividad' && (
                            <div className="ml-panel">
                                <div className="ml-chips mb-3" role="group" aria-label="Filtrar la actividad">
                                    {FILTROS.filter((f) => !f.soloConSesion || isAuthenticated).map(({ id, label }) => (
                                        <button key={id} type="button" className="ml-chip" aria-pressed={filtro === id} onClick={() => setFiltro(id)}>
                                            {label} <span className="ml-chip-num">{filtrarActividades(tablon.actividades, id, user?.username).length}</span>
                                        </button>
                                    ))}
                                </div>

                                {filtro === 'todo' && tablon.noticias.length > 0 && (
                                    <NoticiaFijada
                                        noticias={tablon.noticias}
                                        actualizando={tablon.actualizandoNoticias}
                                        onActualizar={tablon.refrescarNoticias}
                                        onVerTodas={() => setSeccion('noticias')}
                                    />
                                )}

                                {tablon.cargandoFeed && <div className="tb-esqueleto tb-esqueleto-post" aria-label="Cargando publicaciones" />}
                                {tablon.errorFeed && <p className="ml-vacio">No pudimos cargar el tablón: {tablon.errorFeed}</p>}

                                <div className="tb-feed">
                                    {visibles.map((a) => (
                                        <Publicacion
                                            key={a.id}
                                            actividad={a}
                                            enMiLista={(malId, obra) =>
                                                obra?.mediaType === 'manga' || obra?.anilistId
                                                    ? isAuthenticated &&
                                                      mangaEntriesByAnilistId.has(obra.anilistId || malId)
                                                    : idsEnLista.has(malId)
                                            }
                                            onGuardar={guardar}
                                            onAgradecer={tablon.agradecer}
                                            onVotar={tablon.votarEncuesta}
                                            onSugerir={sugerir}
                                            onEntrarSala={entrarSala}
                                            onReportar={reportarPublicacion}
                                            onVerFeedback={(act) => setFeedbackPostId(act.id)}
                                            esPropia={Boolean(
                                                user?.username &&
                                                a.autor.usuario &&
                                                a.autor.usuario.toLowerCase() === user.username.toLowerCase()
                                            )}
                                        />
                                    ))}
                                </div>

                                {!tablon.cargandoFeed && visibles.length === 0 && (
                                    <div className="ml-vacio">
                                        <div className="ml-kaomoji">(・・;)</div>
                                        Nada por aquí todavía. ¡Sé el primero en publicar!
                                    </div>
                                )}
                            </div>
                        )}
                    </div>

                    <div className="tb-columna">
                        <AgendaInicioWidget onVerAgenda={() => { navigate('/agenda') }} />
                        <SalasLateral salas={tablon.salas} cargando={tablon.cargandoSalas} error={tablon.errorSalas} onEntrar={entrarSala} />
                        <HoyEnEmision
                            emisiones={horario.emisiones}
                            cargando={horario.cargando}
                            onVerSemana={() => { navigate('/calendario') }}
                        />
                    </div>
                </div>
            </div>

            <PublicarDialog
                borrador={borrador}
                onCerrar={() => setBorrador(null)}
                onRecomendar={tablon.publicarRecomendacion}
                onBuscar={tablon.publicarBusqueda}
                onEncuesta={tablon.publicarEncuesta}
                onHito={tablon.publicarHito}
            />

            <ReportDialog target={reportTarget} onClose={() => setReportTarget(null)} />

            <PostFeedbackDialog
                actividad={feedbackPost}
                todasActividades={tablon.actividades}
                enMiLista={(malId) => idsEnLista.has(malId)}
                onGuardarAnime={guardarAnimeResumen}
                onCerrar={() => setFeedbackPostId(null)}
            />
        </section>
    )
}
