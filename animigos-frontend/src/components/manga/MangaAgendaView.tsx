import React, { useEffect, useMemo, useState } from 'react'
import { BookOpen, CalendarCheck, Clock, Flame, Loader2, PieChart as PieChartIcon } from 'lucide-react'
import {
    fetchMangaAgenda,
    updateMyMangaEntry,
    type MangaAgendaItem,
    type MangaAgendaResponse,
} from '../../services/mangaApi'
import '../agenda/agenda.css'

interface MangaAgendaViewProps {
    mode?: 'manga' | 'novel'
    onOpenMangaDetail: (mangaId: number) => void
}

export const MangaAgendaView: React.FC<MangaAgendaViewProps> = ({
    mode = 'manga',
    onOpenMangaDetail,
}) => {
    const isNovel = mode === 'novel'
    const [data, setData] = useState<MangaAgendaResponse | null>(null)
    const [loading, setLoading] = useState(true)
    const [subvista, setSubvista] = useState<'atrasados' | 'siguiendo' | 'tiempo'>('atrasados')

    const loadAgenda = async () => {
        setLoading(true)
        try {
            const res = await fetchMangaAgenda(mode)
            setData(res)
        } catch (err) {
            console.error(err)
        } finally {
            setLoading(false)
        }
    }

    useEffect(() => {
        loadAgenda()
    }, [mode])

    const formatoTiempo = (minutos: number) => {
        if (!minutos || minutos <= 0) return '0 min'
        if (minutos < 60) return `${minutos} min`
        const horas = Math.floor(minutos / 60)
        const resto = minutos % 60
        return resto > 0 ? `${horas}h ${resto}m` : `${horas} h`
    }

    const conAtraso = useMemo(
        () => (data?.items || []).filter((it) => it.pending_chapters > 0),
        [data?.items]
    )

    const displayedItems = subvista === 'atrasados' ? conAtraso : data?.items || []

    const handleQuickRead = async (item: MangaAgendaItem) => {
        const nextChap = item.chapters_read + 1
        try {
            await updateMyMangaEntry(item.entry_id, { chapters_read: nextChap })
            setData((prev) => {
                if (!prev) return prev
                const nextItems = prev.items.map((it) => {
                    if (it.entry_id !== item.entry_id) return it
                    const nextPending = Math.max(0, it.pending_chapters - 1)
                    return {
                        ...it,
                        chapters_read: nextChap,
                        pending_chapters: nextPending,
                        estimated_minutes: nextPending * (isNovel ? 12 : 6),
                    }
                })
                const totalPending = nextItems.reduce((acc, it) => acc + it.pending_chapters, 0)
                return {
                    ...prev,
                    items: nextItems,
                    total_pending_chapters: totalPending,
                    estimated_catchup_minutes: totalPending * (isNovel ? 12 : 6),
                }
            })
        } catch (err) {
            console.error(err)
        }
    }

    return (
        <div className="agenda-root container">
            {/* Cabecera idéntica a AgendaView */}
            <header className="agenda-header">
                <span className="agenda-eyebrow">
                    <CalendarCheck size={16} />
                    Tareas Pendientes
                </span>
                <h1 className="agenda-title">
                    {isNovel ? 'Agenda de Novelas Ligeras' : 'Agenda de Capítulos'}
                </h1>
                <p className="agenda-sub">
                    {isNovel
                        ? 'Monitorea tus novelas ligeras en lectura, mantén al día tus capítulos y revisa cuánto te falta para ponerte al día.'
                        : 'Monitorea tus mangas, manhwas y manhuas en lectura, mantén al día tu contador de capítulos y revisa cuántos te faltan.'}
                </p>

                {/* 3 KPI Cards interactivos idénticos a AgendaView */}
                <div className="agenda-kpi-grid">
                    <div
                        className={`agenda-kpi-card ${subvista === 'atrasados' ? 'kpi-active' : ''}`}
                        onClick={() => setSubvista('atrasados')}
                    >
                        <div className="agenda-kpi-icon">
                            <Flame size={24} />
                        </div>
                        <div>
                            <div className="agenda-kpi-val">{data?.total_pending_chapters ?? 0}</div>
                            <div className="agenda-kpi-label">Caps de Atraso Totales</div>
                            <div className="agenda-kpi-subtext">
                                {conAtraso.length === 1 ? '1 obra con retraso' : `${conAtraso.length} obras con retraso`}
                            </div>
                        </div>
                        {subvista === 'atrasados' && <span className="agenda-kpi-active-pill">Viendo</span>}
                    </div>

                    <div
                        className={`agenda-kpi-card ${subvista === 'siguiendo' ? 'kpi-active' : ''}`}
                        onClick={() => setSubvista('siguiendo')}
                    >
                        <div className="agenda-kpi-icon text-info">
                            <Clock size={24} />
                        </div>
                        <div>
                            <div className="agenda-kpi-val">{data?.total_following ?? 0}</div>
                            <div className="agenda-kpi-label">En Lectura Activa</div>
                            <div className="agenda-kpi-subtext">Todas tus obras en curso</div>
                        </div>
                        {subvista === 'siguiendo' && <span className="agenda-kpi-active-pill">Viendo</span>}
                    </div>

                    <div
                        className={`agenda-kpi-card ${subvista === 'tiempo' ? 'kpi-active' : ''}`}
                        onClick={() => setSubvista('tiempo')}
                    >
                        <div className="agenda-kpi-icon text-warning">
                            <PieChartIcon size={24} />
                        </div>
                        <div>
                            <div className="agenda-kpi-val">
                                {formatoTiempo(data?.estimated_catchup_minutes ?? 0)}
                            </div>
                            <div className="agenda-kpi-label">Tiempo Estimado</div>
                            <div className="agenda-kpi-subtext">Para ponerte al día</div>
                        </div>
                        {subvista === 'tiempo' && <span className="agenda-kpi-active-pill">Viendo</span>}
                    </div>
                </div>
            </header>

            <div className="agenda-subview-header">
                <h2 className="agenda-subview-title">
                    <Flame size={18} className="text-warning" />
                    <span>
                        {subvista === 'atrasados'
                            ? 'Obras con Capítulos Pendientes'
                            : subvista === 'siguiendo'
                              ? 'Todas tus Obras en Lectura'
                              : 'Desglose de Tiempo de Lectura'}
                    </span>
                    <span className="agenda-subview-badge">{displayedItems.length} obras</span>
                </h2>
            </div>

            {loading ? (
                <div className="text-center py-5">
                    <Loader2 size={28} className="text-secondary" style={{ animation: 'spin 1s linear infinite' }} />
                </div>
            ) : displayedItems.length === 0 ? (
                <div className="agenda-empty-card text-center py-5">
                    <BookOpen size={34} className="text-secondary mb-2" />
                    <div className="text-white fw-bold mb-1">
                        {subvista === 'atrasados'
                            ? '¡Estás completamente al día!'
                            : 'No tienes obras en estado "Leyendo" todavía'}
                    </div>
                    <p className="small text-secondary mb-0">
                        Marca cualquier obra como "Leyendo" en tu lista para seguir sus capítulos aquí.
                    </p>
                </div>
            ) : (
                <div className="d-flex flex-column gap-2.5">
                    {displayedItems.map((item) => (
                        <div key={item.entry_id} className="agenda-card">
                            <div
                                className="d-flex align-items-center gap-3 flex-grow-1"
                                style={{ cursor: 'pointer', minWidth: 0 }}
                                onClick={() => onOpenMangaDetail(item.anilist_id || item.manga_id)}
                            >
                                <img
                                    src={item.image_url}
                                    alt={item.title}
                                    style={{ width: 52, height: 74, objectFit: 'cover', borderRadius: 8, flexShrink: 0 }}
                                />
                                <div style={{ minWidth: 0 }}>
                                    <div className="fw-bold text-white text-truncate">{item.title}</div>
                                    <div className="small text-secondary mt-0.5">
                                        Leídos: <strong className="text-white">{item.chapters_read}</strong>
                                        {item.latest_chapter ? ` / Cap. ${item.latest_chapter}` : ''}
                                        {' · '}
                                        {item.pending_chapters > 0 ? (
                                            <span className="text-warning fw-semibold">
                                                {item.pending_chapters} pendientes (~{formatoTiempo(item.estimated_minutes)})
                                            </span>
                                        ) : (
                                            <span className="text-success fw-semibold">Al día</span>
                                        )}
                                    </div>
                                </div>
                            </div>

                            <button
                                type="button"
                                onClick={() => handleQuickRead(item)}
                                className="btn btn-sm fw-bold px-3 py-2 rounded-3"
                                style={{
                                    background: isNovel ? '#f59e0b' : '#10b981',
                                    color: '#06130e',
                                    border: 'none',
                                    whiteSpace: 'nowrap',
                                }}
                            >
                                +1 Cap leído
                            </button>
                        </div>
                    ))}
                </div>
            )}
        </div>
    )
}
