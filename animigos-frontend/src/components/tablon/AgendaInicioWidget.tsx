/**
 * Widget de Agenda para la pantalla de Inicio / Tablón Social (Pilar 1.2 y 1.3 de AGENTS.md).
 * Muestra el contador de capítulos pendientes en emisión ordenados por atraso en el dashboard.
 */

import { CalendarCheck, CheckCircle2, ChevronRight } from 'lucide-react'
import { useAgenda } from '../../hooks/useAgenda'
import { alFallarPoster } from '../mi-lista/mi-lista-data'
import type { AgendaItem } from '../../services/agendaApi'
import { handleSpaLinkClick } from '../../utils/navigation'

interface AgendaInicioWidgetProps {
    onVerAgenda: () => void
    onOpenAnimeDetail?: (malId: number) => void
}

export function AgendaInicioWidget({ onVerAgenda, onOpenAnimeDetail }: AgendaInicioWidgetProps) {
    const { summary, items, isAuthenticated, incrementEpisode, isLoading } = useAgenda()

    if (!isAuthenticated) return null

    // Tomar los 3 animes con mayor retraso
    const topAtrasados = items.filter((item) => item.episodes_behind > 0).slice(0, 3)

    return (
        <aside className="tb-lateral tb-agenda-widget mb-4" aria-label="Agenda de pendientes">
            <header className="tb-lateral-cabecera tb-agenda-cabecera">
                <h2 className="tb-lateral-titulo tb-agenda-titulo">
                    <CalendarCheck size={16} />
                    <span>Mi Agenda de Emisión</span>
                </h2>
            </header>

            {isLoading ? (
                <div className="tb-esqueleto" aria-label="Cargando agenda" />
            ) : items.length === 0 ? (
                <div className="p-3 text-center">
                    <p className="small text-secondary mb-2">No tienes animes en emisión en tu agenda.</p>
                    <a
                        href="/agenda"
                        className="ml-btn ml-btn-sm w-100 justify-content-center text-decoration-none"
                        onClick={(e) => handleSpaLinkClick(e, onVerAgenda)}
                    >
                        Explorar estrenos
                    </a>
                </div>
            ) : topAtrasados.length === 0 ? (
                <div className="p-3 text-center">
                    <div className="d-inline-flex p-2 rounded-circle bg-success bg-opacity-10 text-success mb-2">
                        <CheckCircle2 size={20} />
                    </div>
                    <div className="small fw-bold text-white mb-1">¡Estás al día con todos tus estrenos!</div>
                    <p className="text-secondary small mb-2">
                        Sigues {summary.total_series} animes en emisión sin atrasos.
                    </p>
                    <a
                        href="/agenda"
                        className="ml-btn ml-btn-sm w-100 justify-content-center text-decoration-none"
                        onClick={(e) => handleSpaLinkClick(e, onVerAgenda)}
                    >
                        Ver mi agenda
                    </a>
                </div>
            ) : (
                <>
                    <div className="tb-agenda-kpi">
                        <span className="tb-agenda-kpi-label">Atraso acumulado</span>
                        <span className="tb-agenda-kpi-pill">
                            {summary.total_episodes_behind} caps pendientes
                        </span>
                    </div>

                    <ul className="tb-hoy tb-agenda-lista">
                        {topAtrasados.map((item: AgendaItem) => (
                            <li key={item.entry_id}>
                                <a
                                    href={`/anime/${item.mal_id}`}
                                    onClick={(e) => handleSpaLinkClick(e, () => onOpenAnimeDetail?.(item.mal_id))}
                                    title="Ver ficha del anime"
                                    className="d-block flex-shrink-0"
                                >
                                    <img
                                        src={item.image_url}
                                        alt={item.title}
                                        loading="lazy"
                                        onError={alFallarPoster}
                                    />
                                </a>
                                <div className="tb-agenda-item-info">
                                    <a
                                        href={`/anime/${item.mal_id}`}
                                        className="tb-hoy-titulo text-decoration-none"
                                        onClick={(e) => handleSpaLinkClick(e, () => onOpenAnimeDetail?.(item.mal_id))}
                                        title={item.title_english || item.title}
                                        style={{ cursor: 'pointer' }}
                                    >
                                        {item.title_english || item.title}
                                    </a>
                                    <span className="tb-hoy-meta">
                                        Cap. <strong>{item.episodes_watched}</strong> de {item.latest_episode} ·{' '}
                                        <span className="tb-agenda-faltan">Faltan {item.episodes_behind}</span>
                                    </span>
                                </div>
                                <button
                                    type="button"
                                    className="tb-agenda-btn-sumar"
                                    title="Marcar siguiente capítulo como visto"
                                    onClick={() => incrementEpisode(item)}
                                >
                                    +1
                                </button>
                            </li>
                        ))}
                    </ul>

                    <a
                        href="/agenda"
                        className="ml-btn ml-btn-sm w-100 tb-agenda-ver-todos text-decoration-none"
                        onClick={(e) => handleSpaLinkClick(e, onVerAgenda)}
                    >
                        Ver todos ({items.length} en emisión) <ChevronRight size={14} />
                    </a>
                </>
            )}
        </aside>
    )
}

