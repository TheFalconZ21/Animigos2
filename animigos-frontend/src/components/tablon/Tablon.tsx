import { useEffect, useMemo, useState } from 'react'
import { navigate } from '../../utils/navigation'
import { Globe, MessagesSquare, Music2, Newspaper, Users } from 'lucide-react'
import { useTablon } from '../../hooks/useTablon'
import { useHorario } from '../../hooks/useCalendario'
import { useAhora } from '../../hooks/useAhora'
import { useMyList } from '../../hooks/useMyList'
import { useAuth } from '../../context/AuthContext'
import {
    filtrarActividades,
    type Actividad,
    type AmigoActivoAhora,
    type AnimeResumen,
    type FeedScope,
    type FiltroTablon,
} from '../../services/feedApi'
import { fetchMyMangaList, upsertMyMangaEntry } from '../../services/mangaApi'
import { TablonBanner, type PosterBanner } from './TablonBanner'
import { NoticiaFijada } from './NoticiaFijada'
import { Publicacion } from './Publicacion'
import { PostFeedbackDialog } from './PostFeedbackDialog'
import { AmigosViendoAhora } from './AmigosViendoAhora'
import { SalasLateral } from './SalasLateral'
import { PublicarDialog, type Borrador, type ModoPublicar } from './PublicarDialog'
import { PestanaNoticias } from './PestanaNoticias'
import { PestanaRankingsMusicales } from './PestanaRankingsMusicales'
import { HoyEnEmision } from './HoyEnEmision'
import { AgendaInicioWidget } from './AgendaInicioWidget'
import { BannerRotativo } from './BannerRotativo'
import { FondoAfiches } from './FondoAfiches'
import { ReportDialog, type ReportTarget } from '../shared/ReportDialog'
import type { ReportContentType } from '../../services/reportsApi'
import '../mi-lista/mi-lista.css'
import './tablon.css'

type Seccion = 'actividad' | 'noticias' | 'rankings-musicales'

const FILTROS: { id: FiltroTablon; label: string; soloConSesion?: boolean }[] = [
    { id: 'todo', label: 'Todo' },
    { id: 'mios', label: 'Solo míos', soloConSesion: true },
    { id: 'recomendaciones', label: 'Recomendaciones' },
    { id: 'invitaciones', label: 'Invitaciones' },
    { id: 'publicaciones', label: 'Encuestas, metas y logros' },
]

const abrirLogin = () => (document.getElementById('loginDialog') as HTMLDialogElement | null)?.showModal()

export function Tablon() {
    const [scope, setScope] = useState<FeedScope>('friends')
    const tablon = useTablon(scope)
    const horario = useHorario()
    const ahora = useAhora()
    const { filas, agregarAnime } = useMyList()
    const { isAuthenticated, user } = useAuth()
    const [seccion, setSeccion] = useState<Seccion>('actividad')
    const [filtro, setFiltro] = useState<FiltroTablon>('todo')
    const [borrador, setBorrador] = useState<Borrador | null>(null)
    const [reportTarget, setReportTarget] = useState<ReportTarget | null>(null)
    const [feedbackPostId, setFeedbackPostId] = useState<string | null>(null)
    const [idsMangaEnLista, setIdsMangaEnLista] = useState<Set<number>>(new Set())

    useEffect(() => {
        if (!isAuthenticated) {
            setIdsMangaEnLista(new Set())
            return
        }
        let cancelled = false
        fetchMyMangaList()
            .then((res) => {
                if (cancelled) return
                const next = new Set<number>()
                for (const entry of res.entries ?? []) {
                    if (entry.anilist_id) next.add(entry.anilist_id)
                    if (entry.manga_id) next.add(entry.manga_id)
                }
                setIdsMangaEnLista(next)
            })
            .catch(() => {
                if (!cancelled) setIdsMangaEnLista(new Set())
            })
        return () => {
            cancelled = true
        }
    }, [isAuthenticated])

    const reportarPublicacion = (a: Actividad) => {
        let contentType: ReportContentType = 'other'
        let contextLabel = 'El Tablón'
        let excerpt = ''

        if (a.tipo === 'recomendacion_directa' || a.tipo === 'recomendacion_general') {
            contentType = 'recommendation'
            contextLabel = 'El Tablón · Recomendación'
            excerpt = `${a.recomendacion?.anime.titulo || ''}: ${a.recomendacion?.nota || ''}`.trim()
        } else if (a.tipo === 'busco_anime' || a.tipo === 'busco_manga') {
            contentType = 'suggestion'
            contextLabel = a.tipo === 'busco_manga' ? 'El Tablón · Pedido de Manga/NL' : 'El Tablón · Sugerencia / Búsqueda'
            excerpt = a.busqueda?.pedido || ''
        } else if (a.tipo === 'encuesta') {
            contentType = 'poll'
            contextLabel = 'El Tablón · Encuesta'
            excerpt = a.encuesta?.pregunta || ''
        } else if (a.tipo === 'invitacion_sala') {
            contentType = 'other'
            contextLabel = 'El Tablón · Invitación a sala'
            excerpt = a.invitacion?.nombreSala || ''
        } else if (a.tipo === 'coleccion') {
            contentType = 'recommendation'
            contextLabel = 'El Tablón · Colección curada'
            excerpt = a.coleccion?.titulo || ''
        }

        setReportTarget({
            contentType,
            reportedUsername: a.autor.usuario || a.autor.nombre,
            targetId: `tablon_${a.id}`,
            targetExcerpt: excerpt,
            contextLabel,
        })
    }

    const idsEnLista = useMemo(() => new Set(isAuthenticated ? filas.map((f) => f.malId) : []), [filas, isAuthenticated])
    const visibles = filtrarActividades(tablon.actividades, filtro, user?.username)
    const feedbackPost = useMemo(
        () => (feedbackPostId ? tablon.actividades.find((x) => x.id === feedbackPostId) ?? null : null),
        [feedbackPostId, tablon.actividades]
    )
    const salasEsperando = tablon.salas.filter((s) => s.status === 'voting' || s.status === 'candidates').length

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

    const publicar = (b: Borrador) => (isAuthenticated ? setBorrador(b) : abrirLogin())

    const guardarMangaId = async (anilistId: number) => {
        if (!isAuthenticated) return abrirLogin()
        try {
            await upsertMyMangaEntry({ anilist_id: anilistId, status: 'pendiente' })
            setIdsMangaEnLista((prev) => {
                const next = new Set(prev)
                next.add(anilistId)
                return next
            })
        } catch (err) {
            console.error('Error al guardar manga/novela desde tablón:', err)
        }
    }

    const guardar = (a: Actividad) => {
        if (!isAuthenticated) return abrirLogin()
        const rec = a.recomendacion
        if (!rec) return
        const kind = rec.manga?.mediaKind || rec.anime.mediaKind || 'anime'
        if (kind === 'manga' || kind === 'novel') {
            const targetId = rec.manga?.anilistId || rec.anime.anilistId || rec.anime.malId
            guardarMangaId(targetId)
            return
        }
        agregarAnime({ malId: rec.anime.malId, estado: 'pendiente', nota: null, episodiosVistos: 0, favorito: false, tags: [] }).catch((err) => {
            console.error('Error al guardar anime desde tablón:', err)
        })
    }

    const guardarAnimeResumen = (anime: AnimeResumen) => {
        if (!isAuthenticated) return abrirLogin()
        if (anime.mediaKind === 'manga' || anime.mediaKind === 'novel') {
            guardarMangaId(anime.anilistId || anime.malId)
            return
        }
        agregarAnime({ malId: anime.malId, estado: 'pendiente', nota: null, episodiosVistos: 0, favorito: false, tags: [] }).catch((err) => {
            console.error('Error al guardar anime desde tablón:', err)
        })
    }

    const guardarAmigoActivo = (item: AmigoActivoAhora) => {
        if (!isAuthenticated) return abrirLogin()
        if (item.mediaKind === 'anime') {
            agregarAnime({ malId: item.mediaId, estado: 'pendiente', nota: null, episodiosVistos: 0, favorito: false, tags: [] }).catch((err) => {
                console.error('Error al añadir anime desde activos:', err)
            })
        } else {
            guardarMangaId(item.mediaId)
        }
    }

    const sugerir = (a: Actividad) => {
        const esManga = a.tipo === 'busco_manga'
        publicar({
            modo: 'recomendar',
            mediaKind: a.busqueda?.mediaKind || (esManga ? 'manga' : 'anime'),
            destinatarioId: a.autor.usuario,
            respuestaAId: a.id,
            nota: `Por lo que pediste (“${(a.busqueda?.pedido || '').slice(0, 60)}…”), te sugiero este:`,
        })
    }

    const handleImportarColeccion = async (actividadId: string) => {
        if (!isAuthenticated) return abrirLogin()
        await tablon.importarColeccion(actividadId)
    }

    const handleProgresoMeta = async (actividadId: string, delta: number) => {
        if (!isAuthenticated) return abrirLogin()
        await tablon.actualizarMetaAmigos({ actividadId, delta })
    }

    const entrarSala = (codigo?: string) => {
        navigate(codigo ? `/sala/${codigo}` : '/listas')
    }

    return (
        <section className="ml-root tb-root">
            <FondoAfiches />

            <div className="container pb-5">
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
                                    ['rankings-musicales', 'Rankings Musicales', 0, Music2],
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

                        {seccion === 'rankings-musicales' && <PestanaRankingsMusicales />}

                        {seccion === 'actividad' && (
                            <div className="ml-panel">
                                {isAuthenticated && (
                                    <AmigosViendoAhora
                                        items={tablon.amigosActivos}
                                        friendsCount={tablon.amigosCount}
                                        cargando={tablon.cargandoAmigosActivos}
                                        enListaAnime={(id) => idsEnLista.has(id)}
                                        enListaManga={(id) => idsMangaEnLista.has(id)}
                                        onGuardar={guardarAmigoActivo}
                                    />
                                )}

                                <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
                                    <div className="ml-chips" role="group" aria-label="Filtrar la actividad" style={{ flexWrap: 'wrap' }}>
                                        {FILTROS.filter((f) => !f.soloConSesion || isAuthenticated).map(({ id, label }) => (
                                            <button key={id} type="button" className="ml-chip" aria-pressed={filtro === id} onClick={() => setFiltro(id)}>
                                                {label} <span className="ml-chip-num">{filtrarActividades(tablon.actividades, id, user?.username).length}</span>
                                            </button>
                                        ))}
                                    </div>

                                    {isAuthenticated && (
                                        <div className="ml-segmentado tb-scope-switch" role="group" aria-label="Alcance del tablón">
                                            <button
                                                type="button"
                                                aria-pressed={scope === 'friends'}
                                                onClick={() => setScope('friends')}
                                            >
                                                <Users size={13} /> Mis Amigos
                                            </button>
                                            <button
                                                type="button"
                                                aria-pressed={scope === 'all'}
                                                onClick={() => setScope('all')}
                                            >
                                                <Globe size={13} /> Comunidad
                                            </button>
                                        </div>
                                    )}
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
                                            enMiLista={(malId) => idsEnLista.has(malId)}
                                            enMiListaManga={(anilistId) => idsMangaEnLista.has(anilistId)}
                                            onGuardar={guardar}
                                            onAgradecer={tablon.agradecer}
                                            onVotar={tablon.votarEncuesta}
                                            onSugerir={sugerir}
                                            onEntrarSala={entrarSala}
                                            onImportarColeccion={handleImportarColeccion}
                                            onProgresoMeta={handleProgresoMeta}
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
                                        {scope === 'friends' && isAuthenticated
                                            ? 'Tus amigos aún no han publicado aquí. Puedes cambiar a “Comunidad” o publicar algo primero.'
                                            : 'Nada por aquí todavía. ¡Sé el primero en publicar!'}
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
                onMeta={tablon.publicarMetaAmigos}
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
