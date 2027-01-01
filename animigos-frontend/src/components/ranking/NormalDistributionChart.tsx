import React, { useMemo, useRef, useState } from 'react'
import { Compass, Layers, Sparkles, TrendingUp, Users } from 'lucide-react'
import type {
    RankingCurrentUserSummary,
    RankingDistributionStats,
} from '../../services/rankingApi'
import { USER_TIERS, getUserTier, type OtakuTier } from '../../utils/userTiers'
import { resolveMediaUrl } from '../../utils/mediaUrl'
import { navigate } from '../../utils/navigation'

export interface RankingChartPinUser {
    user_id: number
    rank: number
    username: string
    display_name: string
    avatar_url: string
    value: number
    tierHours: number
    is_friend?: boolean
    is_current_user?: boolean
}

interface NormalDistributionChartProps {
    distribution: RankingDistributionStats
    currentUser: RankingCurrentUserSummary | null
    scopeLabel: string
    isFriendsScope?: boolean
    users?: RankingChartPinUser[]
    unitLabel?: string
    hoursPerUnit?: number
    accentColor?: string
}

function normalPdf(x: number, mean: number, std: number): number {
    const z = (x - mean) / std
    return Math.exp(-0.5 * z * z) / (std * Math.sqrt(2 * Math.PI))
}

/** Aproximación rápida de CDF normal estándar (Abramowitz & Stegun) para percentil en vivo al pasar el cursor */
function normalCdf(x: number, mean: number, std: number): number {
    const z = (x - mean) / Math.max(1e-6, std)
    const t = 1 / (1 + 0.2316419 * Math.abs(z))
    const d = 0.3989423 * Math.exp((-z * z) / 2)
    const prob =
        d *
        t *
        (0.3193815 +
            t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))))
    return z > 0 ? 1 - prob : prob
}

export const NormalDistributionChart: React.FC<NormalDistributionChartProps> = ({
    distribution,
    currentUser,
    scopeLabel,
    isFriendsScope = false,
    users = [],
    unitLabel = 'h',
    hoursPerUnit = 1,
    accentColor,
}) => {
    const { mean_hours, std_dev_hours, median_hours, total_users, max_hours } = distribution
    const [viewMode, setViewMode] = useState<'curve' | 'tiers'>('curve')
    const [hoverValue, setHoverValue] = useState<number | null>(null)
    const [cursorFocusPct, setCursorFocusPct] = useState<number | null>(null)
    const [activePinId, setActivePinId] = useState<number | null>(null)
    const svgRef = useRef<SVGSVGElement | null>(null)
    const svgWrapRef = useRef<HTMLDivElement | null>(null)

    const minSafeStd = unitLabel === 'h' ? 25 : 45
    const effectiveStd = Math.max(std_dev_hours, minSafeStd)

    const userHoursEquivalent = currentUser
        ? currentUser.total_hours * hoursPerUnit
        : null
    const userTier =
        userHoursEquivalent !== null ? getUserTier(userHoursEquivalent) : null
    const highlightColor =
        accentColor || userTier?.color || 'var(--theme-acento, #a78bfa)'

    // Siguiente rango Otaku para motivar de forma amigable
    const nextTierInfo = useMemo((): {
        nextTier: OtakuTier
        remainingUnits: number
        progressPct: number
    } | null => {
        if (!currentUser || userHoursEquivalent === null || !userTier) return null
        const nextIdx = USER_TIERS.findIndex((t) => t.tier === userTier.tier + 1)
        if (nextIdx < 0) return null
        const nextT = USER_TIERS[nextIdx]
        const spanHours = Math.max(1, nextT.minHours - userTier.minHours)
        const gainedHours = Math.max(0, userHoursEquivalent - userTier.minHours)
        const progressPct = Math.min(99, Math.max(4, Math.round((gainedHours / spanHours) * 100)))
        const remainingHours = Math.max(0.5, nextT.minHours - userHoursEquivalent)
        const remainingUnits = Math.max(1, Math.ceil(remainingHours / Math.max(0.05, hoursPerUnit)))
        return { nextTier: nextT, remainingUnits, progressPct }
    }, [currentUser, userHoursEquivalent, userTier, hoursPerUnit])

    // Amigo más cercano por encima del usuario para darle toque social
    const rivalFriend = useMemo(() => {
        if (!currentUser || users.length === 0) return null
        const aheadFriends = users
            .filter((u) => u.is_friend && !u.is_current_user && u.value > currentUser.total_hours)
            .sort((a, b) => a.value - b.value)
        return aheadFriends[0] || null
    }, [currentUser, users])

    const chart = useMemo(() => {
        const width = 780
        const height = 278
        const padLeft = 42
        const padRight = 30
        const padTop = 58
        const padBottom = 46
        const plotW = width - padLeft - padRight
        const plotH = height - padTop - padBottom

        const minDomain = Math.max(0, Math.floor(mean_hours - 2.8 * effectiveStd))
        const rawMax = Math.max(
            mean_hours + 3 * effectiveStd,
            max_hours * 1.06,
            currentUser ? currentUser.total_hours + effectiveStd * 0.65 : 0,
            unitLabel === 'h' ? 100 : 160
        )
        const maxDomain = Math.ceil(rawMax / 10) * 10
        const domainSpan = Math.max(1, maxDomain - minDomain)

        const toX = (val: number) => padLeft + ((val - minDomain) / domainSpan) * plotW
        const toValue = (svgX: number) => {
            const ratio = Math.min(1, Math.max(0, (svgX - padLeft) / plotW))
            return minDomain + ratio * domainSpan
        }

        const steps = 130
        const peakY = normalPdf(mean_hours, mean_hours, effectiveStd) || 1
        const toY = (pdfVal: number) => padTop + plotH - (pdfVal / peakY) * (plotH * 0.86)

        const points: Array<{ x: number; y: number; v: number }> = []
        for (let i = 0; i <= steps; i++) {
            const v = minDomain + (i / steps) * domainSpan
            const y = toY(normalPdf(v, mean_hours, effectiveStd))
            points.push({ x: toX(v), y, v })
        }

        const linePath = points
            .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
            .join(' ')

        const baseY = padTop + plotH
        const fullAreaPath = `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${baseY.toFixed(1)} L ${points[0].x.toFixed(1)} ${baseY.toFixed(1)} Z`

        let userAreaPath = ''
        let userX = 0
        let userY = baseY
        if (currentUser) {
            const clampedV = Math.min(maxDomain, Math.max(minDomain, currentUser.total_hours))
            userX = toX(clampedV)
            userY = toY(normalPdf(clampedV, mean_hours, effectiveStd))
            const leftPts = points.filter((p) => p.v <= clampedV)
            leftPts.push({ x: userX, y: userY, v: clampedV })
            if (leftPts.length >= 2) {
                const subLine = leftPts
                    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
                    .join(' ')
                userAreaPath = `${subLine} L ${userX.toFixed(1)} ${baseY.toFixed(1)} L ${leftPts[0].x.toFixed(1)} ${baseY.toFixed(1)} Z`
            }
        }

        const meanClamped = Math.min(maxDomain, Math.max(minDomain, mean_hours))
        const meanX = toX(meanClamped)
        const meanY = toY(normalPdf(meanClamped, mean_hours, effectiveStd))

        // Selección inteligente de pines sociales según modo:
        // - Solo Amigos: mostrar TODAS las fotos de perfil de los amigos + Tú (incluye #1 y adyacentes)
        // - Comunidad / Global: SIEMPRE incluye Tú + #1 + adyacente superior + adyacente inferior,
        //   y completa el resto con perfiles cercanos respetando separación mínima en X para no saturar.
        const selectedUsers: RankingChartPinUser[] = []
        const selectedIds = new Set<number>()
        const addRequired = (u?: RankingChartPinUser | null) => {
            if (!u || selectedIds.has(u.user_id)) return
            selectedIds.add(u.user_id)
            selectedUsers.push(u)
        }

        const sortedByRank = [...users].sort((a, b) => a.rank - b.rank || b.value - a.value)
        const meIdx = sortedByRank.findIndex((u) => u.is_current_user)
        const meUser = meIdx >= 0 ? sortedByRank[meIdx] : null
        const firstUser = sortedByRank[0] || null
        const aboveUser = meIdx > 0 ? sortedByRank[meIdx - 1] : null
        const belowUser = meIdx >= 0 && meIdx < sortedByRank.length - 1 ? sortedByRank[meIdx + 1] : null

        if (isFriendsScope) {
            addRequired(meUser)
            addRequired(firstUser)
            addRequired(aboveUser)
            addRequired(belowUser)
            for (const u of sortedByRank) {
                addRequired(u)
            }
        } else {
            const MIN_GAP_PX = 46
            const MAX_COMMUNITY_PINS = 7
            const getPinX = (val: number) => toX(Math.min(maxDomain, Math.max(minDomain, val)))

            // Obligatorios: Tú, #1, adyacente superior y adyacente inferior
            addRequired(meUser)
            addRequired(firstUser)
            addRequired(aboveUser)
            addRequired(belowUser)

            const placedX = selectedUsers.map((u) => getPinX(u.value))
            const canPlace = (val: number) => {
                const px = getPinX(val)
                return placedX.every((otherX) => Math.abs(otherX - px) >= MIN_GAP_PX)
            }

            const anchorVal = meUser ? meUser.value : mean_hours
            const others = sortedByRank
                .filter((u) => !selectedIds.has(u.user_id))
                .sort((a, b) => Math.abs(a.value - anchorVal) - Math.abs(b.value - anchorVal))

            for (const u of others) {
                if (selectedUsers.length >= MAX_COMMUNITY_PINS) break
                if (canPlace(u.value)) {
                    addRequired(u)
                    placedX.push(getPinX(u.value))
                }
            }
        }

        const rawPins = selectedUsers
            .map((u) => {
                const clamped = Math.min(maxDomain, Math.max(minDomain, u.value))
                const x = toX(clamped)
                const curveY = toY(normalPdf(clamped, mean_hours, effectiveStd))
                return { user: u, x, curveY }
            })
            .sort((a, b) => a.x - b.x)

        const placedPins: Array<{
            user: RankingChartPinUser
            x: number
            curveY: number
            pinY: number
            tier: OtakuTier
        }> = []

        for (const p of rawPins) {
            let level = 0
            for (const prev of placedPins) {
                if (Math.abs(prev.x - p.x) < 30) {
                    level = (level + 1) % 3
                }
            }
            const lift = p.user.is_current_user ? 30 : 22 + level * 22
            const pinY = Math.max(22, p.curveY - lift)
            placedPins.push({
                ...p,
                pinY,
                tier: getUserTier(p.user.tierHours),
            })
        }

        // Franjas de color de Tiers en la barra inferior del eje X
        const tierSegments = USER_TIERS.map((tier) => {
            const segStart = Math.max(minDomain, tier.minHours / Math.max(0.05, hoursPerUnit))
            const segEnd =
                tier.maxHours !== null
                    ? Math.min(maxDomain, (tier.maxHours + 1) / Math.max(0.05, hoursPerUnit))
                    : maxDomain
            if (segEnd <= segStart) return null
            return {
                tier,
                x1: toX(segStart),
                x2: toX(segEnd),
            }
        }).filter(Boolean) as Array<{ tier: OtakuTier; x1: number; x2: number }>

        const xTicks: Array<{ v: number; x: number }> = []
        for (let i = 0; i <= 4; i++) {
            const v = Math.round(minDomain + (i / 4) * domainSpan)
            xTicks.push({ v, x: toX(v) })
        }

        return {
            width,
            height,
            padLeft,
            padRight,
            padTop,
            plotW,
            baseY,
            minDomain,
            maxDomain,
            toX,
            toY,
            toValue,
            linePath,
            fullAreaPath,
            userAreaPath,
            userX,
            userY,
            meanX,
            meanY,
            placedPins,
            tierSegments,
            xTicks,
        }
    }, [mean_hours, effectiveStd, max_hours, currentUser, users, unitLabel, hoursPerUnit, isFriendsScope])

    // Agrupación de usuarios por los 7 niveles Otaku para la vista "Escalera Otaku"
    const tierBuckets = useMemo(() => {
        const buckets = USER_TIERS.map((tier) => ({
            tier,
            count: 0,
            members: [] as RankingChartPinUser[],
            hasMe: Boolean(userTier && userTier.tier === tier.tier),
        }))

        for (const u of users) {
            const t = getUserTier(u.tierHours)
            const bucket = buckets.find((b) => b.tier.tier === t.tier)
            if (bucket) {
                bucket.count += 1
                if (u.is_current_user || u.is_friend || bucket.members.length < 5) {
                    bucket.members.push(u)
                }
            }
        }
        const maxCount = Math.max(1, ...buckets.map((b) => b.count))
        return { buckets, maxCount }
    }, [users, userTier])

    const handleWrapMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
        const svg = svgRef.current
        if (!svg) return

        // Transformar la posición real del cursor al espacio interno del SVG
        // (considera automáticamente el centrado, aspect-ratio y el scale/transform-origin activo)
        let svgX: number
        const ctm = svg.getScreenCTM()
        if (ctm) {
            const pt = svg.createSVGPoint()
            pt.x = e.clientX
            pt.y = e.clientY
            svgX = pt.matrixTransform(ctm.inverse()).x
        } else {
            const rect = svg.getBoundingClientRect()
            if (rect.width <= 0) return
            svgX = ((e.clientX - rect.left) / rect.width) * chart.width
        }

        // Mantener el origen del enfoque alineado con el punto bajo el cursor
        const focusPct = Math.min(100, Math.max(0, (svgX / chart.width) * 100))
        setCursorFocusPct(focusPct)

        if (svgX < chart.padLeft - 8 || svgX > chart.width - chart.padRight + 8) {
            setHoverValue(null)
            return
        }
        setHoverValue(Math.round(chart.toValue(svgX)))
    }

    const handleWrapMouseLeave = () => {
        setHoverValue(null)
        setCursorFocusPct(null)
        setActivePinId(null)
    }

    const hoverDetails = useMemo(() => {
        if (hoverValue === null) return null
        const x = chart.toX(hoverValue)
        const y = chart.toY(normalPdf(hoverValue, mean_hours, effectiveStd))
        const pct = Math.min(99, Math.max(1, Math.round(normalCdf(hoverValue, mean_hours, effectiveStd) * 100)))
        const tier = getUserTier(hoverValue * hoursPerUnit)
        return { value: hoverValue, x, y, pct, tier }
    }, [hoverValue, chart, mean_hours, effectiveStd, hoursPerUnit])

    const activePin = useMemo(
        () => chart.placedPins.find((p) => p.user.user_id === activePinId) || null,
        [chart.placedPins, activePinId]
    )

    return (
        <section
            className="ranking-dist-card ranking-dist-card--friendly"
            style={{ '--rk-accent': highlightColor } as React.CSSProperties}
        >
            {/* Cabecera cálida + Selector de vista */}
            <div className="ranking-dist-header">
                <div>
                    <div className="ranking-eyebrow d-inline-flex align-items-center gap-1.5">
                        <Sparkles size={12} />
                        <span>PANORAMA DE ANIMIGOS · {scopeLabel.toUpperCase()}</span>
                    </div>
                    <h2 className="ranking-dist-title">
                        ¿Dónde están tú y tus amigos en la comunidad?
                    </h2>
                </div>

                <div className="d-flex flex-wrap align-items-center gap-2">
                    {currentUser && userTier && (
                        <div
                            className="ranking-dist-user-pill"
                            style={{ borderColor: userTier.border, background: userTier.bg }}
                        >
                            <span>{userTier.emoji}</span>
                            <span style={{ color: userTier.color, fontWeight: 800 }}>
                                #{currentUser.rank}
                            </span>
                            <span className="ranking-dist-dot">·</span>
                            <span className="text-white fw-semibold">
                                Superas al {Math.max(1, Math.round(currentUser.percentile))}%
                            </span>
                        </div>
                    )}

                    <div className="ranking-chart-mode-switch" role="tablist" aria-label="Modo de visualización">
                        <button
                            type="button"
                            role="tab"
                            aria-selected={viewMode === 'curve'}
                            onClick={() => setViewMode('curve')}
                            className={`ranking-chart-mode-btn ${viewMode === 'curve' ? 'is-active' : ''}`}
                        >
                            <Compass size={13} />
                            <span>Mapa</span>
                        </button>
                        <button
                            type="button"
                            role="tab"
                            aria-selected={viewMode === 'tiers'}
                            onClick={() => setViewMode('tiers')}
                            className={`ranking-chart-mode-btn ${viewMode === 'tiers' ? 'is-active' : ''}`}
                        >
                            <Layers size={13} />
                            <span>Niveles Otaku</span>
                        </button>
                    </div>
                </div>
            </div>

            {/* Banner conversacional amigable y progreso al siguiente rango */}
            <div className="ranking-friendly-banner">
                <div className="ranking-friendly-banner-text">
                    {currentUser && userTier ? (
                        rivalFriend ? (
                            <>
                                <span>🔥</span>
                                <span>
                                    ¡Estás a solo{' '}
                                    <strong className="text-white">
                                        {Math.max(1, Math.round(rivalFriend.value - currentUser.total_hours)).toLocaleString()}{' '}
                                        {unitLabel}
                                    </strong>{' '}
                                    de alcanzar a tu amigo{' '}
                                    <button
                                        type="button"
                                        onClick={() => navigate(`/perfil/${encodeURIComponent(rivalFriend.username)}`)}
                                        className="ranking-inline-user-link"
                                    >
                                        @{rivalFriend.username}
                                    </button>
                                    ! Pasa el cursor por el mapa para explorar a la comunidad.
                                </span>
                            </>
                        ) : nextTierInfo ? (
                            <>
                                <span>{userTier.emoji}</span>
                                <span>
                                    Rango actual: <strong style={{ color: userTier.color }}>{userTier.name}</strong>. ¡Te faltan{' '}
                                    <strong className="text-white">
                                        {nextTierInfo.remainingUnits.toLocaleString()} {unitLabel}
                                    </strong>{' '}
                                    para desbloquear{' '}
                                    <strong style={{ color: nextTierInfo.nextTier.color }}>
                                        {nextTierInfo.nextTier.emoji} {nextTierInfo.nextTier.name}
                                    </strong>
                                    !
                                </span>
                            </>
                        ) : (
                            <>
                                <span>👑</span>
                                <span>
                                    ¡Increíble! Alcanzaste el rango máximo{' '}
                                    <strong style={{ color: userTier.color }}>{userTier.name}</strong> en la cima de Animigos.
                                </span>
                            </>
                        )
                    ) : (
                        <>
                            <span>👋</span>
                            <span>
                                Desliza el cursor sobre la curva o toca los avatares para ver qué rango Otaku tiene cada miembro.
                            </span>
                        </>
                    )}
                </div>

                {nextTierInfo && userTier && (
                    <div className="ranking-next-tier-progress" title={`Progreso hacia ${nextTierInfo.nextTier.name}`}>
                        <div className="ranking-next-tier-labels">
                            <span style={{ color: userTier.color }}>
                                {userTier.emoji} {userTier.name}
                            </span>
                            <span className="text-secondary">{nextTierInfo.progressPct}%</span>
                            <span style={{ color: nextTierInfo.nextTier.color }}>
                                {nextTierInfo.nextTier.emoji} {nextTierInfo.nextTier.name}
                            </span>
                        </div>
                        <div className="ranking-next-tier-track">
                            <div
                                className="ranking-next-tier-fill"
                                style={{
                                    width: `${nextTierInfo.progressPct}%`,
                                    background: `linear-gradient(90deg, ${userTier.color}, ${nextTierInfo.nextTier.color})`,
                                }}
                            />
                        </div>
                    </div>
                )}
            </div>

            {viewMode === 'curve' ? (
                <>
                    {/* HUD flotante al explorar con el cursor o seleccionar un avatar */}
                    <div className="ranking-interactive-hud">
                        {activePin ? (
                            <div className="ranking-hud-pill is-pin">
                                <img
                                    src={resolveMediaUrl(activePin.user.avatar_url)}
                                    alt={activePin.user.display_name}
                                    className="ranking-hud-avatar"
                                />
                                <strong className="text-white">{activePin.user.display_name}</strong>
                                <span className="text-secondary">@{activePin.user.username}</span>
                                <span className="ranking-dist-dot">·</span>
                                <span style={{ color: activePin.tier.color, fontWeight: 700 }}>
                                    {activePin.tier.emoji} {activePin.tier.name}
                                </span>
                                <span className="ranking-dist-dot">·</span>
                                <strong className="text-white">
                                    #{activePin.user.rank} ({activePin.user.value.toLocaleString()} {unitLabel})
                                </strong>
                                {currentUser && !activePin.user.is_current_user && (
                                    <span className="ranking-hud-diff">
                                        {activePin.user.value > currentUser.total_hours
                                            ? `+${Math.round(activePin.user.value - currentUser.total_hours).toLocaleString()} ${unitLabel} sobre ti`
                                            : `Lo superas por ${Math.round(currentUser.total_hours - activePin.user.value).toLocaleString()} ${unitLabel}`}
                                    </span>
                                )}
                            </div>
                        ) : hoverDetails ? (
                            <div className="ranking-hud-pill">
                                <TrendingUp size={13} style={{ color: hoverDetails.tier.color }} />
                                <strong className="text-white">
                                    ~{hoverDetails.value.toLocaleString()} {unitLabel}
                                </strong>
                                <span className="ranking-dist-dot">·</span>
                                <span style={{ color: hoverDetails.tier.color, fontWeight: 700 }}>
                                    {hoverDetails.tier.emoji} {hoverDetails.tier.name}
                                </span>
                                <span className="ranking-dist-dot">·</span>
                                <span className="text-secondary">
                                    Supera aprox. al <strong className="text-white">{hoverDetails.pct}%</strong> de la comunidad
                                </span>
                            </div>
                        ) : (
                            <div className="ranking-hud-legend">
                                <span className="ranking-legend-item">
                                    <span className="ranking-legend-dot" style={{ background: highlightColor }} />
                                    <span>Tú</span>
                                </span>
                                <span className="ranking-legend-item">
                                    <span className="ranking-legend-dot" style={{ background: '#38bdf8' }} />
                                    <span>Tus Amigos</span>
                                </span>
                                <span className="ranking-legend-item">
                                    <span className="ranking-legend-dot" style={{ background: '#fbbf24' }} />
                                    <span>Líderes Top</span>
                                </span>
                                <span className="text-secondary ms-auto d-none d-sm-inline" style={{ fontSize: '0.72rem' }}>
                                    Pasa el cursor o haz clic en un avatar
                                </span>
                            </div>
                        )}
                    </div>

                    {/* Lienzo SVG vivo con enfoque dinámico siguiendo el cursor */}
                    <div
                        ref={svgWrapRef}
                        className={`ranking-svg-wrap ranking-svg-wrap--focusable ${cursorFocusPct !== null ? 'is-focused' : ''}`}
                        onMouseMove={handleWrapMouseMove}
                        onMouseLeave={handleWrapMouseLeave}
                    >
                        <svg
                            ref={svgRef}
                            viewBox={`0 0 ${chart.width} ${chart.height}`}
                            className="ranking-svg ranking-svg--interactive"
                            style={{
                                transformOrigin:
                                    cursorFocusPct !== null
                                        ? `${cursorFocusPct.toFixed(1)}% 58%`
                                        : '50% 58%',
                                transform: cursorFocusPct !== null ? 'scale(1.16)' : 'scale(1)',
                            }}
                            role="img"
                            aria-label="Mapa interactivo de la comunidad y amigos"
                        >
                            <defs>
                                {/* ClipPaths para colorear el área bajo la curva con los colores exactos de cada rango */}
                                <clipPath id="rankingFullCurveClip">
                                    <path d={chart.fullAreaPath} />
                                </clipPath>
                                {currentUser && chart.userAreaPath && (
                                    <clipPath id="rankingUserCurveClip">
                                        <path d={chart.userAreaPath} />
                                    </clipPath>
                                )}

                                {/* Degradados verticales por cada Rango Otaku */}
                                {chart.tierSegments.map((seg) => (
                                    <linearGradient
                                        key={`tier-grad-${seg.tier.id}`}
                                        id={`rk-tier-fill-${seg.tier.id}`}
                                        x1="0"
                                        y1="0"
                                        x2="0"
                                        y2="1"
                                    >
                                        <stop offset="0%" stopColor={seg.tier.color} stopOpacity="0.46" />
                                        <stop offset="70%" stopColor={seg.tier.color} stopOpacity="0.16" />
                                        <stop offset="100%" stopColor={seg.tier.color} stopOpacity="0.04" />
                                    </linearGradient>
                                ))}

                                {/* Trazo de la curva sincronizado 1:1 con los segmentos de la barra inferior */}
                                <linearGradient
                                    id="rankingTierStrokeGrad"
                                    gradientUnits="userSpaceOnUse"
                                    x1={chart.padLeft}
                                    y1="0"
                                    x2={chart.padLeft + chart.plotW}
                                    y2="0"
                                >
                                    {chart.tierSegments.flatMap((seg) => {
                                        const pStart = Math.max(
                                            0,
                                            Math.min(100, ((seg.x1 - chart.padLeft) / chart.plotW) * 100)
                                        )
                                        const pEnd = Math.max(
                                            0,
                                            Math.min(100, ((seg.x2 - chart.padLeft) / chart.plotW) * 100)
                                        )
                                        return [
                                            <stop
                                                key={`${seg.tier.id}-s`}
                                                offset={`${pStart.toFixed(2)}%`}
                                                stopColor={seg.tier.color}
                                            />,
                                            <stop
                                                key={`${seg.tier.id}-e`}
                                                offset={`${pEnd.toFixed(2)}%`}
                                                stopColor={seg.tier.color}
                                            />,
                                        ]
                                    })}
                                </linearGradient>

                                {chart.placedPins.map((pin) => (
                                    <clipPath key={`clip-${pin.user.user_id}`} id={`rk-avatar-clip-${pin.user.user_id}`}>
                                        <circle
                                            cx={pin.x}
                                            cy={pin.pinY}
                                            r={pin.user.is_current_user ? 13 : 10.5}
                                        />
                                    </clipPath>
                                ))}
                            </defs>

                            {/* Líneas guía horizontales suaves */}
                            {[0.28, 0.56, 0.84].map((ratio, idx) => {
                                const gy = chart.padTop + (chart.baseY - chart.padTop) * ratio
                                return (
                                    <line
                                        key={idx}
                                        x1={chart.padLeft}
                                        y1={gy}
                                        x2={chart.width - chart.padRight}
                                        y2={gy}
                                        stroke="rgba(255, 255, 255, 0.04)"
                                        strokeDasharray="3 6"
                                    />
                                )
                            })}

                            {/* Área completa de la comunidad coloreada por cada Rango Otaku (tenue por delante del usuario) */}
                            <g
                                clipPath="url(#rankingFullCurveClip)"
                                opacity={currentUser ? 0.42 : 0.85}
                                className="ranking-area-fade"
                            >
                                {chart.tierSegments.map((seg) => (
                                    <rect
                                        key={`full-band-${seg.tier.id}`}
                                        x={seg.x1}
                                        y={chart.padTop}
                                        width={Math.max(0, seg.x2 - seg.x1 + 0.8)}
                                        height={chart.baseY - chart.padTop}
                                        fill={`url(#rk-tier-fill-${seg.tier.id})`}
                                    />
                                ))}
                            </g>

                            {/* Área superada por el usuario actual con mayor intensidad en cada rango */}
                            {currentUser && chart.userAreaPath && (
                                <g clipPath="url(#rankingUserCurveClip)" className="ranking-area-fade">
                                    {chart.tierSegments.map((seg) => (
                                        <rect
                                            key={`user-band-${seg.tier.id}`}
                                            x={seg.x1}
                                            y={chart.padTop}
                                            width={Math.max(0, seg.x2 - seg.x1 + 0.8)}
                                            height={chart.baseY - chart.padTop}
                                            fill={`url(#rk-tier-fill-${seg.tier.id})`}
                                        />
                                    ))}
                                </g>
                            )}

                            {/* Curva coloreada exactamente según los rangos de la barra inferior */}
                            <path
                                d={chart.linePath}
                                fill="none"
                                stroke="url(#rankingTierStrokeGrad)"
                                strokeWidth="2.8"
                                strokeLinecap="round"
                                className="ranking-curve-path"
                            />

                            {/* Franjas de color de Tiers en la base */}
                            {chart.tierSegments.map((seg) => (
                                <line
                                    key={seg.tier.id}
                                    x1={seg.x1}
                                    y1={chart.baseY}
                                    x2={seg.x2}
                                    y2={chart.baseY}
                                    stroke={seg.tier.color}
                                    strokeWidth="3.5"
                                    strokeOpacity="0.65"
                                    strokeLinecap="round"
                                />
                            ))}

                            {/* Línea del Promedio de la comunidad + pill interior (libre de avatares) */}
                            <line
                                x1={chart.meanX}
                                y1={chart.meanY}
                                x2={chart.meanX}
                                y2={chart.baseY}
                                stroke="rgba(255, 255, 255, 0.36)"
                                strokeDasharray="4 4"
                                strokeWidth="1.25"
                            />
                            {(() => {
                                const meanText = `Promedio · ${Math.round(mean_hours).toLocaleString()} ${unitLabel}`
                                const pillW = Math.max(106, meanText.length * 6.1 + 18)
                                const pillH = 20
                                const pillCenterX = Math.min(
                                    chart.width - chart.padRight - pillW / 2 - 4,
                                    Math.max(chart.padLeft + pillW / 2 + 4, chart.meanX)
                                )
                                const pillY = chart.baseY - pillH - 12
                                return (
                                    <g style={{ pointerEvents: 'none' }}>
                                        <rect
                                            x={pillCenterX - pillW / 2}
                                            y={pillY}
                                            width={pillW}
                                            height={pillH}
                                            rx={10}
                                            fill="rgba(11, 13, 20, 0.86)"
                                            stroke="rgba(255, 255, 255, 0.24)"
                                            strokeWidth="1"
                                        />
                                        <text
                                            x={pillCenterX}
                                            y={pillY + 13.5}
                                            textAnchor="middle"
                                            fill="rgba(241, 245, 249, 0.92)"
                                            fontSize="10"
                                            fontWeight="700"
                                        >
                                            {meanText}
                                        </text>
                                    </g>
                                )
                            })()}

                            {/* Guía interactiva del cursor */}
                            {hoverDetails && !activePin && (
                                <g className="ranking-hover-guide" style={{ pointerEvents: 'none' }}>
                                    <line
                                        x1={hoverDetails.x}
                                        y1={hoverDetails.y}
                                        x2={hoverDetails.x}
                                        y2={chart.baseY}
                                        stroke={hoverDetails.tier.color}
                                        strokeWidth="1.6"
                                        strokeDasharray="3 3"
                                    />
                                    <circle
                                        cx={hoverDetails.x}
                                        cy={hoverDetails.y}
                                        r="7"
                                        fill={hoverDetails.tier.color}
                                        fillOpacity="0.25"
                                    />
                                    <circle
                                        cx={hoverDetails.x}
                                        cy={hoverDetails.y}
                                        r="4"
                                        fill={hoverDetails.tier.color}
                                        stroke="#0d0f14"
                                        strokeWidth="1.5"
                                    />
                                </g>
                            )}

                            {/* Pines interactivos de Avatares (Amigos, Top Líderes y Tú) */}
                            {chart.placedPins.map((pin) => {
                                const isMe = Boolean(pin.user.is_current_user)
                                const isFriend = Boolean(pin.user.is_friend && !isMe)
                                const ringColor = isMe
                                    ? highlightColor
                                    : isFriend
                                      ? '#38bdf8'
                                      : '#fbbf24'
                                const radius = isMe ? 13 : 10.5
                                const isFocused = activePinId === pin.user.user_id

                                return (
                                    <g
                                        key={pin.user.user_id}
                                        className={`ranking-pin-group ${isMe ? 'is-me' : ''} ${isFocused ? 'is-focused' : ''}`}
                                        onMouseEnter={() => setActivePinId(pin.user.user_id)}
                                        onMouseLeave={() => setActivePinId((prev) => (prev === pin.user.user_id ? null : prev))}
                                        onClick={() => navigate(`/perfil/${encodeURIComponent(pin.user.username)}`)}
                                        style={{ cursor: 'pointer' }}
                                    >
                                        <line
                                            x1={pin.x}
                                            y1={pin.pinY + radius}
                                            x2={pin.x}
                                            y2={chart.baseY}
                                            stroke={ringColor}
                                            strokeWidth={isMe || isFocused ? '2' : '1.3'}
                                            strokeOpacity={isMe || isFocused ? '0.9' : '0.55'}
                                        />
                                        <circle
                                            cx={pin.x}
                                            cy={pin.curveY}
                                            r={isMe ? 4 : 3}
                                            fill={ringColor}
                                        />
                                        {isMe && (
                                            <circle
                                                cx={pin.x}
                                                cy={pin.pinY}
                                                r={radius + 4}
                                                fill="none"
                                                stroke={ringColor}
                                                strokeWidth="1.6"
                                                className="ranking-pin-pulse"
                                            />
                                        )}
                                        <circle
                                            cx={pin.x}
                                            cy={pin.pinY}
                                            r={radius + 1.6}
                                            fill="#111116"
                                            stroke={ringColor}
                                            strokeWidth={isMe ? '2.4' : '1.8'}
                                        />
                                        <image
                                            href={resolveMediaUrl(pin.user.avatar_url)}
                                            x={pin.x - radius}
                                            y={pin.pinY - radius}
                                            width={radius * 2}
                                            height={radius * 2}
                                            preserveAspectRatio="xMidYMid slice"
                                            clipPath={`url(#rk-avatar-clip-${pin.user.user_id})`}
                                        />
                                        {isMe && (
                                            <text
                                                x={Math.min(chart.width - 36, Math.max(36, pin.x))}
                                                y={Math.max(12, pin.pinY - radius - 6)}
                                                textAnchor="middle"
                                                fill={ringColor}
                                                fontSize="10.5"
                                                fontWeight="800"
                                            >
                                                Tú
                                            </text>
                                        )}
                                    </g>
                                )
                            })}

                            {/* Si el usuario actual no vino en la lista de pines pero existe currentUser */}
                            {currentUser && !chart.placedPins.some((p) => p.user.is_current_user) && (
                                <g>
                                    <line
                                        x1={chart.userX}
                                        y1={chart.userY}
                                        x2={chart.userX}
                                        y2={chart.baseY}
                                        stroke={highlightColor}
                                        strokeWidth="2.2"
                                    />
                                    <circle
                                        cx={chart.userX}
                                        cy={chart.userY}
                                        r="7.5"
                                        fill={highlightColor}
                                        fillOpacity="0.28"
                                        className="ranking-pin-pulse"
                                    />
                                    <circle
                                        cx={chart.userX}
                                        cy={chart.userY}
                                        r="4.5"
                                        fill={highlightColor}
                                        stroke="#0d0f14"
                                        strokeWidth="1.6"
                                    />
                                    <text
                                        x={Math.min(chart.width - 68, Math.max(68, chart.userX))}
                                        y={Math.max(16, chart.userY - 12)}
                                        textAnchor="middle"
                                        fill={highlightColor}
                                        fontSize="11"
                                        fontWeight="800"
                                    >
                                        Tú ({currentUser.total_hours.toLocaleString()} {unitLabel})
                                    </text>
                                </g>
                            )}

                            {/* Ticks eje X */}
                            {chart.xTicks.map((t, idx) => (
                                <g key={idx}>
                                    <line
                                        x1={t.x}
                                        y1={chart.baseY}
                                        x2={t.x}
                                        y2={chart.baseY + 5}
                                        stroke="rgba(255,255,255,0.22)"
                                        strokeWidth="1"
                                    />
                                    <text
                                        x={t.x}
                                        y={chart.baseY + 21}
                                        textAnchor="middle"
                                        fill="rgba(255,255,255,0.56)"
                                        fontSize="10.5"
                                    >
                                        {t.v.toLocaleString()} {unitLabel}
                                    </text>
                                </g>
                            ))}
                        </svg>
                    </div>
                </>
            ) : (
                /* Vista 2: Escalera de Niveles Otaku con barras animadas y avatares por rango */
                <div className="ranking-tiers-ladder">
                    {tierBuckets.buckets.map(({ tier, count, members, hasMe }) => {
                        const widthPct = count > 0 ? Math.max(8, Math.round((count / tierBuckets.maxCount) * 100)) : 2
                        const rangeLabel =
                            tier.maxHours !== null
                                ? `${tier.minHours.toLocaleString()} – ${tier.maxHours.toLocaleString()} h`
                                : `${tier.minHours.toLocaleString()}+ h`

                        return (
                            <div
                                key={tier.id}
                                className={`ranking-tier-row ${hasMe ? 'is-my-tier' : ''}`}
                                style={
                                    hasMe
                                        ? { borderColor: tier.border, background: 'rgba(255,255,255,0.035)' }
                                        : undefined
                                }
                            >
                                <div className="ranking-tier-row-meta">
                                    <span className="ranking-tier-row-emoji">{tier.emoji}</span>
                                    <div>
                                        <div className="d-flex align-items-center gap-1.5">
                                            <span className="fw-bold" style={{ color: tier.color, fontSize: '0.84rem' }}>
                                                {tier.name}
                                            </span>
                                            {hasMe && <span className="ranking-tier-you-tag">TÚ ESTÁS AQUÍ</span>}
                                        </div>
                                        <div className="text-secondary" style={{ fontSize: '0.7rem' }}>
                                            {rangeLabel}
                                        </div>
                                    </div>
                                </div>

                                <div className="ranking-tier-bar-track">
                                    <div
                                        className="ranking-tier-bar-fill"
                                        style={{
                                            width: `${widthPct}%`,
                                            background: tier.color,
                                            opacity: count > 0 ? 0.85 : 0.18,
                                        }}
                                    />
                                </div>

                                <div className="ranking-tier-row-right">
                                    <div className="ranking-tier-avatars">
                                        {members.slice(0, 4).map((m) => (
                                            <img
                                                key={m.user_id}
                                                src={resolveMediaUrl(m.avatar_url)}
                                                alt={m.display_name}
                                                title={`${m.display_name} (@${m.username}) · ${m.value.toLocaleString()} ${unitLabel}`}
                                                onClick={() => navigate(`/perfil/${encodeURIComponent(m.username)}`)}
                                                className={`ranking-tier-mini-avatar ${m.is_current_user ? 'is-me' : m.is_friend ? 'is-friend' : ''}`}
                                            />
                                        ))}
                                    </div>
                                    <span className="ranking-tier-count">
                                        <Users size={11} />
                                        <span>{count}</span>
                                    </span>
                                </div>
                            </div>
                        )
                    })}
                </div>
            )}

            {/* Tarjetas inferiores de resumen en lenguaje amigable */}
            <div className="ranking-dist-metrics">
                <div className="ranking-metric-box">
                    <span className="ranking-metric-label">👥 Animigos participando</span>
                    <strong className="ranking-metric-value">{total_users.toLocaleString()}</strong>
                </div>
                <div className="ranking-metric-box">
                    <span className="ranking-metric-label">⏱️ Ritmo promedio</span>
                    <strong className="ranking-metric-value">
                        {Math.round(mean_hours).toLocaleString()} {unitLabel}
                    </strong>
                </div>
                <div className="ranking-metric-box">
                    <span className="ranking-metric-label">🎯 Punto medio (50%)</span>
                    <strong className="ranking-metric-value">
                        {Math.round(median_hours).toLocaleString()} {unitLabel}
                    </strong>
                </div>
                <div className="ranking-metric-box">
                    <span className="ranking-metric-label">🏆 Récord en {scopeLabel}</span>
                    <strong className="ranking-metric-value">
                        {Math.round(max_hours).toLocaleString()} {unitLabel}
                    </strong>
                </div>
            </div>
        </section>
    )
}
