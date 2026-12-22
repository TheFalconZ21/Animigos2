import { useMemo, useState } from 'react'
import { CalendarDays, Clapperboard } from 'lucide-react'
import { useHorario, useLanzamientos } from '../../hooks/useCalendario'
import { useMyList } from '../../hooks/useMyList'
import { useAuth } from '../../context/AuthContext'
import { useAhora } from '../../hooks/useAhora'
import { dentroDe, horaLocal } from '../../shared/tiempo'
import { alFallarPoster } from '../mi-lista/mi-lista-data'
import { fetchCatalogAnimes } from '../../services/catalogApi'
import { type Lanzamiento, type Emision } from '../../services/scheduleApi'
import { navigate } from '../../utils/navigation'
import { EstaSemana } from './EstaSemana'
import { ProximosLanzamientos } from './ProximosLanzamientos'
import '../mi-lista/mi-lista.css'
import '../tablon/tablon.css'
import './calendario.css'

// ============================================================
// CALENDARIO DE ANIME (番組表)
// Episodios de la semana y próximos lanzamientos, con datos reales
// de AniList a través del backend. Reutiliza el sistema visual de Mi Lista.
// ============================================================

type Pestana = 'semana' | 'lanzamientos'

export function Calendario({
    onOpenAnimeDetail,
}: {
    onOpenAnimeDetail?: (malId: number) => void
} = {}) {
    const horario = useHorario()
    const proximos = useLanzamientos()
    const { filas, agregarAnime, actualizar } = useMyList()
    const { isAuthenticated } = useAuth()
    const ahora = useAhora() / 1000
    const [pestana, setPestana] = useState<Pestana>('semana')

    const idsEnLista = useMemo(() => new Set(isAuthenticated ? filas.map((f) => f.malId) : []), [filas, isAuthenticated])
    const enMiLista = (malId: number | null) => malId !== null && idsEnLista.has(malId)
    const siguiente = horario.emisiones.filter((e) => e.emiteEn > ahora).sort((a, b) => a.emiteEn - b.emiteEn)[0]

    const abrirFichaAnime = async (malId: number | null | undefined, titulo?: string) => {
        let targetMalId = malId && malId > 0 ? malId : null

        if (!targetMalId && titulo) {
            try {
                const searchRes = await fetchCatalogAnimes({ q: titulo, page_size: 1, ordering: '-popularity' })
                if (searchRes?.results?.length > 0) {
                    targetMalId = searchRes.results[0].mal_id
                }
            } catch {
                // Silencioso
            }
        }

        if (!targetMalId) return
        if (onOpenAnimeDetail) {
            onOpenAnimeDetail(targetMalId)
        } else {
            navigate(`/anime/${targetMalId}`)
        }
        window.scrollTo({ top: 0, behavior: 'smooth' })
    }

    const handleSeleccionarEmision = (e: Emision) => {
        void abrirFichaAnime(e.malId, e.tituloRomaji || e.titulo)
    }

    const handleSeleccionarLanzamiento = (l: Lanzamiento) => {
        void abrirFichaAnime(l.malId, l.titulo)
    }

    const handleMarcarEsperando = async (l: Lanzamiento) => {
        if (!isAuthenticated) {
            const dialog = document.getElementById('loginDialog') as HTMLDialogElement | null
            dialog?.showModal()
            return
        }
        const mid = l.malId ?? l.id
        const existing = filas.find((f) => f.malId === mid)
        try {
            if (existing) {
                if (existing.estado === 'esperando') {
                    void abrirFichaAnime(existing.malId, l.titulo)
                } else {
                    await actualizar(mid, { estado: 'esperando' })
                }
            } else {
                await agregarAnime({
                    malId: mid,
                    estado: 'esperando',
                    nota: null,
                    episodiosVistos: 0,
                    favorito: false,
                    tags: [],
                })
            }
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Error al guardar en Mi Lista'
            if (msg.includes('iniciar sesión') || msg.includes('credenciales')) {
                const dialog = document.getElementById('loginDialog') as HTMLDialogElement | null
                dialog?.showModal()
            }
            console.error('Error al marcar esperando:', err)
        }
    }

    return (
        <section className="ml-root cal-root">
            <div className="container pb-5">
                <header className="ml-header cal-header">
                    <div className="ml-header-info">
                        <span className="ml-eyebrow">Calendario</span>
                        <h1 className="ml-titulo">Calendario de anime</h1>
                        <p className="ml-sub">
                            <strong>{horario.emisiones.length}</strong> episodios esta semana · <strong>{proximos.lanzamientos.length}</strong> lanzamientos próximos
                            <br />Todos los horarios están en tu hora local.
                        </p>
                    </div>

                    {/* Ficha: el próximo episodio en salir */}
                    <aside className="ml-ficha-lista" aria-label="Próximo episodio">
                        <div className="ml-ficha-lista-cuerpo">
                            {siguiente ? (
                                <div
                                    className="cal-siguiente cal-siguiente-interactive"
                                    onClick={() => handleSeleccionarEmision(siguiente)}
                                    role="button"
                                    tabIndex={0}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter' || e.key === ' ') {
                                            e.preventDefault()
                                            handleSeleccionarEmision(siguiente)
                                        }
                                    }}
                                    title="Ver ficha de este anime"
                                >
                                    <img src={siguiente.imagenUrl} alt="" onError={alFallarPoster} />
                                    <div style={{ minWidth: 0 }}>
                                        <span className="cal-siguiente-label">Próximo en salir</span>
                                        <strong className="cal-siguiente-titulo">{siguiente.titulo}</strong>
                                        <span className="cal-siguiente-cuando">
                                            Ep. {siguiente.episodio} · {horaLocal(siguiente.emiteEn)} · {dentroDe(siguiente.emiteEn)}
                                        </span>
                                    </div>
                                </div>
                            ) : (
                                <p className="small m-0">{horario.cargando ? 'Consultando horario…' : 'Sin emisiones próximas.'}</p>
                            )}
                        </div>
                        <span className="ml-lomo" lang="ja" aria-hidden="true">番組表</span>
                    </aside>

                    <div className="ml-header-tabs">
                        <div className="ml-tabs" role="tablist" aria-label="Secciones del calendario">
                            <button type="button" role="tab" className="ml-tab" aria-selected={pestana === 'semana'} onClick={() => setPestana('semana')}>
                                <CalendarDays size={15} /> Esta semana <span className="ml-tab-num">{horario.emisiones.length}</span>
                            </button>
                            <button type="button" role="tab" className="ml-tab" aria-selected={pestana === 'lanzamientos'} onClick={() => setPestana('lanzamientos')}>
                                <Clapperboard size={15} /> Próximos lanzamientos <span className="ml-tab-num">{proximos.lanzamientos.length}</span>
                            </button>
                        </div>
                    </div>
                </header>

                {pestana === 'semana' && (
                    <EstaSemana
                        emisiones={horario.emisiones}
                        cargando={horario.cargando}
                        error={horario.error}
                        enMiLista={enMiLista}
                        onSeleccionarAnime={handleSeleccionarEmision}
                    />
                )}
                {pestana === 'lanzamientos' && (
                    <ProximosLanzamientos
                        lanzamientos={proximos.lanzamientos}
                        cargando={proximos.cargando}
                        error={proximos.error}
                        enMiLista={enMiLista}
                        filas={filas}
                        onSeleccionarAnime={handleSeleccionarLanzamiento}
                        onMarcarEsperando={handleMarcarEsperando}
                    />
                )}
            </div>
        </section>
    )
}
