import React, { useState, useEffect } from 'react'
import { AlertTriangle, Send, X, Sparkles, ShieldAlert } from 'lucide-react'
import { moderateAdminUser } from '../services/adminApi'
import { resolveAdminReport } from '../../services/reportsApi'

export interface WarningModalTarget {
    id: string
    name: string
    username: string
    email?: string
    avatar_url?: string
    warnings?: number
    status?: 'active' | 'warned' | 'suspended' | string
}

export interface WarningReportContext {
    reportId: string
    reason: string
    targetComment?: string
    contextLabel?: string
}

interface AdminCustomWarningModalProps {
    target: WarningModalTarget | null
    reportContext?: WarningReportContext | null
    onClose: () => void
    onSuccess: (result: {
        userId: string
        newWarnings: number
        newStatus: 'warned' | 'suspended' | 'active'
        resolvedReportId?: string
        purgedContent?: boolean
        summaryMessage: string
    }) => void
}

const WARNING_PRESETS: Array<{
    id: string
    label: string
    title: string
    severity: 'low' | 'medium' | 'high'
    buildMessage: (name: string, ctx?: WarningReportContext | null) => string
}> = [
    {
        id: 'toxicity',
        label: 'Conducta ofensiva',
        title: 'Advertencia por conducta en la comunidad',
        severity: 'high',
        buildMessage: (name, ctx) =>
            `Hola ${name}, detectamos un comentario o interacción que infringe nuestras normas de respeto comunitario${ctx?.contextLabel ? ` en ${ctx.contextLabel}` : ''}. Por favor mantén un trato cordial; la reincidencia conlleva suspensión de cuenta.`,
    },
    {
        id: 'spoilers',
        label: 'Spoilers sin etiqueta',
        title: 'Aviso por publicar spoilers sin etiqueta',
        severity: 'medium',
        buildMessage: (name, ctx) =>
            `Hola ${name}, recuerda marcar siempre los adelantos de trama con la etiqueta de spoiler${ctx?.contextLabel ? ` (${ctx.contextLabel})` : ''} para no arruinar la experiencia de otros miembros de Animigos.`,
    },
    {
        id: 'spam',
        label: 'Spam / Enlaces',
        title: 'Advertencia por spam o enlaces no permitidos',
        severity: 'low',
        buildMessage: (name) =>
            `Hola ${name}, hemos registrado actividad repetitiva o enlaces promocionales no permitidos desde tu cuenta. Evita el spam para conservar tu cuenta activa.`,
    },
    {
        id: 'profile',
        label: 'Perfil / Bio inapropiada',
        title: 'Solicitud de ajuste en tu perfil público',
        severity: 'medium',
        buildMessage: (name) =>
            `Hola ${name}, revisamos tu perfil y te pedimos mantener tu nombre visible, biografía y avatar acordes a las normas de convivencia de Animigos.`,
    },
]

export const AdminCustomWarningModal: React.FC<AdminCustomWarningModalProps> = ({
    target,
    reportContext,
    onClose,
    onSuccess,
}) => {
    const [title, setTitle] = useState('Has recibido una advertencia administrativa')
    const [message, setMessage] = useState('')
    const [severity, setSeverity] = useState<'low' | 'medium' | 'high'>('medium')
    const [closeReport, setCloseReport] = useState(true)
    const [purgeContent, setPurgeContent] = useState(false)
    const [isSending, setIsSending] = useState(false)
    const [errorMsg, setErrorMsg] = useState<string | null>(null)

    useEffect(() => {
        if (!target) return
        setErrorMsg(null)
        if (reportContext) {
            setTitle('Advertencia por reporte verificado de moderación')
            setSeverity('high')
            setCloseReport(true)
            setPurgeContent(Boolean(reportContext.targetComment))
            setMessage(
                `Hola ${target.name}, el equipo de moderación revisó un reporte en ${reportContext.contextLabel || 'la plataforma'} (${reportContext.reason}). Te pedimos respetar las normas comunitarias de Animigos para evitar la suspensión de tu cuenta.`
            )
        } else {
            setTitle('Has recibido una advertencia administrativa')
            setSeverity('medium')
            setCloseReport(false)
            setPurgeContent(false)
            setMessage(
                `Hola ${target.name}, te enviamos este aviso personalizado desde administración para recordarte mantener una convivencia respetuosa en Animigos.`
            )
        }
    }, [target, reportContext])

    if (!target) return null

    const cleanHandle = (target.username || target.name || '').replace(/^@+/, '')

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        if (!message.trim()) {
            setErrorMsg('Escribe el mensaje personalizado para el usuario.')
            return
        }
        setIsSending(true)
        setErrorMsg(null)
        try {
            const res = await moderateAdminUser(target.id, 'warn', message.trim(), {
                username: cleanHandle,
                email: target.email,
                title: title.trim() || 'Has recibido una advertencia administrativa',
                severity,
                resolve_report_id: reportContext && closeReport && !purgeContent ? reportContext.reportId : undefined,
            })

            let didPurge = false
            if (reportContext && (purgeContent || closeReport)) {
                if (purgeContent) {
                    const repRes = await resolveAdminReport(reportContext.reportId, 'resolved', { purgeContent: true })
                    didPurge = Boolean(repRes.purged)
                }
            }

            const updatedWarnings = Number(res.moderation?.warnings ?? (target.warnings || 0) + 1)
            const updatedStatus = (res.moderation?.status as 'warned' | 'suspended' | 'active') || 'warned'

            onSuccess({
                userId: res.user_id || target.id,
                newWarnings: updatedWarnings,
                newStatus: updatedStatus,
                resolvedReportId: reportContext && closeReport ? reportContext.reportId : undefined,
                purgedContent: didPurge,
                summaryMessage: didPurge
                    ? `Advertencia personalizada enviada a @${cleanHandle}, contenido purgado y reporte cerrado`
                    : `Advertencia personalizada enviada a @${cleanHandle}`,
            })
            onClose()
        } catch (err: any) {
            setErrorMsg(err?.message || 'No se pudo enviar la advertencia personalizada.')
        } finally {
            setIsSending(false)
        }
    }

    return (
        <div
            className="position-fixed top-0 start-0 w-100 h-100 d-flex align-items-center justify-content-center p-3"
            style={{ backgroundColor: 'rgba(5, 7, 12, 0.82)', backdropFilter: 'blur(7px)', zIndex: 1080 }}
            onClick={() => !isSending && onClose()}
        >
            <div
                className="admin-card w-100 custom-scrollbar"
                style={{ maxWidth: 580, maxHeight: '92vh', overflowY: 'auto', border: '1px solid var(--admin-amber-border)' }}
                onClick={(e) => e.stopPropagation()}
            >
                <div className="d-flex justify-content-between align-items-start gap-2 mb-3">
                    <div className="d-flex align-items-center gap-2.5">
                        <div
                            className="d-flex align-items-center justify-content-center rounded-circle"
                            style={{
                                width: 38,
                                height: 38,
                                backgroundColor: 'rgba(245, 158, 11, 0.16)',
                                border: '1px solid var(--admin-amber-border)',
                                color: 'var(--admin-amber)',
                                flexShrink: 0,
                            }}
                        >
                            <AlertTriangle size={18} />
                        </div>
                        <div>
                            <h3 className="admin-title m-0" style={{ fontSize: '1.05rem' }}>
                                Enviar Advertencia Personalizada
                            </h3>
                            <span className="admin-subtitle">
                                Llegará de inmediato a la campana de notificaciones de <strong>@{cleanHandle}</strong>
                            </span>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        disabled={isSending}
                        className="admin-btn admin-btn-secondary p-1.5"
                        aria-label="Cerrar modal"
                    >
                        <X size={15} />
                    </button>
                </div>

                {/* Resumen del destinatario */}
                <div
                    className="p-2.5 rounded-2 mb-3 d-flex justify-content-between align-items-center gap-2"
                    style={{ backgroundColor: 'var(--admin-surface-2)', border: '1px solid var(--admin-border-subtle)' }}
                >
                    <div className="d-flex align-items-center gap-2.5">
                        {target.avatar_url ? (
                            <img
                                src={target.avatar_url}
                                alt={target.name}
                                style={{ width: 32, height: 32, borderRadius: '50%', objectFit: 'cover' }}
                            />
                        ) : (
                            <div
                                className="d-flex align-items-center justify-content-center rounded-circle fw-bold text-white"
                                style={{ width: 32, height: 32, backgroundColor: 'var(--admin-surface-3)', fontSize: '0.8rem' }}
                            >
                                {(target.name || 'U').slice(0, 1).toUpperCase()}
                            </div>
                        )}
                        <div>
                            <div className="text-white fw-semibold" style={{ fontSize: '0.86rem' }}>
                                {target.name} <span className="font-mono" style={{ color: 'var(--admin-text-muted)', fontSize: '0.75rem' }}>@{cleanHandle}</span>
                            </div>
                            {target.email && (
                                <div className="font-mono" style={{ color: 'var(--admin-text-muted)', fontSize: '0.72rem' }}>
                                    {target.email}
                                </div>
                            )}
                        </div>
                    </div>
                    <span className="admin-badge admin-badge-warning font-mono">
                        {target.warnings || 0} adv. previas → {(target.warnings || 0) + 1}
                    </span>
                </div>

                {reportContext && (
                    <div
                        className="p-2.5 rounded-2 mb-3"
                        style={{ backgroundColor: 'rgba(244, 63, 94, 0.08)', border: '1px solid var(--admin-rose-border)' }}
                    >
                        <div className="d-flex align-items-center gap-1.5 mb-1" style={{ color: '#fb7185', fontSize: '0.76rem', fontWeight: 600 }}>
                            <ShieldAlert size={13} />
                            <span>Reporte #{reportContext.reportId}: {reportContext.reason}</span>
                        </div>
                        {reportContext.targetComment && (
                            <div className="text-white fst-italic" style={{ fontSize: '0.8rem', opacity: 0.9 }}>
                                "{reportContext.targetComment}"
                            </div>
                        )}
                    </div>
                )}

                {/* Plantillas rápidas */}
                <div className="mb-3">
                    <label className="admin-kpi-kicker d-block mb-1.5">Plantillas rápidas (opcional)</label>
                    <div className="d-flex flex-wrap gap-1.5">
                        {WARNING_PRESETS.map((preset) => (
                            <button
                                key={preset.id}
                                type="button"
                                onClick={() => {
                                    setTitle(preset.title)
                                    setSeverity(preset.severity)
                                    setMessage(preset.buildMessage(target.name, reportContext))
                                }}
                                className="admin-btn admin-btn-secondary d-inline-flex align-items-center gap-1"
                                style={{ fontSize: '0.74rem', padding: '0.28rem 0.6rem' }}
                            >
                                <Sparkles size={11} style={{ color: 'var(--admin-amber)' }} />
                                <span>{preset.label}</span>
                            </button>
                        ))}
                    </div>
                </div>

                <form onSubmit={handleSubmit}>
                    <div className="row g-2.5 mb-2.5">
                        <div className="col-12 col-sm-8">
                            <label className="admin-kpi-kicker d-block mb-1">Título del aviso</label>
                            <input
                                type="text"
                                value={title}
                                onChange={(e) => setTitle(e.target.value)}
                                maxLength={140}
                                className="w-100 px-3 py-2 rounded text-white"
                                style={{
                                    backgroundColor: 'var(--admin-surface-2)',
                                    border: '1px solid var(--admin-border)',
                                    fontSize: '0.82rem',
                                }}
                                placeholder="Ej: Advertencia por spoilers sin etiqueta"
                            />
                        </div>
                        <div className="col-12 col-sm-4">
                            <label className="admin-kpi-kicker d-block mb-1">Severidad</label>
                            <select
                                value={severity}
                                onChange={(e) => setSeverity(e.target.value as 'low' | 'medium' | 'high')}
                                className="w-100 px-2.5 py-2 rounded text-white"
                                style={{
                                    backgroundColor: 'var(--admin-surface-2)',
                                    border: '1px solid var(--admin-border)',
                                    fontSize: '0.82rem',
                                }}
                            >
                                <option value="low">Baja (Preventiva)</option>
                                <option value="medium">Media (Formal)</option>
                                <option value="high">Alta (Último aviso)</option>
                            </select>
                        </div>
                    </div>

                    <div className="mb-3">
                        <div className="d-flex justify-content-between align-items-center mb-1">
                            <label className="admin-kpi-kicker">Mensaje personalizado para el usuario</label>
                            <span className="font-mono" style={{ fontSize: '0.7rem', color: 'var(--admin-text-muted)' }}>
                                {message.length}/600
                            </span>
                        </div>
                        <textarea
                            rows={4}
                            required
                            maxLength={600}
                            value={message}
                            onChange={(e) => setMessage(e.target.value)}
                            className="w-100 px-3 py-2 rounded text-white"
                            style={{
                                backgroundColor: 'var(--admin-surface-2)',
                                border: '1px solid var(--admin-border)',
                                fontSize: '0.83rem',
                                lineHeight: 1.45,
                                resize: 'vertical',
                            }}
                            placeholder="Escribe aquí la advertencia detallada que verá el usuario..."
                        />
                    </div>

                    {/* Vista previa en vivo */}
                    <div
                        className="p-2.5 rounded-2 mb-3"
                        style={{
                            backgroundColor: 'rgba(234, 179, 8, 0.07)',
                            border: '1px dashed rgba(234, 179, 8, 0.35)',
                        }}
                    >
                        <div className="font-mono mb-1" style={{ fontSize: '0.68rem', color: '#facc15', textTransform: 'uppercase' }}>
                            Vista previa en notificaciones del usuario
                        </div>
                        <div className="fw-semibold" style={{ fontSize: '0.82rem', color: '#fde047' }}>
                            {title || 'Has recibido una advertencia administrativa'}
                        </div>
                        <div className="mt-1" style={{ fontSize: '0.79rem', color: '#fef08a', lineHeight: 1.4 }}>
                            {message || 'Tu mensaje personalizado aparecerá aquí...'}
                        </div>
                    </div>

                    {reportContext && (
                        <div className="d-flex flex-column gap-1.5 mb-3 p-2.5 rounded-2" style={{ backgroundColor: 'var(--admin-surface-2)' }}>
                            <label className="d-flex align-items-center gap-2 text-white" style={{ fontSize: '0.8rem', cursor: 'pointer' }}>
                                <input
                                    type="checkbox"
                                    checked={closeReport}
                                    onChange={(e) => setCloseReport(e.target.checked)}
                                />
                                <span>Marcar denuncia #{reportContext.reportId} como resuelta al enviar</span>
                            </label>
                            {reportContext.targetComment && (
                                <label className="d-flex align-items-center gap-2" style={{ fontSize: '0.8rem', color: '#fda4af', cursor: 'pointer' }}>
                                    <input
                                        type="checkbox"
                                        checked={purgeContent}
                                        onChange={(e) => {
                                            setPurgeContent(e.target.checked)
                                            if (e.target.checked) setCloseReport(true)
                                        }}
                                    />
                                    <span>Eliminar también el comentario/publicación reportada de PostgreSQL</span>
                                </label>
                            )}
                        </div>
                    )}

                    {errorMsg && (
                        <div className="p-2 rounded mb-3 text-danger small" style={{ backgroundColor: 'rgba(244, 63, 94, 0.12)' }}>
                            {errorMsg}
                        </div>
                    )}

                    <div className="d-flex justify-content-end gap-2">
                        <button
                            type="button"
                            onClick={onClose}
                            disabled={isSending}
                            className="admin-btn admin-btn-secondary"
                        >
                            Cancelar
                        </button>
                        <button
                            type="submit"
                            disabled={isSending || !message.trim()}
                            className="admin-btn d-inline-flex align-items-center gap-1.5"
                            style={{ backgroundColor: 'var(--admin-amber)', color: '#090B10', fontWeight: 700 }}
                        >
                            <Send size={13} />
                            <span>{isSending ? 'Enviando...' : 'Enviar Advertencia Personalizada'}</span>
                        </button>
                    </div>
                </form>
            </div>
        </div>
    )
}
