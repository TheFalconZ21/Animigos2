import React, { useEffect, useState, useMemo, useRef, useCallback } from 'react'
import { navigate } from '../../utils/navigation'
import { TrendingUp, TrendingDown, Minus, Calendar, Users, Award, Loader2, ArrowRight, Star } from 'lucide-react'
import { fetchAnimeScoreHistory, type AnimeScoreHistoryItem } from '../../services/catalogApi'
import type { ApiAnimeRelationItem } from '../../services/userListApi'

interface AnimeScoreHistoryChartProps {
    malId: number
    title?: string
    relations?: ApiAnimeRelationItem[]
    onSelectAnime?: (malId: number) => void
}

export const AnimeScoreHistoryChart: React.FC<AnimeScoreHistoryChartProps> = ({
    malId,
    title: _title,
    relations,
    onSelectAnime,
}) => {
    const [history, setHistory] = useState<AnimeScoreHistoryItem[]>([])
    const [isLoading, setIsLoading] = useState<boolean>(true)
    const [error, setError] = useState<string | null>(null)
    const [activeIndex, setActiveIndex] = useState<number | null>(null)
    const [isHovering, setIsHovering] = useState<boolean>(false)
    const svgRef = useRef<SVGSVGElement | null>(null)

    useEffect(() => {
        let isMounted = true
        setIsLoading(true)
        setError(null)
        setActiveIndex(null)
        setIsHovering(false)

        fetchAnimeScoreHistory(malId)
            .then((data) => {
                if (isMounted) {
                    setHistory(data)
                    setIsLoading(false)
                }
            })
            .catch((err) => {
                if (isMounted) {
                    setError(err.message || 'No se pudo cargar el historial.')
                    setIsLoading(false)
                }
            })

        return () => {
            isMounted = false
        }
    }, [malId])

    const validPoints = useMemo(() => {
        return history
            .filter((item) => item.score !== null && item.score !== undefined && !isNaN(Number(item.score)))
            .map((item) => ({
                ...item,
                numScore: Number(item.score),
            }))
    }, [history])

    const stats = useMemo(() => {
        if (validPoints.length === 0) return null

        const first = validPoints[0]
        const last = validPoints[validPoints.length - 1]
        const delta = Number((last.numScore - first.numScore).toFixed(2))

        let peak = validPoints[0]
        for (const pt of validPoints) {
            if (pt.numScore > peak.numScore) {
                peak = pt
            }
        }

        return { first, last, delta, peak }
    }, [validPoints])

    const resolvedIndex = useMemo(() => {
        if (validPoints.length === 0) return 0
        if (activeIndex !== null && activeIndex >= 0 && activeIndex < validPoints.length) {
            return activeIndex
        }
        return validPoints.length - 1
    }, [validPoints.length, activeIndex])

    const activePoint = validPoints[resolvedIndex] ?? null

    // Geometría ampliada y fluida del gráfico SVG
    const chartGeometry = useMemo(() => {
        if (validPoints.length < 2) return null

        const width = 820
        const height = 280
        const padLeft = 48
        const padRight = 28
        const padTop = 34
        const padBottom = 36

        const plotWidth = width - padLeft - padRight
        const plotHeight = height - padTop - padBottom

        const scores = validPoints.map((p) => p.numScore)
        let minScore = Math.min(...scores)
        let maxScore = Math.max(...scores)

        if (minScore === maxScore) {
            minScore = Math.max(0, minScore - 0.4)
            maxScore = Math.min(10, maxScore + 0.4)
        } else {
            const spread = maxScore - minScore
            const buffer = Math.max(0.06, spread * 0.22)
            minScore = Math.max(0, minScore - buffer)
            maxScore = Math.min(10, maxScore + buffer)
        }

        const scoreRange = maxScore - minScore

        const coords = validPoints.map((pt, i) => {
            const x = padLeft + (i / (validPoints.length - 1)) * plotWidth
            const y = padTop + plotHeight - ((pt.numScore - minScore) / scoreRange) * plotHeight
            return { x, y, pt, index: i }
        })

        // Curva Bézier cúbica suave (monotone-like tension)
        let linePath = `M ${coords[0].x} ${coords[0].y}`
        for (let i = 0; i < coords.length - 1; i++) {
            const current = coords[i]
            const next = coords[i + 1]
            const dx = (next.x - current.x) * 0.45
            linePath += ` C ${current.x + dx} ${current.y}, ${next.x - dx} ${next.y}, ${next.x} ${next.y}`
        }

        const baselineY = padTop + plotHeight
        const areaPath = `${linePath} L ${coords[coords.length - 1].x} ${baselineY} L ${coords[0].x} ${baselineY} Z`

        // 4 líneas horizontales limpias
        const gridSteps = 4
        const gridLines = Array.from({ length: gridSteps }).map((_, idx) => {
            const val = minScore + (idx / (gridSteps - 1)) * scoreRange
            const y = padTop + plotHeight - (idx / (gridSteps - 1)) * plotHeight
            return { val: val.toFixed(2), y }
        })

        return {
            width,
            height,
            padLeft,
            padRight,
            padTop,
            padBottom,
            plotWidth,
            plotHeight,
            baselineY,
            coords,
            linePath,
            areaPath,
            gridLines,
        }
    }, [validPoints])

    const updateNearestPoint = useCallback(
        (clientX: number) => {
            if (!svgRef.current || !chartGeometry) return
            const rect = svgRef.current.getBoundingClientRect()
            if (rect.width <= 0) return

            const relX = ((clientX - rect.left) / rect.width) * chartGeometry.width
            let bestIdx = 0
            let bestDist = Infinity
            for (const c of chartGeometry.coords) {
                const dist = Math.abs(c.x - relX)
                if (dist < bestDist) {
                    bestDist = dist
                    bestIdx = c.index
                }
            }
            setActiveIndex(bestIdx)
            setIsHovering(true)
        },
        [chartGeometry]
    )

    if (isLoading) {
        return (
            <div className="py-5 d-flex flex-column align-items-center justify-content-center gap-2 text-secondary">
                <Loader2 size={20} style={{ animation: 'spin 1s linear infinite', color: 'var(--cat-acento, #a855f7)' }} />
                <span className="small font-mono" style={{ fontSize: '0.76rem' }}>
                    Consultando histórico de puntuación...
                </span>
            </div>
        )
    }

    const prequel = relations?.find(
        (r) => r.relation_type?.toUpperCase() === 'PREQUEL' && r.mal_id
    )

    if (error || validPoints.length === 0) {
        return (
            <div className="py-4 text-center d-flex flex-column align-items-center gap-2">
                <span className="small text-secondary" style={{ fontSize: '0.82rem' }}>
                    {validPoints.length === 0
                        ? 'Este anime aún no registra suficientes cortes históricos en la base de datos.'
                        : error}
                </span>
                {prequel && prequel.mal_id && (
                    <button
                        type="button"
                        onClick={() =>
                            onSelectAnime
                                ? onSelectAnime(prequel.mal_id!)
                                : navigate(`/anime/${prequel.mal_id}`)
                        }
                        className="btn btn-sm d-inline-flex align-items-center gap-2 mt-1"
                        style={{
                            background: 'rgba(168, 85, 247, 0.12)',
                            border: '1px solid rgba(168, 85, 247, 0.32)',
                            color: 'var(--cat-acento, #c084fc)',
                            fontSize: '0.76rem',
                            borderRadius: '8px',
                            padding: '5px 12px',
                        }}
                    >
                        {prequel.image_url && (
                            <img
                                src={prequel.image_url}
                                alt=""
                                style={{ width: 18, height: 24, objectFit: 'cover', borderRadius: 3 }}
                            />
                        )}
                        <span>
                            Ver histórico de su precuela: <strong>{prequel.title}</strong>
                        </span>
                        <ArrowRight size={13} />
                    </button>
                )}
            </div>
        )
    }

    if (validPoints.length === 1) {
        const single = validPoints[0]
        return (
            <div className="d-flex flex-column gap-3 py-1">
                <div className="d-flex align-items-center justify-content-between flex-wrap gap-2">
                    <div className="d-flex align-items-center gap-2">
                        <Calendar size={15} style={{ color: 'var(--cat-acento, #a855f7)' }} />
                        <span className="small text-white">
                            Corte inicial ({single.period_label}):{' '}
                            <strong style={{ color: '#fcd34d' }}>
                                ★ {single.numScore.toFixed(2)}
                            </strong>
                        </span>
                    </div>
                    <span className="anime-history-range-pill">
                        1 registro disponible (Estreno / Secuela)
                    </span>
                </div>

                {prequel && prequel.mal_id && (
                    <div className="pt-2 border-top border-dark d-flex align-items-center justify-content-between flex-wrap gap-2">
                        <span className="small text-secondary" style={{ fontSize: '0.78rem' }}>
                            Para analizar la trayectoria histórica completa de la franquicia:
                        </span>
                        <button
                            type="button"
                            onClick={() =>
                                onSelectAnime
                                    ? onSelectAnime(prequel.mal_id!)
                                    : navigate(`/anime/${prequel.mal_id}`)
                            }
                            className="btn btn-sm d-inline-flex align-items-center gap-2"
                            style={{
                                background: 'rgba(168, 85, 247, 0.12)',
                                border: '1px solid rgba(168, 85, 247, 0.32)',
                                color: 'var(--cat-acento, #c084fc)',
                                fontSize: '0.76rem',
                                borderRadius: '8px',
                                padding: '5px 12px',
                            }}
                            title={`Ver histórico de ${prequel.title}`}
                        >
                            {prequel.image_url && (
                                <img
                                    src={prequel.image_url}
                                    alt=""
                                    style={{ width: 16, height: 22, objectFit: 'cover', borderRadius: 3 }}
                                />
                            )}
                            <span>
                                Ver histórico de la precuela: <strong>{prequel.title}</strong>
                            </span>
                            <ArrowRight size={13} />
                        </button>
                    </div>
                )}
            </div>
        )
    }

    const activeCoord = chartGeometry?.coords[resolvedIndex] ?? null
    const tooltipLeftPct =
        activeCoord && chartGeometry
            ? Math.min(82, Math.max(18, (activeCoord.x / chartGeometry.width) * 100))
            : 50

    const deltaFromStart =
        activePoint && stats
            ? Number((activePoint.numScore - stats.first.numScore).toFixed(2))
            : 0

    // Evitar solapamiento de etiquetas X cuando hay muchos cortes
    const maxLabels = 7
    const labelStep = Math.max(1, Math.ceil(validPoints.length / maxLabels))

    return (
        <div className="anime-history-root">
            {/* Cabecera limpia con KPIs en línea (sin cajas anidadas) */}
            <div className="anime-history-header">
                <div className="anime-history-title-group">
                    <div className="anime-history-title-row">
                        <h3 className="anime-profile-section-heading mb-0 d-flex align-items-center gap-2">
                            <TrendingUp size={15} style={{ color: 'var(--cat-acento, #a855f7)' }} />
                            <span>Evolución Histórica de Nota</span>
                        </h3>
                        {stats && (
                            <span className="anime-history-range-pill">
                                {stats.first.period_label} — {stats.last.period_label}
                            </span>
                        )}
                    </div>
                    <span className="small text-secondary" style={{ fontSize: '0.75rem' }}>
                        Desliza el cursor sobre el gráfico para explorar cada corte registrado en MyAnimeList.
                    </span>
                </div>

                {stats && (
                    <div className="anime-history-stats-strip">
                        <div className="anime-history-stat">
                            <span className="anime-history-stat-label">Inicial ({stats.first.period_label})</span>
                            <span className="anime-history-stat-value">
                                <Star size={12} style={{ color: '#a1a1aa' }} />
                                {stats.first.numScore.toFixed(2)}
                            </span>
                        </div>
                        <div className="anime-history-stat">
                            <span className="anime-history-stat-label">Actual ({stats.last.period_label})</span>
                            <span className="anime-history-stat-value" style={{ color: '#fcd34d' }}>
                                <Star size={12} fill="#fcd34d" color="#fcd34d" />
                                {stats.last.numScore.toFixed(2)}
                            </span>
                        </div>
                        <div className="anime-history-stat">
                            <span className="anime-history-stat-label">Pico máximo</span>
                            <span className="anime-history-stat-value">
                                ★ {stats.peak.numScore.toFixed(2)}
                            </span>
                        </div>
                        <div className="anime-history-stat">
                            <span className="anime-history-stat-label">Variación</span>
                            <span
                                className={`anime-history-stat-value ${
                                    stats.delta > 0
                                        ? 'text-success'
                                        : stats.delta < 0
                                        ? 'text-danger'
                                        : 'text-secondary'
                                }`}
                            >
                                {stats.delta > 0 ? (
                                    <TrendingUp size={13} />
                                ) : stats.delta < 0 ? (
                                    <TrendingDown size={13} />
                                ) : (
                                    <Minus size={13} />
                                )}
                                {stats.delta > 0 ? `+${stats.delta.toFixed(2)}` : stats.delta.toFixed(2)}
                            </span>
                        </div>
                    </div>
                )}
            </div>

            {/* Lienzo del Gráfico SVG Interactivo (sin caja extra anidada) */}
            {chartGeometry && activeCoord && activePoint && (
                <div
                    className="anime-history-stage"
                    onMouseMove={(e) => updateNearestPoint(e.clientX)}
                    onMouseLeave={() => {
                        setIsHovering(false)
                        setActiveIndex(null)
                    }}
                    onTouchMove={(e) => {
                        if (e.touches[0]) updateNearestPoint(e.touches[0].clientX)
                    }}
                >
                    {/* Tooltip flotante dinámico */}
                    <div
                        className="anime-history-tooltip"
                        style={{
                            left: `${tooltipLeftPct}%`,
                            transform: 'translateX(-50%)',
                            opacity: isHovering ? 1 : 0,
                        }}
                    >
                        <div className="d-flex align-items-center justify-content-between gap-3 mb-1">
                            <span className="small fw-semibold text-secondary font-mono" style={{ fontSize: '0.7rem' }}>
                                {activePoint.period_label}
                            </span>
                            {activePoint.rank && (
                                <span
                                    className="badge font-mono"
                                    style={{
                                        fontSize: '0.64rem',
                                        background: 'rgba(252, 211, 77, 0.14)',
                                        color: '#fcd34d',
                                        border: '1px solid rgba(252, 211, 77, 0.3)',
                                    }}
                                >
                                    Rank #{activePoint.rank}
                                </span>
                            )}
                        </div>
                        <div className="d-flex align-items-baseline gap-2">
                            <span className="fw-bold text-white font-mono" style={{ fontSize: '1.18rem' }}>
                                ★ {activePoint.numScore.toFixed(2)}
                            </span>
                            {resolvedIndex > 0 && (
                                <span
                                    className={`font-mono fw-semibold ${
                                        deltaFromStart > 0
                                            ? 'text-success'
                                            : deltaFromStart < 0
                                            ? 'text-danger'
                                            : 'text-secondary'
                                    }`}
                                    style={{ fontSize: '0.7rem' }}
                                >
                                    {deltaFromStart > 0 ? `+${deltaFromStart.toFixed(2)}` : deltaFromStart.toFixed(2)} vs inicio
                                </span>
                            )}
                        </div>
                        {(activePoint.scored_by > 0 || activePoint.members > 0) && (
                            <div className="d-flex align-items-center gap-2 mt-1 text-secondary font-mono" style={{ fontSize: '0.67rem' }}>
                                {activePoint.scored_by > 0 && (
                                    <span>{activePoint.scored_by.toLocaleString()} votos</span>
                                )}
                                {activePoint.scored_by > 0 && activePoint.members > 0 && <span>·</span>}
                                {activePoint.members > 0 && (
                                    <span>{activePoint.members.toLocaleString()} miembros</span>
                                )}
                            </div>
                        )}
                    </div>

                    <svg
                        ref={svgRef}
                        viewBox={`0 0 ${chartGeometry.width} ${chartGeometry.height}`}
                        className="anime-history-svg"
                        style={{ cursor: 'crosshair' }}
                    >
                        <defs>
                            <linearGradient id={`scoreAreaGrad-${malId}`} x1="0" y1="0" x2="0" y2="1">
                                <stop offset="0%" stopColor="var(--cat-acento, #a855f7)" stopOpacity="0.28" />
                                <stop offset="55%" stopColor="#fcd34d" stopOpacity="0.08" />
                                <stop offset="100%" stopColor="#fcd34d" stopOpacity="0.0" />
                            </linearGradient>
                            <linearGradient id={`scoreLineGrad-${malId}`} x1="0" y1="0" x2="1" y2="0">
                                <stop offset="0%" stopColor="var(--cat-acento, #a855f7)" />
                                <stop offset="50%" stopColor="#d8b4fe" />
                                <stop offset="100%" stopColor="#fcd34d" />
                            </linearGradient>
                            <filter id={`scoreGlow-${malId}`} x="-10%" y="-20%" width="120%" height="140%">
                                <feGaussianBlur stdDeviation="3" result="blur" />
                                <feMerge>
                                    <feMergeNode in="blur" />
                                    <feMergeNode in="SourceGraphic" />
                                </feMerge>
                            </filter>
                        </defs>

                        {/* Líneas guía horizontales */}
                        {chartGeometry.gridLines.map((gl, i) => (
                            <g key={i}>
                                <line
                                    x1={chartGeometry.padLeft}
                                    y1={gl.y}
                                    x2={chartGeometry.width - chartGeometry.padRight}
                                    y2={gl.y}
                                    stroke="rgba(255, 255, 255, 0.06)"
                                    strokeDasharray="3,4"
                                />
                                <text
                                    x={chartGeometry.padLeft - 10}
                                    y={gl.y + 4}
                                    fill="rgba(255, 255, 255, 0.42)"
                                    fontSize="11"
                                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                                    textAnchor="end"
                                >
                                    {gl.val}
                                </text>
                            </g>
                        ))}

                        {/* Área sombreada bajo la curva */}
                        <path d={chartGeometry.areaPath} fill={`url(#scoreAreaGrad-${malId})`} />

                        {/* Curva principal con brillo sutil */}
                        <path
                            d={chartGeometry.linePath}
                            fill="none"
                            stroke={`url(#scoreLineGrad-${malId})`}
                            strokeWidth="3"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            filter={`url(#scoreGlow-${malId})`}
                        />

                        {/* Línea guía vertical reactiva (crosshair) */}
                        <line
                            x1={activeCoord.x}
                            y1={chartGeometry.padTop - 4}
                            x2={activeCoord.x}
                            y2={chartGeometry.baselineY}
                            stroke="rgba(255, 255, 255, 0.22)"
                            strokeWidth="1"
                            strokeDasharray="3,3"
                            style={{ transition: 'x1 0.16s cubic-bezier(0.16, 1, 0.3, 1), x2 0.16s cubic-bezier(0.16, 1, 0.3, 1)' }}
                        />

                        {/* Puntos base y etiquetas del eje X */}
                        {chartGeometry.coords.map(({ x, y, pt, index }) => {
                            const isActive = index === resolvedIndex
                            const isFirst = index === 0
                            const isLast = index === chartGeometry.coords.length - 1
                            const showLabel = isFirst || isLast || index % labelStep === 0 || isActive

                            return (
                                <g key={index}>
                                    {showLabel && (
                                        <text
                                            x={x}
                                            y={chartGeometry.height - 10}
                                            fill={isActive ? '#ffffff' : 'rgba(255, 255, 255, 0.42)'}
                                            fontSize="11"
                                            fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                                            fontWeight={isActive ? '700' : '400'}
                                            textAnchor="middle"
                                            style={{ transition: 'fill 0.15s ease' }}
                                        >
                                            {pt.period_label}
                                        </text>
                                    )}

                                    {/* Halo animado en el punto activo */}
                                    {isActive && (
                                        <circle
                                            cx={x}
                                            cy={y}
                                            r={13}
                                            fill="rgba(252, 211, 77, 0.18)"
                                            style={{ transition: 'all 0.18s cubic-bezier(0.16, 1, 0.3, 1)' }}
                                        />
                                    )}

                                    <circle
                                        cx={x}
                                        cy={y}
                                        r={isActive ? 6 : 3.5}
                                        fill={isActive ? '#ffffff' : '#fcd34d'}
                                        stroke={isActive ? '#a855f7' : '#0d0d14'}
                                        strokeWidth={isActive ? 3 : 1.8}
                                        style={{ transition: 'all 0.16s cubic-bezier(0.16, 1, 0.3, 1)' }}
                                    />
                                </g>
                            )
                        })}
                    </svg>
                </div>
            )}

            {/* Pie limpio sincronizado con el punto activo */}
            {activePoint && (
                <div className="anime-history-footer font-mono">
                    <div className="d-flex align-items-center gap-2">
                        <Calendar size={13} className="text-secondary" />
                        <span className="text-white fw-bold">{activePoint.period_label}</span>
                        <span className="text-secondary">·</span>
                        <span className="fw-bold" style={{ color: '#fcd34d' }}>
                            ★ {activePoint.numScore.toFixed(2)}
                        </span>
                        <span className="text-secondary" style={{ fontSize: '0.72rem' }}>
                            ({validPoints.length} {validPoints.length === 1 ? 'corte' : 'cortes'})
                        </span>
                    </div>

                    <div className="d-flex align-items-center flex-wrap gap-3">
                        {activePoint.scored_by > 0 && (
                            <span className="d-inline-flex align-items-center gap-1" title="Usuarios que calificaron este título">
                                <Users size={12} />
                                {activePoint.scored_by.toLocaleString()} votos
                            </span>
                        )}
                        {activePoint.members > 0 && (
                            <span>{activePoint.members.toLocaleString()} miembros</span>
                        )}
                        {activePoint.rank && (
                            <span className="text-white d-inline-flex align-items-center gap-1 fw-semibold">
                                <Award size={12} style={{ color: '#fcd34d' }} />
                                Rank #{activePoint.rank}
                            </span>
                        )}
                    </div>
                </div>
            )}
        </div>
    )
}
