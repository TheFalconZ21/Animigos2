import React, { useEffect, useMemo, useState } from 'react'
import { BookOpen, Clock, Flame, Loader2, PieChart as PieChartIcon } from 'lucide-react'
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

    const formatoRangoHoras = (minH?: number, maxH?: number) => {
        const a = Number(minH || 0)
        const b = Number(maxH || 0)
        if (a <= 0 && b <= 0) return '0 h'
        const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1))
        return `~${fmt(a)}–${fmt(b)} h`
    }

    const conAtraso = useMemo(
        () =>
            (data?.items || []).filter((it) =>
                isNovel ? (it.pending_volumes ?? 0) > 0 : it.pending_chapters > 0
            ),
        [data?.items, isNovel]
    )

    const displayedItems = subvista === 'atrasados' ? conAtraso : data?.items || []

    const handleQuickRead = async (item: MangaAgendaItem) => {
        if (isNovel) {
            const nextVol = (item.volumes_read ?? 0) + 1
            try {
                await updateMyMangaEntry(item.entry_id, { volumes_read: nextVol })
                setData((prev) => {
                    if (!prev) return prev
                    const nextItems = prev.items.map((it) => {
                        if (it.entry_id !== item.entry_id) return it
                        const nextPendingVols = Math.max(0, (it.pending_volumes ?? 0) - 1)
                        return {
                            ...it,
                            volumes_read: nextVol,
                            pending_volumes: nextPendingVols,
                            estimated_hours_min: Number((nextPendingVols * 3.5).toFixed(1)),
                            estimated_hours_max: Number((nextPendingVols * 5.0).toFixed(1)),
                            estimated_minutes: nextPendingVols * 240,
                        }
                    })
                    const totalPendingVols = nextItems.reduce((acc, it) => acc + (it.pending_volumes ?? 0), 0)
                    return {
                        ...prev,
                        items: nextItems,
                        total_pending_volumes: totalPendingVols,
                        estimated_hours_min: Number((totalPendingVols * 3.5).toFixed(1)),
                        estimated_hours_max: Number((totalPendingVols * 5.0).toFixed(1)),
                        estimated_catchup_minutes: totalPendingVols * 240,
                    }
                })
            } catch (err) {
                console.error(err)
            }
            return
        }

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
                        estimated_minutes: nextPending * 6,
                    }
                })
                const totalPending = nextItems.reduce((acc, it) => acc + it.pending_chapters, 0)
                return {
                    ...prev,
                    items: nextItems,
                    total_pending_chapters: totalPending,
                    estimated_catchup_minutes: totalPending * 6,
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
                <span className="agenda-eyebrow">Tareas Pendientes</span>
                <h1 className="agenda-title">
                    {isNovel ? 'Agenda de Novelas Ligeras' : 'Agenda de Mangas'}
                </h1>
                <p className="agenda-sub">
                    {isNovel
                        ? 'Monitorea tus novelas ligeras en lectura por volumen y revisa el rango estimado de horas para ponerte al día.'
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
                            <div className="agenda-kpi-val">
                                {isNovel ? (data?.total_pending_volumes ?? 0) : (data?.total_pending_chapters ?? 0)}
                            </div>
                            <div className="agenda-kpi-label">
                                {isNovel ? 'Volúmenes de Atraso' : 'Caps de Atraso Totales'}
                            </div>
                            <div className="agenda-kpi-subtext">
                                {isNovel
                                    ? (conAtraso.length === 1 ? '1 novela con retraso' : `${conAtraso.length} novelas con retraso`)
                                    : (conAtraso.length === 1 ? '1 obra con retraso' : `${conAtraso.length} obras con retraso`)}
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
                            <div className="agenda-kpi-subtext">
                                {isNovel ? 'Novelas ligeras en curso' : 'Todas tus obras en curso'}
                            </div>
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
                                {isNovel
                                    ? formatoRangoHoras(data?.estimated_hours_min, data?.estimated_hours_max)
                                    : formatoTiempo(data?.estimated_catchup_minutes ?? 0)}
                            </div>
                            <div className="agenda-kpi-label">Tiempo Estimado</div>
                            <div className="agenda-kpi-subtext">
                                {isNovel ? 'Aprox. 3.5–5 h por volumen' : 'Para ponerte al día'}
                            </div>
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
                            ? isNovel
                                ? 'Novelas con Volúmenes Pendientes'
                                : 'Obras con Capítulos Pendientes'
                            : subvista === 'siguiendo'
                              ? isNovel
                                  ? 'Todas tus Novelas en Lectura'
                                  : 'Todas tus Obras en Lectura'
                              : isNovel
                                ? 'Desglose Estimado por Volumen'
                                : 'Desglose de Tiempo de Lectura'}
                    </span>
                    <span className="agenda-subview-badge">
                        {displayedItems.length} {isNovel ? 'novelas' : 'obras'}
                    </span>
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
                        {isNovel
                            ? 'Marca cualquier novela ligera como "Leyendo" en tu lista para seguir sus volúmenes aquí.'
                            : 'Marca cualquier obra como "Leyendo" en tu lista para seguir sus capítulos aquí.'}
                    </p>
                </div>
            ) : (
                <div className="d-flex flex-column gap-2.5">
                    {displayedItems.map((item) => {
                        const pendingVols = item.pending_volumes ?? 0
                        return (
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
                                            {isNovel ? (
                                                <>
                                                    Volúmenes leídos: <strong className="text-white">{item.volumes_read ?? 0}</strong>
                                                    {item.known_total_volumes ? ` / ${item.known_total_volumes}` : ''}
                                                    {' · '}
                                                    {pendingVols > 0 ? (
                                                        <span className="text-warning fw-semibold">
                                                            {pendingVols} {pendingVols === 1 ? 'vol pendiente' : 'vols pendientes'} ({formatoRangoHoras(item.estimated_hours_min, item.estimated_hours_max)} aprox.)
                                                        </span>
                                                    ) : (
                                                        <span className="text-success fw-semibold">Al día</span>
                                                    )}
                                                </>
                                            ) : (
                                                <>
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
                                                </>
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
                                    {isNovel ? '+1 Vol leído' : '+1 Cap leído'}
                                </button>
                            </div>
                        )
                    })}
                </div>
            )}
        </div>
    )
}
