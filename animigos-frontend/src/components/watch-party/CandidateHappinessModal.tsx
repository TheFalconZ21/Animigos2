import React from 'react'
import {
    Sparkles,
    Crown,
    AlertTriangle,
    CheckCircle2,
    Star,
    Clock,
    Users,
    TrendingUp,
    TrendingDown,
    Info,
} from 'lucide-react'
import { Dialogo } from '../mi-lista/piezas'
import type { RoomCandidate } from '../../services/watchPartyApi'

interface CandidateHappinessModalProps {
    candidate: RoomCandidate | null
    rankNum: number
    topCandidate: RoomCandidate | null
    totalMembers: number
    onClose: () => void
    onOpenAnime?: (malId: number) => void
}

interface InsightChip {
    tone: 'good' | 'warn' | 'info' | 'bad'
    text: string
}

export const CandidateHappinessModal: React.FC<CandidateHappinessModalProps> = ({
    candidate,
    rankNum,
    topCandidate,
    totalMembers,
    onClose,
    onOpenAnime,
}) => {
    if (!candidate) return null

    const title = candidate.title || (candidate as any).anime?.title || 'Anime'
    const imageUrl = candidate.image_url || (candidate as any).anime?.image_url || ''
    const malId = candidate.anime_id || (candidate as any).anime?.mal_id || 0
    const malScore = candidate.score ?? (candidate as any).anime?.score ?? null
    const episodes = candidate.episodes ?? (candidate as any).anime?.episodes ?? null

    const hr = candidate.happiness_result
    const votesCount = hr?.votes_count ?? candidate.votes?.length ?? 0
    const hasVotes = votesCount > 0

    const finalScore = hr?.final_score ?? candidate.avg_interest ?? 0
    const interestMean = hr?.interest_mean ?? candidate.avg_interest ?? 0
    const dispersion = hr?.interest_dispersion ?? 0
    const dispPenalty = hr?.dispersion_penalty ?? 0
    const malContrib = hr?.mal_score_contribution ?? 0
    const popContrib = hr?.popularity_contribution ?? 0
    const durContrib = hr?.duration_contribution ?? 0
    const criteriaContrib = hr?.criteria_contribution ?? hr?.criteriaContribution ?? 0
    const criteriaDetails = hr?.criteria_details ?? hr?.criteriaDetails ?? []
    const quorumPct = hr?.quorum_percentage ?? Math.round((votesCount / Math.max(1, totalMembers)) * 100)
    const explanations = hr?.explanations || []

    // Generar insights legibles y accionables
    const insights: InsightChip[] = []

    if (!hasVotes) {
        insights.push({
            tone: 'info',
            text: 'Sin votos aún — puntúa tus ganas para calcular su Índice de Felicidad',
        })
    } else {
        // 1. Varianza / Consenso
        if (votesCount >= 2) {
            if (dispersion <= 1.0) {
                insights.push({
                    tone: 'good',
                    text: `Baja varianza (±${dispersion.toFixed(1)}) · El grupo está muy de acuerdo`,
                })
            } else if (dispersion <= 2.0) {
                insights.push({
                    tone: 'info',
                    text: `Varianza moderada (±${dispersion.toFixed(1)}) · Consenso aceptable`,
                })
            } else {
                insights.push({
                    tone: 'warn',
                    text: `Alta varianza (±${dispersion.toFixed(1)}) · Gustos divididos (-${dispPenalty.toFixed(2)} pts)`,
                })
            }
        } else {
            insights.push({
                tone: 'info',
                text: 'Solo 1 voto registrado · Falta contraste con el resto del grupo',
            })
        }

        // 2. Nota MAL (Ranking comunitario)
        if (malScore !== null) {
            const numMal = Number(malScore)
            if (numMal >= 8.5) {
                insights.push({
                    tone: 'good',
                    text: `Excelente nota en ranking MAL (★ ${numMal.toFixed(2)}) · +${malContrib.toFixed(2)} pts`,
                })
            } else if (numMal >= 7.0) {
                insights.push({
                    tone: 'info',
                    text: `Buena nota en ranking MAL (★ ${numMal.toFixed(2)}) · +${malContrib.toFixed(2)} pts`,
                })
            } else {
                insights.push({
                    tone: 'warn',
                    text: `Nota MAL baja (★ ${numMal.toFixed(2)}) · Aporta menos impulso (+${malContrib.toFixed(2)} pts)`,
                })
            }
        }

        // 3. Duración
        if (durContrib > 0) {
            insights.push({
                tone: 'good',
                text: `Duración ideal para maratón (${episodes} eps) · +${durContrib.toFixed(1)} pts`,
            })
        } else if (durContrib < 0) {
            insights.push({
                tone: 'warn',
                text: `Serie extensa (${episodes} eps) · Penalización leve (${durContrib.toFixed(1)} pts)`,
            })
        }

        // 4. Quórum
        if (quorumPct < 50) {
            insights.push({
                tone: 'info',
                text: `Quórum parcial (${votesCount}/${totalMembers} animigos) · Puede cambiar al votar los demás`,
            })
        } else if (quorumPct >= 100) {
            insights.push({
                tone: 'good',
                text: `Quórum completo (${votesCount}/${totalMembers} animigos votaron)`,
            })
        }

        // 5. Criterios personalizados de la sala
        criteriaDetails.forEach((cd) => {
            const sign = cd.delta > 0 ? `+${cd.delta.toFixed(2)}` : cd.delta.toFixed(2)
            insights.push({
                tone: cd.matched ? 'good' : 'warn',
                text: `${cd.label} (${sign} pts)`,
            })
        })
    }

    // Comparativa directa con el #1 si este candidato NO es el #1
    let comparisonNote: string | null = null
    if (hasVotes && rankNum > 1 && topCandidate && topCandidate.id !== candidate.id) {
        const topTitle = topCandidate.title || (topCandidate as any).anime?.title || 'el favorito'
        const topMean = topCandidate.happiness_result?.interest_mean ?? topCandidate.avg_interest ?? 0
        const topMal = topCandidate.happiness_result?.mal_score_contribution ?? 0
        const topDur = topCandidate.happiness_result?.duration_contribution ?? 0
        const topDisp = topCandidate.happiness_result?.dispersion_penalty ?? 0

        const reasons: string[] = []
        if (interestMean >= topMean - 0.3) {
            if (malContrib < topMal - 0.15) {
                reasons.push(`su nota MAL aporta ${(topMal - malContrib).toFixed(2)} pts menos`)
            }
            if (durContrib < topDur) {
                reasons.push(`su duración (${episodes} eps) resta ${(topDur - durContrib).toFixed(2)} pts frente a "${topTitle}"`)
            }
            if (dispPenalty > topDisp + 0.1) {
                reasons.push(`tiene mayor varianza entre los votos (-${(dispPenalty - topDisp).toFixed(2)} pts)`)
            }
        }
        if (reasons.length > 0) {
            comparisonNote = `Aunque tiene ganas similares o superiores a "${topTitle}", queda en #${rankNum} porque ${reasons.join(' y ')}.`
        } else {
            const topFinal = topCandidate.happiness_result?.final_score ?? topMean
            comparisonNote = `Está a ${(topFinal - finalScore).toFixed(1)} pts de alcanzar a "${topTitle}" (#1).`
        }
    }

    return (
        <Dialogo
            abierto={Boolean(candidate)}
            onCerrar={onClose}
            etiqueta="Insights del Índice de Felicidad"
            ancho={580}
        >
            <div className="wp-kpi-modal-body">
                {/* Cabecera del anime + nota final */}
                <div className="wp-hap-hero">
                    <button
                        type="button"
                        className="wp-cand-poster-btn"
                        onClick={() => {
                            if (onOpenAnime && malId) {
                                onClose()
                                onOpenAnime(malId)
                            }
                        }}
                        title="Ver ficha completa del anime"
                    >
                        <img src={imageUrl} alt={title} className="wp-fav-winner-poster" />
                    </button>

                    <div className="flex-grow-1 min-w-0">
                        <div className="d-flex align-items-center gap-2 flex-wrap mb-1">
                            <span className={`wp-pill-badge ${rankNum === 1 ? 'is-live' : ''}`} style={{ fontSize: '0.7rem' }}>
                                {rankNum === 1 ? <Crown size={11} /> : <Sparkles size={11} />}
                                <span>{rankNum === 1 ? 'Puesto #1 · Favorito actual' : `Puesto #${rankNum} en la sala`}</span>
                            </span>
                        </div>
                        <h3 className="h6 fw-bold text-white mb-1 text-truncate" title={title}>
                            {title}
                        </h3>
                        <div className="d-flex flex-wrap gap-3 small text-secondary font-mono">
                            <span className="d-inline-flex align-items-center gap-1">
                                <Star size={12} className="text-warning" /> MAL {malScore ? Number(malScore).toFixed(2) : 'N/A'}
                            </span>
                            <span className="d-inline-flex align-items-center gap-1">
                                <Clock size={12} /> {episodes || '?'} eps
                            </span>
                            <span className="d-inline-flex align-items-center gap-1">
                                <Users size={12} /> {votesCount}/{totalMembers} votos
                            </span>
                        </div>
                    </div>

                    <div className={`wp-hap-score-box ${!hasVotes ? 'is-empty' : finalScore >= 8 ? 'is-high' : finalScore >= 6 ? 'is-mid' : 'is-low'}`}>
                        <span className="wp-hap-score-val">{hasVotes ? finalScore.toFixed(2) : '—'}</span>
                        <span className="wp-hap-score-max">pts</span>
                        <span className="wp-hap-score-lbl">Felicidad</span>
                    </div>
                </div>

                {/* Insights clave en lenguaje humano */}
                <div>
                    <div className="small fw-bold text-white mb-2 d-flex align-items-center gap-1.5">
                        <Sparkles size={14} style={{ color: 'var(--wp-acento, #a78bfa)' }} />
                        <span>Insights clave</span>
                    </div>
                    <div className="wp-hap-insights-list">
                        {insights.map((ins, idx) => (
                            <div key={idx} className={`wp-hap-insight-row is-${ins.tone}`}>
                                {ins.tone === 'good' ? (
                                    <CheckCircle2 size={14} className="flex-shrink-0" />
                                ) : ins.tone === 'warn' || ins.tone === 'bad' ? (
                                    <AlertTriangle size={14} className="flex-shrink-0" />
                                ) : (
                                    <Info size={14} className="flex-shrink-0" />
                                )}
                                <span>{ins.text}</span>
                            </div>
                        ))}
                    </div>
                </div>

                {/* Comparativa con el ganador si no es #1 */}
                {comparisonNote && (
                    <div className="wp-fav-alert is-neutral">
                        <TrendingUp size={16} className="flex-shrink-0 mt-0.5" style={{ color: 'var(--wp-acento, #a78bfa)' }} />
                        <p className="small text-secondary mb-0">{comparisonNote}</p>
                    </div>
                )}

                {/* Desglose paso a paso de la puntuación */}
                {hasVotes && (
                    <div className="wp-algo-box">
                        <div className="small fw-bold text-white mb-2.5">
                            Desglose exacto del Índice de Felicidad
                        </div>
                        <div className="wp-hap-breakdown">
                            <div className="wp-hap-row">
                                <span>Ganas promedio del grupo</span>
                                <strong className="text-white font-mono">+{interestMean.toFixed(2)}</strong>
                            </div>
                            <div className="wp-hap-row">
                                <span>Penalización por varianza (±{dispersion.toFixed(2)})</span>
                                <strong className={`font-mono ${dispPenalty > 0.3 ? 'text-warning' : 'text-secondary'}`}>
                                    -{dispPenalty.toFixed(2)}
                                </strong>
                            </div>
                            <div className="wp-hap-row">
                                <span>Aporte nota ranking MAL ({malScore ? `★ ${Number(malScore).toFixed(2)}` : 'base 7.0'})</span>
                                <strong className="text-success font-mono">+{malContrib.toFixed(2)}</strong>
                            </div>
                            <div className="wp-hap-row">
                                <span>Aporte por popularidad y confianza</span>
                                <strong className="text-success font-mono">+{popContrib.toFixed(2)}</strong>
                            </div>
                            <div className="wp-hap-row">
                                <span>Ajuste por duración ({episodes || '?'} eps)</span>
                                <strong className={`font-mono ${durContrib > 0 ? 'text-success' : durContrib < 0 ? 'text-warning' : 'text-secondary'}`}>
                                    {durContrib > 0 ? `+${durContrib.toFixed(2)}` : durContrib.toFixed(2)}
                                </strong>
                            </div>
                            {criteriaDetails.length > 0 && (
                                <div className="wp-hap-row">
                                    <span>Ajuste por criterios de la sala</span>
                                    <strong className={`font-mono ${criteriaContrib > 0 ? 'text-success' : criteriaContrib < 0 ? 'text-warning' : 'text-secondary'}`}>
                                        {criteriaContrib > 0 ? `+${criteriaContrib.toFixed(2)}` : criteriaContrib.toFixed(2)}
                                    </strong>
                                </div>
                            )}
                            <div className="wp-hap-row is-total">
                                <span>Índice de Felicidad final</span>
                                <strong className="font-mono" style={{ color: '#c4b5fd' }}>
                                    {finalScore.toFixed(2)} pts
                                </strong>
                            </div>
                        </div>

                        {explanations.length > 0 && (
                            <div className="mt-2.5 pt-2" style={{ borderTop: '1px solid rgba(255,255,255,0.06)' }}>
                                {explanations.map((exp, i) => (
                                    <p key={i} className="small text-secondary mb-1 d-flex align-items-start gap-1.5">
                                        {exp.includes('división') || exp.includes('0/10') ? (
                                            <TrendingDown size={13} className="text-warning flex-shrink-0 mt-1" />
                                        ) : (
                                            <Sparkles size={13} className="flex-shrink-0 mt-1" style={{ color: 'var(--wp-acento, #a78bfa)' }} />
                                        )}
                                        <span>{exp}</span>
                                    </p>
                                ))}
                            </div>
                        )}
                    </div>
                )}
            </div>
        </Dialogo>
    )
}
