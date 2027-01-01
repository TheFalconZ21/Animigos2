import React from 'react'
import { Check, Lock, Sparkles, Trophy } from 'lucide-react'
import { Dialogo } from '../mi-lista/piezas'
import { getUserTierProgress, USER_TIERS } from '../../utils/userTiers'
import { navigate } from '../../utils/navigation'

export interface UserTierModalProps {
    open: boolean
    onClose: () => void
    displayName: string
    totalWatchHours: number
}

export const UserTierModal: React.FC<UserTierModalProps> = ({
    open,
    onClose,
    displayName,
    totalWatchHours,
}) => {
    const progress = getUserTierProgress(totalWatchHours)
    const { current, next, hours, hoursToNext, progressPercent } = progress

    return (
        <Dialogo
            abierto={open}
            onCerrar={onClose}
            etiqueta={`Rango Otaku de ${displayName}`}
            ancho={600}
            cerrarAlClicFuera
        >
            <div
                style={{
                    padding: '1.35rem 1.45rem 1.25rem',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '1.1rem',
                }}
            >
                {/* Cabecera del modal (con espacio libre a la derecha para el botón ✕ de Dialogo) */}
                <div style={{ paddingRight: '2.5rem' }}>
                    <div
                        className="d-flex align-items-center gap-2 text-uppercase fw-bold"
                        style={{
                            fontSize: '0.68rem',
                            letterSpacing: '0.08em',
                            color: current.color,
                            marginBottom: '0.2rem',
                        }}
                    >
                        <Sparkles size={12} />
                        <span>Progresión de Rango Otaku</span>
                    </div>
                    <h3 className="m-0 fw-bold text-white" style={{ fontSize: '1.12rem', letterSpacing: '-0.01em' }}>
                        Rango de {displayName}
                    </h3>
                </div>

                {/* Tarjeta resumen del tier actual */}
                <div
                    style={{
                        padding: '1.1rem 1.2rem',
                        borderRadius: '14px',
                        background: current.bg,
                        border: `1px solid ${current.border}`,
                        boxShadow: current.glow || '0 10px 26px rgba(0, 0, 0, 0.3)',
                    }}
                >
                    <div className="d-flex align-items-start justify-content-between gap-3 flex-wrap">
                        <div className="d-flex align-items-center gap-3" style={{ minWidth: 0, flex: 1 }}>
                            <div
                                style={{
                                    width: 46,
                                    height: 46,
                                    borderRadius: '12px',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    fontSize: '1.5rem',
                                    background: 'rgba(10, 10, 18, 0.42)',
                                    border: `1px solid ${current.border}`,
                                    flexShrink: 0,
                                }}
                            >
                                {current.emoji}
                            </div>
                            <div style={{ minWidth: 0 }}>
                                <div className="d-flex align-items-center gap-2 flex-wrap">
                                    <span className="fw-bold text-white" style={{ fontSize: '1.08rem' }}>
                                        {current.name}
                                    </span>
                                    <span
                                        style={{
                                            fontSize: '0.68rem',
                                            fontWeight: 700,
                                            padding: '2px 8px',
                                            borderRadius: '999px',
                                            background: 'rgba(10, 10, 18, 0.45)',
                                            color: current.color,
                                            border: `1px solid ${current.border}`,
                                        }}
                                    >
                                        Tier {current.tier} / {USER_TIERS.length}
                                    </span>
                                </div>
                                <div
                                    style={{
                                        color: 'rgba(255, 255, 255, 0.8)',
                                        fontSize: '0.78rem',
                                        marginTop: '0.22rem',
                                        lineHeight: 1.38,
                                    }}
                                >
                                    {current.description}
                                </div>
                            </div>
                        </div>

                        <div
                            className="text-end"
                            style={{
                                flexShrink: 0,
                                padding: '0.35rem 0.7rem',
                                borderRadius: '10px',
                                background: 'rgba(10, 10, 18, 0.4)',
                                border: '1px solid rgba(255, 255, 255, 0.08)',
                            }}
                        >
                            <div className="fw-bold font-mono" style={{ color: current.color, fontSize: '1.15rem', lineHeight: 1.15 }}>
                                {hours.toLocaleString('es-ES')} h
                            </div>
                            <div style={{ color: 'rgba(255, 255, 255, 0.7)', fontSize: '0.7rem', marginTop: '2px' }}>
                                {(hours / 24).toFixed(1)} días vistos
                            </div>
                        </div>
                    </div>

                    {/* Barra de progreso hacia el siguiente tier */}
                    <div style={{ marginTop: '0.95rem' }}>
                        <div
                            className="d-flex justify-content-between align-items-center gap-2"
                            style={{ fontSize: '0.76rem', marginBottom: '0.4rem' }}
                        >
                            <span className="text-white fw-semibold">
                                {next ? `Siguiente rango: ${next.name} ${next.emoji}` : '¡Rango máximo alcanzado!'}
                            </span>
                            <span className="font-mono" style={{ color: current.color, fontWeight: 700 }}>
                                {next ? `Faltan ${hoursToNext.toLocaleString('es-ES')} h · ${progressPercent}%` : '100%'}
                            </span>
                        </div>
                        <div
                            style={{
                                height: 8,
                                borderRadius: '999px',
                                overflow: 'hidden',
                                background: 'rgba(0, 0, 0, 0.42)',
                                border: '1px solid rgba(255, 255, 255, 0.08)',
                            }}
                        >
                            <div
                                style={{
                                    height: '100%',
                                    borderRadius: '999px',
                                    width: `${progressPercent}%`,
                                    background: current.color,
                                    boxShadow: `0 0 12px ${current.color}`,
                                    transition: 'width 0.35s ease',
                                }}
                            />
                        </div>
                    </div>
                </div>

                {/* Escalera completa de 7 tiers */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                    <div
                        className="fw-bold text-uppercase d-flex align-items-center justify-content-between"
                        style={{
                            color: 'var(--perfil-text-muted, #94a3b8)',
                            fontSize: '0.7rem',
                            letterSpacing: '0.07em',
                            padding: '0 0.15rem 0.15rem',
                        }}
                    >
                        <span className="d-inline-flex align-items-center gap-1.5">
                            <Sparkles size={12} />
                            Escalera de Tiers Otaku
                        </span>
                        <span style={{ opacity: 0.75 }}>Horas · Días · Episodios aprox.</span>
                    </div>

                    {USER_TIERS.map((tier) => {
                        const isUnlocked = hours >= tier.minHours
                        const isCurrent = tier.tier === current.tier
                        const rangeLabel =
                            tier.maxHours !== null
                                ? `${tier.minHours.toLocaleString('es-ES')} – ${tier.maxHours.toLocaleString('es-ES')} h`
                                : `${tier.minHours.toLocaleString('es-ES')}+ h`

                        return (
                            <div
                                key={tier.id}
                                style={{
                                    padding: '0.72rem 0.95rem',
                                    borderRadius: '11px',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'space-between',
                                    gap: '0.85rem',
                                    background: isCurrent
                                        ? tier.bg
                                        : isUnlocked
                                          ? 'rgba(255, 255, 255, 0.035)'
                                          : 'rgba(255, 255, 255, 0.015)',
                                    border: `1px solid ${
                                        isCurrent
                                            ? tier.border
                                            : isUnlocked
                                              ? 'rgba(255, 255, 255, 0.09)'
                                              : 'rgba(255, 255, 255, 0.05)'
                                    }`,
                                    borderLeft: `3px solid ${isUnlocked ? tier.color : 'rgba(148, 163, 184, 0.22)'}`,
                                    opacity: isUnlocked ? 1 : 0.65,
                                    transition: 'background 0.18s ease, border-color 0.18s ease',
                                }}
                            >
                                <div className="d-flex align-items-center gap-3" style={{ minWidth: 0, flex: 1 }}>
                                    <div
                                        style={{
                                            width: 34,
                                            height: 34,
                                            borderRadius: '9px',
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                            fontSize: '1.05rem',
                                            background: isUnlocked
                                                ? 'rgba(255, 255, 255, 0.06)'
                                                : 'rgba(255, 255, 255, 0.025)',
                                            border: `1px solid ${isCurrent ? tier.border : 'rgba(255, 255, 255, 0.07)'}`,
                                            flexShrink: 0,
                                        }}
                                    >
                                        {tier.emoji}
                                    </div>

                                    <div style={{ minWidth: 0, flex: 1 }}>
                                        <div className="d-flex align-items-center gap-2 flex-wrap">
                                            <span
                                                className="fw-bold"
                                                style={{
                                                    fontSize: '0.86rem',
                                                    color: isCurrent ? '#ffffff' : isUnlocked ? tier.color : '#94a3b8',
                                                }}
                                            >
                                                Tier {tier.tier} · {tier.name}
                                            </span>
                                            {isCurrent && (
                                                <span
                                                    style={{
                                                        background: tier.color,
                                                        color: '#09090d',
                                                        fontSize: '0.62rem',
                                                        fontWeight: 800,
                                                        letterSpacing: '0.04em',
                                                        padding: '2px 8px',
                                                        borderRadius: '999px',
                                                    }}
                                                >
                                                    ACTUAL
                                                </span>
                                            )}
                                        </div>
                                        <div
                                            className="d-flex align-items-center flex-wrap gap-2"
                                            style={{
                                                fontSize: '0.73rem',
                                                color: 'rgba(226, 232, 240, 0.68)',
                                                marginTop: '2px',
                                            }}
                                        >
                                            <span className="font-mono fw-semibold" style={{ color: isUnlocked ? tier.color : '#94a3b8' }}>
                                                {rangeLabel}
                                            </span>
                                            <span style={{ opacity: 0.45 }}>•</span>
                                            <span>{tier.daysLabel}</span>
                                            <span style={{ opacity: 0.45 }}>•</span>
                                            <span>{tier.episodesLabel}</span>
                                        </div>
                                    </div>
                                </div>

                                <div
                                    style={{
                                        width: 26,
                                        height: 26,
                                        borderRadius: '999px',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        flexShrink: 0,
                                        background: isUnlocked ? 'rgba(255, 255, 255, 0.06)' : 'rgba(255, 255, 255, 0.025)',
                                        border: `1px solid ${isUnlocked ? tier.border : 'rgba(255, 255, 255, 0.06)'}`,
                                    }}
                                    title={isUnlocked ? 'Rango desbloqueado' : 'Rango bloqueado'}
                                >
                                    {isUnlocked ? (
                                        <Check size={14} style={{ color: tier.color }} />
                                    ) : (
                                        <Lock size={12} style={{ color: '#64748b' }} />
                                    )}
                                </div>
                            </div>
                        )
                    })}
                </div>

                {/* Pie con acceso directo a Ranking Global */}
                <div
                    className="d-flex justify-content-between align-items-center gap-2"
                    style={{
                        paddingTop: '0.85rem',
                        borderTop: '1px solid var(--perfil-border, rgba(255, 255, 255, 0.08))',
                    }}
                >
                    <button
                        type="button"
                        onClick={() => {
                            onClose()
                            navigate('/ranking')
                        }}
                        className="ml-btn ml-btn-acento ml-btn-sm d-inline-flex align-items-center gap-2"
                    >
                        <Trophy size={14} />
                        <span>Ver Ranking de Usuarios</span>
                    </button>
                    <button type="button" onClick={onClose} className="ml-btn ml-btn-fantasma ml-btn-sm">
                        Cerrar
                    </button>
                </div>
            </div>
        </Dialogo>
    )
}
