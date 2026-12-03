import { useState, useEffect, useMemo } from 'react'
import {
    ShieldAlert,
    Search,
    AlertTriangle,
    Trash2,
    MessageSquare,
    CheckCircle2,
    Send,
    RefreshCw,
    ChevronRight,
    UserX,
    Ban,
    RotateCcw,
    History,
} from 'lucide-react'
import {
    getAdminUsers,
    moderateAdminUser,
    getAdminUserActions,
    revertAdminUserAction,
    type AdminUserItem,
    type AdminUserActionItem,
} from '../services/adminApi'
import {
    fetchAdminReports,
    resolveAdminReport,
    type AdminReportTicket,
} from '../../services/reportsApi'
import { AdminSubViewBar, useAdminSubView, type SubViewOption } from '../components/AdminSubViewBar'
import {
    AdminCustomWarningModal,
    type WarningModalTarget,
    type WarningReportContext,
} from '../components/AdminCustomWarningModal'

type ModerationSubView = 'reports-queue' | 'user-discipline' | 'comments-audit'

interface ModerationPageProps {
    onOpenUserHistory?: (userId: string, label?: string) => void
}

export function ModerationPage({ onOpenUserHistory }: ModerationPageProps) {
    const [users, setUsers] = useState<AdminUserItem[]>([])
    const [isLoadingUsers, setIsLoadingUsers] = useState(false)
    const [activeSubView, setActiveSubView] = useAdminSubView<ModerationSubView>()
    const [focusedCategory, setFocusedCategory] = useState<'toxicity' | 'spoilers' | 'spam'>('toxicity')

    // Filtros en Cola de Reportes
    const [reportStatusFilter, setReportStatusFilter] = useState<'open' | 'resolved' | 'dismissed' | 'all'>('open')
    const [reportSearch, setReportSearch] = useState('')
    const [reports, setReports] = useState<AdminReportTicket[]>([])
    const [openReportsTotal, setOpenReportsTotal] = useState(0)

    // Filtros en Sub-Vista Disciplinaria
    const [searchQuery, setSearchQuery] = useState('')
    const [statusFilter, setStatusFilter] = useState<'all' | 'warned' | 'active' | 'suspended'>('all')

    // Comentarios reales en Sub-Vista 3
    const [realComments, setRealComments] = useState<AdminUserActionItem[]>([])
    const [commentsSearch, setCommentsSearch] = useState('')

    // Modal de Advertencia Personalizada
    const [warningModalTarget, setWarningModalTarget] = useState<WarningModalTarget | null>(null)
    const [warningReportCtx, setWarningReportCtx] = useState<WarningReportContext | null>(null)

    // Modal de Suspensión / Reactivación desde Reportes o Disciplina
    const [suspendModal, setSuspendModal] = useState<{
        mode: 'suspend' | 'activate'
        userId: string
        userName: string
        username: string
        email?: string
        report?: AdminReportTicket
    } | null>(null)
    const [suspendReason, setSuspendReason] = useState('Incumplimiento reiterado o grave de las normas comunitarias')
    const [suspendCloseReport, setSuspendCloseReport] = useState(true)
    const [suspendPurgeContent, setSuspendPurgeContent] = useState(false)
    const [isExecutingSuspend, setIsExecutingSuspend] = useState(false)

    const [toast, setToast] = useState<{ show: boolean; msg: string }>({ show: false, msg: '' })

    const triggerToast = (msg: string) => {
        setToast({ show: true, msg })
        setTimeout(() => setToast({ show: false, msg: '' }), 3800)
    }

    const loadAllModerationData = async (repStatus = reportStatusFilter) => {
        setIsLoadingUsers(true)
        try {
            const [usersData, reportsData, openData, actionsData] = await Promise.all([
                getAdminUsers(),
                fetchAdminReports(repStatus).catch(() => []),
                repStatus === 'open' ? Promise.resolve(null) : fetchAdminReports('open').catch(() => []),
                getAdminUserActions({ category: 'comments', only_text: true, limit: 100 }).catch(() => null),
            ])
            setUsers(usersData.users)
            setReports(reportsData)
            setOpenReportsTotal(repStatus === 'open' ? reportsData.length : (openData ? openData.length : 0))
            if (actionsData?.actions) {
                setRealComments(actionsData.actions)
            }
        } catch (err) {
            console.error('Error loading moderation data:', err)
        } finally {
            setIsLoadingUsers(false)
        }
    }

    useEffect(() => {
        loadAllModerationData(reportStatusFilter)
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [reportStatusFilter])

    const filteredReports = useMemo(() => {
        const q = reportSearch.trim().toLowerCase()
        if (!q) return reports
        return reports.filter((r) => {
            const hay = [
                r.reportedUserName,
                r.reportedUserUsername || '',
                r.reportedUserEmail,
                r.reporterName,
                r.reason,
                r.targetComment || '',
                r.context,
                r.id,
            ]
                .join(' ')
                .toLowerCase()
            return hay.includes(q)
        })
    }, [reports, reportSearch])

    const filteredUsers = useMemo(() => {
        return users.filter((u) => {
            const q = searchQuery.toLowerCase().trim()
            const matchesQuery =
                !q ||
                u.name.toLowerCase().includes(q) ||
                u.id.toLowerCase().includes(q) ||
                u.email.toLowerCase().includes(q) ||
                u.username.toLowerCase().includes(q)

            let matchesStatus = true
            if (statusFilter === 'warned') matchesStatus = (u.warnings > 0 || u.status === 'warned') && u.status !== 'suspended'
            else if (statusFilter === 'active') matchesStatus = u.status === 'active' && u.warnings === 0
            else if (statusFilter === 'suspended') matchesStatus = u.status === 'suspended'

            return matchesQuery && matchesStatus
        })
    }, [users, searchQuery, statusFilter])

    const filteredComments = useMemo(() => {
        const q = commentsSearch.trim().toLowerCase()
        if (!q) return realComments
        return realComments.filter((c) => {
            const hay = `${c.user.name} ${c.user.username} ${c.content_text} ${c.target_label} ${c.summary}`.toLowerCase()
            return hay.includes(q)
        })
    }, [realComments, commentsSearch])

    const categoryBreakdown = useMemo(() => {
        const total = reports.length
        const toxCount = reports.filter((r) => r.category === 'toxicity').length
        const spCount = reports.filter((r) => r.category === 'spoilers').length
        const spamCount = reports.filter((r) => r.category === 'spam').length

        return [
            {
                id: 'toxicity' as const,
                label: 'Conducta Hostil / Toxicidad',
                count: toxCount,
                pct: total > 0 ? Math.round((toxCount / total) * 100) : 0,
                color: 'var(--admin-rose)',
                sla: `${toxCount} reportes`,
                policy: 'Advertencia personalizada al 1er reporte verificado; suspensión inmediata de cuenta ante gravedad o reincidencia.',
            },
            {
                id: 'spoilers' as const,
                label: 'Spoilers sin Etiqueta',
                count: spCount,
                pct: total > 0 ? Math.round((spCount / total) * 100) : 0,
                color: 'var(--admin-amber)',
                sla: `${spCount} reportes`,
                policy: 'Purga inmediata del comentario en PostgreSQL y advertencia preventiva personalizada.',
            },
            {
                id: 'spam' as const,
                label: 'Spam / Contenido Inapropiado',
                count: spamCount,
                pct: total > 0 ? Math.round((spamCount / total) * 100) : 0,
                color: 'var(--admin-focus)',
                sla: `${spamCount} reportes`,
                policy: 'Eliminación del mensaje y suspensión de cuenta con revocación de sesiones activas.',
            },
        ]
    }, [reports])

    const openWarningFromReport = (rep: AdminReportTicket) => {
        setWarningModalTarget({
            id: rep.reportedUserId,
            name: rep.reportedUserName,
            username: rep.reportedUserUsername || rep.reportedUserName,
            email: rep.reportedUserEmail,
            avatar_url: rep.reportedUserAvatar,
            warnings: rep.reportedUserWarnings ?? 0,
            status: rep.reportedUserStatus || 'active',
        })
        setWarningReportCtx({
            reportId: rep.id,
            reason: rep.reason,
            targetComment: rep.targetComment,
            contextLabel: rep.context,
        })
    }

    const openWarningForUser = (u: AdminUserItem) => {
        setWarningReportCtx(null)
        setWarningModalTarget({
            id: u.id,
            name: u.name,
            username: u.username,
            email: u.email,
            avatar_url: u.avatar_url,
            warnings: u.warnings,
            status: u.status,
        })
    }

    const openSuspendFromReport = (rep: AdminReportTicket) => {
        const isCurrentlySuspended = rep.reportedUserStatus === 'suspended'
        setSuspendReason(
            isCurrentlySuspended
                ? 'Cuenta reactivada por revisión de moderación'
                : `Reporte #${rep.id} (${rep.context}): ${rep.reason}`
        )
        setSuspendCloseReport(!isCurrentlySuspended && rep.status === 'open')
        setSuspendPurgeContent(!isCurrentlySuspended && Boolean(rep.targetComment))
        setSuspendModal({
            mode: isCurrentlySuspended ? 'activate' : 'suspend',
            userId: rep.reportedUserId,
            userName: rep.reportedUserName,
            username: (rep.reportedUserUsername || rep.reportedUserName).replace(/^@+/, ''),
            email: rep.reportedUserEmail,
            report: rep,
        })
    }

    const openSuspendForUser = (u: AdminUserItem) => {
        const isCurrentlySuspended = u.status === 'suspended'
        setSuspendReason(
            isCurrentlySuspended
                ? 'Cuenta reactivada por moderación'
                : 'Incumplimiento de las normas comunitarias de Animigos'
        )
        setSuspendCloseReport(false)
        setSuspendPurgeContent(false)
        setSuspendModal({
            mode: isCurrentlySuspended ? 'activate' : 'suspend',
            userId: u.id,
            userName: u.name,
            username: u.username.replace(/^@+/, ''),
            email: u.email,
        })
    }

    const handleConfirmSuspendOrActivate = async () => {
        if (!suspendModal) return
        setIsExecutingSuspend(true)
        try {
            const { mode, userId, username, email, report } = suspendModal
            const res = await moderateAdminUser(userId, mode, suspendReason.trim(), {
                username,
                email,
                resolve_report_id: report && suspendCloseReport && !suspendPurgeContent ? report.id : undefined,
            })

            if (report && suspendPurgeContent) {
                await resolveAdminReport(report.id, 'resolved', { purgeContent: true })
            }

            const nextStatus = mode === 'suspend' ? 'suspended' : ((res.moderation?.status as any) || 'active')

            setUsers((prev) =>
                prev.map((u) =>
                    u.id === userId || u.username.replace(/^@+/, '').toLowerCase() === username.toLowerCase()
                        ? { ...u, status: nextStatus, reason: suspendReason.trim() }
                        : u
                )
            )
            setReports((prev) => {
                const updated = prev.map((r) =>
                    r.reportedUserId === userId ||
                    (r.reportedUserUsername || '').toLowerCase() === username.toLowerCase()
                        ? { ...r, reportedUserStatus: nextStatus }
                        : r
                )
                if (report && (suspendCloseReport || suspendPurgeContent) && reportStatusFilter === 'open') {
                    return updated.filter((r) => r.id !== report.id)
                }
                return updated.map((r) =>
                    report && r.id === report.id && (suspendCloseReport || suspendPurgeContent)
                        ? { ...r, status: 'resolved' }
                        : r
                )
            })
            if (report && (suspendCloseReport || suspendPurgeContent) && report.status === 'open') {
                setOpenReportsTotal((c) => Math.max(0, c - 1))
            }

            triggerToast(
                mode === 'suspend'
                    ? `Cuenta @${username} suspendida y sesiones cerradas`
                    : `Cuenta @${username} reactivada correctamente`
            )
            setSuspendModal(null)
        } catch (err: any) {
            triggerToast(err?.message || 'Error al cambiar estado de la cuenta')
            setSuspendModal(null)
        } finally {
            setIsExecutingSuspend(false)
        }
    }

    const handleResolveOrPurgeReport = async (
        rep: AdminReportTicket,
        action: 'resolved' | 'dismissed' | 'reopen',
        purgeContent = false
    ) => {
        try {
            const res = await resolveAdminReport(rep.id, action, { purgeContent })
            if (reportStatusFilter !== 'all' && reportStatusFilter !== res.status) {
                setReports((prev) => prev.filter((r) => r.id !== rep.id))
            } else {
                setReports((prev) => prev.map((r) => (r.id === rep.id ? { ...r, status: res.status } : r)))
            }
            if (rep.status === 'open' && action !== 'reopen') {
                setOpenReportsTotal((c) => Math.max(0, c - 1))
            } else if (action === 'reopen') {
                setOpenReportsTotal((c) => c + 1)
            }
            triggerToast(
                purgeContent
                    ? `Contenido purgado de PostgreSQL y denuncia #${rep.id} resuelta`
                    : action === 'reopen'
                    ? `Denuncia #${rep.id} reabierta`
                    : `Denuncia #${rep.id} marcada como ${action === 'dismissed' ? 'descartada' : 'resuelta'}`
            )
        } catch (err: any) {
            triggerToast(err?.message || 'Error al actualizar reporte')
        }
    }

    const handleClearWarnings = async (u: AdminUserItem) => {
        try {
            await moderateAdminUser(u.id, 'clear_warnings', 'Historial de advertencias limpiado por admin', {
                username: u.username.replace(/^@+/, ''),
                email: u.email,
            })
            setUsers((prev) =>
                prev.map((item) =>
                    item.id === u.id
                        ? { ...item, warnings: 0, status: item.status === 'suspended' ? 'suspended' : 'active' }
                        : item
                )
            )
            triggerToast(`Advertencias de ${u.name} restablecidas a 0`)
        } catch (err: any) {
            triggerToast(err?.message || 'Error al limpiar advertencias')
        }
    }

    const handleRevertCommentAction = async (act: AdminUserActionItem) => {
        try {
            const res = await revertAdminUserAction(act.revert_payload)
            setRealComments((prev) => prev.filter((c) => c.id !== act.id))
            triggerToast(res.message || 'Comentario revertido de PostgreSQL')
        } catch (err: any) {
            triggerToast(err?.message || 'No se pudo eliminar el comentario')
        }
    }

    const subViewOptions: SubViewOption<ModerationSubView>[] = [
        { id: 'reports-queue', label: 'Cola de Denuncias', badge: `${openReportsTotal}` },
        {
            id: 'user-discipline',
            label: 'Auditoría de Usuarios',
            badge: `${users.filter((u) => u.warnings > 0 || u.status === 'suspended').length}`,
        },
        { id: 'comments-audit', label: 'Moderación de Comentarios', badge: `${realComments.length}` },
    ]

    const renderModals = () => (
        <>
            <AdminCustomWarningModal
                target={warningModalTarget}
                reportContext={warningReportCtx}
                onClose={() => {
                    setWarningModalTarget(null)
                    setWarningReportCtx(null)
                }}
                onSuccess={(res) => {
                    setUsers((prev) =>
                        prev.map((u) =>
                            u.id === res.userId ||
                            u.username.replace(/^@+/, '').toLowerCase() ===
                                (warningModalTarget?.username || '').replace(/^@+/, '').toLowerCase()
                                ? { ...u, warnings: res.newWarnings, status: res.newStatus }
                                : u
                        )
                    )
                    setReports((prev) => {
                        const updated = prev.map((r) =>
                            r.reportedUserId === res.userId
                                ? { ...r, reportedUserWarnings: res.newWarnings, reportedUserStatus: res.newStatus }
                                : r
                        )
                        if (res.resolvedReportId && reportStatusFilter === 'open') {
                            return updated.filter((r) => r.id !== res.resolvedReportId)
                        }
                        return updated.map((r) =>
                            res.resolvedReportId && r.id === res.resolvedReportId ? { ...r, status: 'resolved' } : r
                        )
                    })
                    if (res.resolvedReportId) {
                        setOpenReportsTotal((c) => Math.max(0, c - 1))
                    }
                    triggerToast(res.summaryMessage)
                }}
            />

            {suspendModal && (
                <div
                    className="position-fixed top-0 start-0 w-100 h-100 d-flex align-items-center justify-content-center p-3"
                    style={{ backgroundColor: 'rgba(5, 7, 12, 0.82)', backdropFilter: 'blur(7px)', zIndex: 1080 }}
                    onClick={() => !isExecutingSuspend && setSuspendModal(null)}
                >
                    <div
                        className="admin-card w-100"
                        style={{
                            maxWidth: 500,
                            border: suspendModal.mode === 'suspend' ? '1px solid var(--admin-rose-border)' : '1px solid var(--admin-border)',
                        }}
                        onClick={(e) => e.stopPropagation()}
                    >
                        <h3 className="admin-title mb-1.5" style={{ fontSize: '1.05rem' }}>
                            {suspendModal.mode === 'suspend'
                                ? `Suspender cuenta de @${suspendModal.username}`
                                : `Reactivar cuenta de @${suspendModal.username}`}
                        </h3>
                        <p className="admin-subtitle mb-3" style={{ fontSize: '0.83rem', lineHeight: 1.45 }}>
                            {suspendModal.mode === 'suspend'
                                ? `Se bloqueará el inicio de sesión de ${suspendModal.userName}, se revocarán todas sus sesiones activas de inmediato y verá el motivo al intentar ingresar.`
                                : `Se restaurará el acceso de ${suspendModal.userName} a la plataforma Animigos.`}
                        </p>

                        <div className="mb-3">
                            <label className="admin-kpi-kicker d-block mb-1">
                                {suspendModal.mode === 'suspend' ? 'Motivo personalizado de suspensión' : 'Nota de reactivación'}
                            </label>
                            <textarea
                                rows={3}
                                value={suspendReason}
                                onChange={(e) => setSuspendReason(e.target.value)}
                                className="w-100 px-3 py-2 rounded text-white"
                                style={{
                                    backgroundColor: 'var(--admin-surface-2)',
                                    border: '1px solid var(--admin-border)',
                                    fontSize: '0.82rem',
                                }}
                                placeholder="Escribe el motivo que verá el usuario..."
                            />
                        </div>

                        {suspendModal.report && suspendModal.mode === 'suspend' && (
                            <div className="d-flex flex-column gap-1.5 mb-3 p-2.5 rounded-2" style={{ backgroundColor: 'var(--admin-surface-2)' }}>
                                <label className="d-flex align-items-center gap-2 text-white" style={{ fontSize: '0.8rem', cursor: 'pointer' }}>
                                    <input
                                        type="checkbox"
                                        checked={suspendCloseReport}
                                        onChange={(e) => setSuspendCloseReport(e.target.checked)}
                                    />
                                    <span>Cerrar denuncia #{suspendModal.report.id} como resuelta</span>
                                </label>
                                {suspendModal.report.targetComment && (
                                    <label className="d-flex align-items-center gap-2" style={{ fontSize: '0.8rem', color: '#fda4af', cursor: 'pointer' }}>
                                        <input
                                            type="checkbox"
                                            checked={suspendPurgeContent}
                                            onChange={(e) => {
                                                setSuspendPurgeContent(e.target.checked)
                                                if (e.target.checked) setSuspendCloseReport(true)
                                            }}
                                        />
                                        <span>Eliminar también el comentario/publicación reportada</span>
                                    </label>
                                )}
                            </div>
                        )}

                        <div className="d-flex justify-content-end gap-2">
                            <button
                                type="button"
                                onClick={() => setSuspendModal(null)}
                                disabled={isExecutingSuspend}
                                className="admin-btn admin-btn-secondary"
                            >
                                Cancelar
                            </button>
                            <button
                                type="button"
                                disabled={isExecutingSuspend}
                                onClick={handleConfirmSuspendOrActivate}
                                className="admin-btn d-inline-flex align-items-center gap-1.5"
                                style={{
                                    backgroundColor: suspendModal.mode === 'suspend' ? '#e11d48' : 'var(--admin-emerald)',
                                    color: suspendModal.mode === 'suspend' ? '#ffffff' : '#090B10',
                                    fontWeight: 700,
                                }}
                            >
                                {suspendModal.mode === 'suspend' ? <Ban size={13} /> : <RotateCcw size={13} />}
                                <span>
                                    {isExecutingSuspend
                                        ? 'Procesando...'
                                        : suspendModal.mode === 'suspend'
                                        ? 'Suspender Cuenta Ahora'
                                        : 'Reactivar Cuenta'}
                                </span>
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </>
    )

    // ============================================================
    // NIVEL 2: SUB-VISTAS INTEGRADAS A PANTALLA COMPLETA
    // ============================================================
    if (activeSubView) {
        return (
            <div className="admin-viewport-shell admin-anim-subview">
                <AdminSubViewBar
                    sectionTitle="Centro de Moderación"
                    activeSubView={activeSubView}
                    options={subViewOptions}
                    onSelectSubView={setActiveSubView}
                    onBack={() => setActiveSubView(null)}
                />

                {toast.show && (
                    <div className="admin-correlative-bridge">
                        <span className="text-white d-flex align-items-center gap-2">
                            <CheckCircle2 size={15} style={{ color: 'var(--admin-emerald)' }} />
                            {toast.msg}
                        </span>
                    </div>
                )}

                {/* SUB-VISTA 1: BANDEJA DE RESOLUCIÓN DE DENUNCIAS */}
                {activeSubView === 'reports-queue' && (
                    <div className="admin-card">
                        <div className="d-flex flex-wrap justify-content-between align-items-center gap-3 mb-3">
                            <div>
                                <h2 className="admin-title m-0" style={{ fontSize: '1.1rem' }}>
                                    Panel de Reportes de la Comunidad ({filteredReports.length})
                                </h2>
                                <span className="admin-subtitle">
                                    Envía advertencias personalizadas, suspende cuentas infractoras, purga comentarios o audita su historial
                                </span>
                            </div>

                            <div className="d-flex flex-wrap align-items-center gap-2">
                                <div className="admin-input-wrapper d-flex align-items-center gap-2">
                                    <Search size={14} style={{ color: 'var(--admin-text-muted)' }} />
                                    <input
                                        type="text"
                                        placeholder="Buscar por palabra o @usuario..."
                                        value={reportSearch}
                                        onChange={(e) => setReportSearch(e.target.value)}
                                        className="bg-transparent border-0 text-white"
                                        style={{ fontSize: '0.8rem', outline: 'none', width: 210 }}
                                    />
                                </div>

                                <div className="admin-subview-switcher">
                                    {[
                                        { id: 'open', label: 'Abiertos' },
                                        { id: 'resolved', label: 'Resueltos' },
                                        { id: 'dismissed', label: 'Descartados' },
                                        { id: 'all', label: 'Todos' },
                                    ].map((st) => (
                                        <button
                                            key={st.id}
                                            type="button"
                                            onClick={() => setReportStatusFilter(st.id as any)}
                                            className={`admin-subview-pill ${reportStatusFilter === st.id ? 'active' : ''}`}
                                        >
                                            {st.label}
                                        </button>
                                    ))}
                                </div>
                            </div>
                        </div>

                        {filteredReports.length === 0 ? (
                            <div className="p-5 text-center">
                                <CheckCircle2 size={32} style={{ color: 'var(--admin-emerald)' }} className="mb-2" />
                                <div className="text-white fw-semibold">Sin reportes para este filtro</div>
                                <p className="admin-subtitle m-0 mt-1">
                                    No hay denuncias que coincidan con la vista seleccionada.
                                </p>
                            </div>
                        ) : (
                            <div className="d-flex flex-column gap-3">
                                {filteredReports.map((rep) => {
                                    const isUserSuspended = rep.reportedUserStatus === 'suspended'
                                    const userWarns = rep.reportedUserWarnings || 0
                                    return (
                                        <div
                                            key={rep.id}
                                            className="p-3.5 rounded-2"
                                            style={{
                                                backgroundColor: 'var(--admin-surface-2)',
                                                border:
                                                    rep.severity === 'high'
                                                        ? '1px solid var(--admin-rose-border)'
                                                        : '1px solid var(--admin-border-subtle)',
                                            }}
                                        >
                                            <div className="d-flex flex-wrap justify-content-between align-items-start gap-2 mb-2">
                                                <div className="d-flex align-items-center gap-2.5">
                                                    <img
                                                        src={
                                                            rep.reportedUserAvatar ||
                                                            'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=60&auto=format&fit=crop&q=80'
                                                        }
                                                        alt={rep.reportedUserName}
                                                        style={{ width: 36, height: 36, borderRadius: '50%', objectFit: 'cover' }}
                                                    />
                                                    <div>
                                                        <div className="d-flex flex-wrap align-items-center gap-2">
                                                            <strong className="text-white" style={{ fontSize: '0.92rem' }}>
                                                                {rep.reportedUserName}
                                                            </strong>
                                                            {rep.reportedUserUsername && (
                                                                <span className="font-mono" style={{ color: 'var(--admin-text-muted)', fontSize: '0.75rem' }}>
                                                                    @{rep.reportedUserUsername.replace(/^@+/, '')}
                                                                </span>
                                                            )}
                                                            <span
                                                                className={`admin-badge font-mono ${
                                                                    rep.severity === 'high' ? 'admin-badge-danger' : 'admin-badge-warning'
                                                                }`}
                                                            >
                                                                #{rep.id} • {rep.severity.toUpperCase()}
                                                            </span>
                                                            {isUserSuspended ? (
                                                                <span className="admin-badge admin-badge-danger">Cuenta Suspendida</span>
                                                            ) : userWarns > 0 ? (
                                                                <span className="admin-badge admin-badge-warning">{userWarns} adv.</span>
                                                            ) : (
                                                                <span className="admin-badge admin-badge-neutral">Sin adv. previas</span>
                                                            )}
                                                        </div>
                                                        <span style={{ color: 'var(--admin-text-secondary)', fontSize: '0.78rem' }}>
                                                            Reportado por <strong className="text-white">{rep.reporterName}</strong> en{' '}
                                                            <strong className="text-white">{rep.context}</strong>
                                                        </span>
                                                    </div>
                                                </div>
                                                <span className="font-mono" style={{ color: 'var(--admin-text-muted)', fontSize: '0.75rem' }}>
                                                    {rep.timestamp}
                                                </span>
                                            </div>

                                            <div
                                                className="p-2.5 rounded-2 my-2"
                                                style={{ backgroundColor: 'var(--admin-surface-1)', border: '1px solid var(--admin-border-subtle)' }}
                                            >
                                                <div style={{ color: 'var(--admin-amber)', fontSize: '0.8rem', fontWeight: 600 }}>
                                                    Motivo: {rep.reason}
                                                </div>
                                                {rep.targetComment && (
                                                    <div className="text-white fst-italic mt-1" style={{ fontSize: '0.83rem' }}>
                                                        "{rep.targetComment}"
                                                    </div>
                                                )}
                                            </div>

                                            <div className="d-flex flex-wrap justify-content-between align-items-center pt-2 gap-2">
                                                <div className="d-flex flex-wrap gap-2">
                                                    <button
                                                        type="button"
                                                        onClick={() => openWarningFromReport(rep)}
                                                        className="admin-btn d-inline-flex align-items-center gap-1.5"
                                                        style={{ backgroundColor: 'var(--admin-amber)', color: '#090B10', fontWeight: 700 }}
                                                    >
                                                        <Send size={13} />
                                                        <span>Advertencia Personalizada</span>
                                                    </button>

                                                    <button
                                                        type="button"
                                                        onClick={() => openSuspendFromReport(rep)}
                                                        className="admin-btn d-inline-flex align-items-center gap-1.5"
                                                        style={{
                                                            backgroundColor: isUserSuspended ? 'rgba(16, 185, 129, 0.16)' : 'rgba(225, 29, 72, 0.18)',
                                                            border: isUserSuspended ? '1px solid rgba(16, 185, 129, 0.45)' : '1px solid rgba(244, 63, 94, 0.45)',
                                                            color: isUserSuspended ? '#34d399' : '#fda4af',
                                                            fontWeight: 600,
                                                        }}
                                                    >
                                                        {isUserSuspended ? <RotateCcw size={13} /> : <Ban size={13} />}
                                                        <span>{isUserSuspended ? 'Reactivar Cuenta' : 'Suspender Cuenta'}</span>
                                                    </button>

                                                    {rep.targetComment && rep.status === 'open' && (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleResolveOrPurgeReport(rep, 'resolved', true)}
                                                            className="admin-btn admin-btn-secondary text-danger d-inline-flex align-items-center gap-1.5"
                                                        >
                                                            <Trash2 size={13} />
                                                            <span>Purgar Contenido</span>
                                                        </button>
                                                    )}

                                                    {onOpenUserHistory && (
                                                        <button
                                                            type="button"
                                                            onClick={() =>
                                                                onOpenUserHistory(
                                                                    rep.reportedUserId,
                                                                    rep.reportedUserUsername || rep.reportedUserName
                                                                )
                                                            }
                                                            className="admin-btn admin-btn-secondary d-inline-flex align-items-center gap-1.5"
                                                        >
                                                            <History size={13} style={{ color: 'var(--admin-focus)' }} />
                                                            <span>Historial & Editar Usuario</span>
                                                        </button>
                                                    )}
                                                </div>

                                                {rep.status === 'open' ? (
                                                    <button
                                                        type="button"
                                                        onClick={() => handleResolveOrPurgeReport(rep, 'dismissed', false)}
                                                        className="admin-btn admin-btn-secondary"
                                                    >
                                                        Desestimar Reporte
                                                    </button>
                                                ) : (
                                                    <button
                                                        type="button"
                                                        onClick={() => handleResolveOrPurgeReport(rep, 'reopen', false)}
                                                        className="admin-btn admin-btn-secondary"
                                                    >
                                                        Reabrir Caso
                                                    </button>
                                                )}
                                            </div>
                                        </div>
                                    )
                                })}
                            </div>
                        )}
                    </div>
                )}

                {/* SUB-VISTA 2: AUDITORÍA DISCIPLINARIA DE USUARIOS */}
                {activeSubView === 'user-discipline' && (
                    <div className="admin-card">
                        <div className="d-flex flex-wrap justify-content-between align-items-center gap-3 mb-3">
                            <div>
                                <h2 className="admin-title m-0" style={{ fontSize: '1.05rem' }}>
                                    Auditoría Disciplinaria de Usuarios ({filteredUsers.length})
                                </h2>
                                <span className="admin-subtitle">
                                    Envía advertencias personalizadas, suspende cuentas o limpia advertencias previas
                                </span>
                            </div>

                            <div className="d-flex flex-wrap align-items-center gap-2">
                                <div className="admin-input-wrapper d-flex align-items-center gap-2">
                                    <Search size={14} style={{ color: 'var(--admin-text-muted)' }} />
                                    <input
                                        type="text"
                                        placeholder="Buscar usuario, @handle o correo..."
                                        value={searchQuery}
                                        onChange={(e) => setSearchQuery(e.target.value)}
                                        className="bg-transparent border-0 text-white"
                                        style={{ fontSize: '0.8rem', outline: 'none', width: 220 }}
                                    />
                                </div>

                                <div className="admin-subview-switcher">
                                    {[
                                        { id: 'all', label: 'Todos' },
                                        { id: 'warned', label: 'Advertidos' },
                                        { id: 'suspended', label: 'Suspendidos' },
                                        { id: 'active', label: 'En Regla' },
                                    ].map((st) => (
                                        <button
                                            key={st.id}
                                            type="button"
                                            onClick={() => setStatusFilter(st.id as any)}
                                            className={`admin-subview-pill ${statusFilter === st.id ? 'active' : ''}`}
                                        >
                                            {st.label}
                                        </button>
                                    ))}
                                </div>
                            </div>
                        </div>

                        <div className="table-responsive" style={{ maxHeight: 'calc(100vh - 300px)', overflowY: 'auto' }}>
                            <table className="table table-dark table-hover m-0 align-middle" style={{ fontSize: '0.8125rem' }}>
                                <thead>
                                    <tr className="border-bottom" style={{ borderColor: 'var(--admin-border-subtle)', color: 'var(--admin-text-secondary)' }}>
                                        <th>USUARIO</th>
                                        <th>ESTADO</th>
                                        <th className="text-center">ADVERTENCIAS</th>
                                        <th>ÚLTIMO MOTIVO</th>
                                        <th className="text-end">ACCIONES</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {filteredUsers.slice(0, 50).map((u) => {
                                        const isSusp = u.status === 'suspended'
                                        return (
                                            <tr key={u.id} className="border-bottom" style={{ borderColor: 'var(--admin-border-subtle)' }}>
                                                <td>
                                                    <div className="text-white fw-semibold">{u.name}</div>
                                                    <span className="font-mono" style={{ color: 'var(--admin-text-muted)', fontSize: '0.74rem' }}>
                                                        {u.username} {u.email ? `• ${u.email}` : ''}
                                                    </span>
                                                </td>
                                                <td>
                                                    {isSusp ? (
                                                        <span className="admin-badge admin-badge-danger">Suspendido</span>
                                                    ) : u.warnings > 0 || u.status === 'warned' ? (
                                                        <span className="admin-badge admin-badge-warning">Con Advertencia</span>
                                                    ) : (
                                                        <span className="admin-badge admin-badge-success">En Regla</span>
                                                    )}
                                                </td>
                                                <td className="text-center font-mono">
                                                    <strong style={{ color: u.warnings > 0 ? 'var(--admin-amber)' : 'var(--admin-text-muted)' }}>
                                                        {u.warnings}
                                                    </strong>
                                                </td>
                                                <td style={{ color: 'var(--admin-text-secondary)', maxWidth: 260 }} className="text-truncate">
                                                    {u.reason || '—'}
                                                </td>
                                                <td className="text-end">
                                                    <div className="d-inline-flex flex-wrap justify-content-end gap-1.5">
                                                        <button
                                                            type="button"
                                                            onClick={() => openWarningForUser(u)}
                                                            className="admin-btn admin-btn-secondary d-inline-flex align-items-center gap-1"
                                                        >
                                                            <Send size={12} style={{ color: 'var(--admin-amber)' }} />
                                                            <span>Advertir</span>
                                                        </button>

                                                        {u.user_type === 'registered' && (
                                                            <button
                                                                type="button"
                                                                onClick={() => openSuspendForUser(u)}
                                                                className="admin-btn admin-btn-secondary d-inline-flex align-items-center gap-1"
                                                                style={{ color: isSusp ? '#34d399' : '#fb7185' }}
                                                            >
                                                                {isSusp ? <RotateCcw size={12} /> : <Ban size={12} />}
                                                                <span>{isSusp ? 'Reactivar' : 'Suspender'}</span>
                                                            </button>
                                                        )}

                                                        {u.warnings > 0 && (
                                                            <button
                                                                type="button"
                                                                onClick={() => handleClearWarnings(u)}
                                                                className="admin-btn admin-btn-secondary"
                                                                title="Restablecer contador de advertencias a 0"
                                                            >
                                                                Limpiar adv.
                                                            </button>
                                                        )}

                                                        {onOpenUserHistory && (
                                                            <button
                                                                type="button"
                                                                onClick={() => onOpenUserHistory(u.id, u.username)}
                                                                className="admin-btn admin-btn-secondary d-inline-flex align-items-center gap-1"
                                                            >
                                                                <History size={12} style={{ color: 'var(--admin-focus)' }} />
                                                                <span>Historial</span>
                                                            </button>
                                                        )}
                                                    </div>
                                                </td>
                                            </tr>
                                        )
                                    })}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )}

                {/* SUB-VISTA 3: MODERACIÓN DE COMENTARIOS REALES */}
                {activeSubView === 'comments-audit' && (
                    <div className="admin-card">
                        <div className="d-flex flex-wrap justify-content-between align-items-center gap-3 mb-3">
                            <div>
                                <h2 className="admin-title mb-1" style={{ fontSize: '1.05rem' }}>
                                    Moderación de Comentarios, Muros y Publicaciones ({filteredComments.length})
                                </h2>
                                <p className="admin-subtitle m-0">
                                    Busca palabras específicas en comentarios reales y purga o advierte al autor
                                </p>
                            </div>
                            <div className="admin-input-wrapper d-flex align-items-center gap-2">
                                <Search size={14} style={{ color: 'var(--admin-text-muted)' }} />
                                <input
                                    type="text"
                                    placeholder="Buscar palabra o @usuario..."
                                    value={commentsSearch}
                                    onChange={(e) => setCommentsSearch(e.target.value)}
                                    className="bg-transparent border-0 text-white"
                                    style={{ fontSize: '0.8rem', outline: 'none', width: 240 }}
                                />
                            </div>
                        </div>

                        {filteredComments.length === 0 ? (
                            <div className="p-4 text-center text-secondary small">
                                No se encontraron comentarios o reseñas que coincidan con la búsqueda.
                            </div>
                        ) : (
                            <div className="d-flex flex-column gap-2.5" style={{ maxHeight: 'calc(100vh - 280px)', overflowY: 'auto' }}>
                                {filteredComments.map((c) => (
                                    <div
                                        key={c.id}
                                        className="p-3 rounded-2 d-flex flex-wrap justify-content-between align-items-center gap-2"
                                        style={{
                                            backgroundColor: 'var(--admin-surface-2)',
                                            border: c.has_spoiler
                                                ? '1px solid var(--admin-amber-border)'
                                                : '1px solid var(--admin-border-subtle)',
                                        }}
                                    >
                                        <div style={{ minWidth: 0, flex: '1 1 320px' }}>
                                            <div className="d-flex flex-wrap align-items-center gap-2 mb-1">
                                                <strong className="text-white">{c.user.name}</strong>
                                                <span className="font-mono" style={{ color: 'var(--admin-text-muted)', fontSize: '0.75rem' }}>
                                                    {c.user.username}
                                                </span>
                                                <span className="admin-badge admin-badge-neutral">{c.action_badge}</span>
                                                <span style={{ color: 'var(--admin-text-muted)', fontSize: '0.75rem' }}>
                                                    {c.target_label} • {c.time_display}
                                                </span>
                                            </div>
                                            <div className="text-white" style={{ fontSize: '0.84rem' }}>
                                                "{c.content_text}"
                                            </div>
                                        </div>
                                        <div className="d-flex gap-1.5">
                                            <button
                                                type="button"
                                                onClick={() => openWarningForUser(c.user)}
                                                className="admin-btn admin-btn-secondary d-inline-flex align-items-center gap-1"
                                            >
                                                <Send size={12} style={{ color: 'var(--admin-amber)' }} />
                                                <span>Advertir</span>
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => handleRevertCommentAction(c)}
                                                className="admin-btn admin-btn-secondary text-danger d-inline-flex align-items-center gap-1"
                                            >
                                                <Trash2 size={13} />
                                                <span>{c.revert_label}</span>
                                            </button>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                )}

                {renderModals()}
            </div>
        )
    }

    // ============================================================
    // NIVEL 1: VISTA PRINCIPAL CERO-SCROLL (PANORAMA VITAL)
    // ============================================================
    const activeCatObj = categoryBreakdown.find((c) => c.id === focusedCategory) || categoryBreakdown[0]
    const highSeverityCount = reports.filter((r) => r.severity === 'high' && r.status === 'open').length
    const warnedOrSuspendedCount = users.filter((u) => u.warnings > 0 || u.status === 'warned' || u.status === 'suspended').length

    return (
        <div className="admin-viewport-shell">
            {/* Header Ejecutivo */}
            <div className="admin-section-header">
                <div>
                    <div className="d-flex align-items-center gap-2.5">
                        <h1 className="admin-title m-0" style={{ fontSize: '1.3rem' }}>
                            Centro de Moderación, Reportes & Sanciones
                        </h1>
                        <span className={`admin-badge font-mono ${openReportsTotal > 0 ? 'admin-badge-warning' : 'admin-badge-success'}`}>
                            {openReportsTotal} CASOS PENDIENTES
                        </span>
                    </div>
                    <p className="admin-subtitle m-0 mt-1">
                        Advertencias personalizadas por usuario, suspensión directa desde reportes y purga de contenido
                    </p>
                </div>

                <div className="d-flex align-items-center gap-2">
                    <button
                        type="button"
                        onClick={() => setActiveSubView('reports-queue')}
                        className="admin-btn d-flex align-items-center gap-1.5"
                        style={{ backgroundColor: 'var(--admin-focus)', color: '#090B10', fontWeight: 600 }}
                    >
                        <ShieldAlert size={14} />
                        <span>Abrir Panel de Reportes ({openReportsTotal})</span>
                    </button>
                    <button
                        type="button"
                        onClick={() => loadAllModerationData(reportStatusFilter)}
                        disabled={isLoadingUsers}
                        className="admin-btn admin-btn-secondary d-flex align-items-center gap-1.5"
                    >
                        <RefreshCw size={13} className={isLoadingUsers ? 'spin' : ''} />
                        <span>Actualizar</span>
                    </button>
                </div>
            </div>

            {/* 4 KPIs Vitales */}
            <div className="admin-kpis-inline-grid cols-4">
                <div
                    className="admin-card admin-kpi-clickable"
                    onClick={() => setActiveSubView('reports-queue')}
                    role="button"
                    tabIndex={0}
                >
                    <div className="d-flex justify-content-between align-items-start">
                        <span className="admin-kpi-kicker">Cola de Denuncias</span>
                        <span className="admin-badge admin-badge-warning font-mono">Triaje Activo</span>
                    </div>
                    <div className="admin-kpi-value my-1">{openReportsTotal}</div>
                    <div className="d-flex justify-content-between align-items-center pt-2 border-top" style={{ borderColor: 'var(--admin-border-subtle)' }}>
                        <span className="admin-kpi-drill-pill">
                            <span>Advertir o suspender</span>
                            <ChevronRight size={13} />
                        </span>
                        <AlertTriangle size={15} style={{ color: 'var(--admin-amber)' }} />
                    </div>
                </div>

                <div
                    className="admin-card admin-kpi-clickable"
                    onClick={() => setActiveSubView('reports-queue')}
                    role="button"
                    tabIndex={0}
                >
                    <div className="d-flex justify-content-between align-items-start">
                        <span className="admin-kpi-kicker">Severidad Alta</span>
                        <span className="admin-badge admin-badge-danger font-mono">Prioridad 1</span>
                    </div>
                    <div className="admin-kpi-value my-1" style={{ color: highSeverityCount > 0 ? 'var(--admin-rose)' : 'var(--admin-emerald)' }}>
                        {highSeverityCount}
                    </div>
                    <div className="d-flex justify-content-between align-items-center pt-2 border-top" style={{ borderColor: 'var(--admin-border-subtle)' }}>
                        <span className="admin-kpi-drill-pill">
                            <span>Intervenir casos críticos</span>
                            <ChevronRight size={13} />
                        </span>
                        <ShieldAlert size={15} style={{ color: 'var(--admin-rose)' }} />
                    </div>
                </div>

                <div
                    className="admin-card admin-kpi-clickable"
                    onClick={() => {
                        setStatusFilter('all')
                        setActiveSubView('user-discipline')
                    }}
                    role="button"
                    tabIndex={0}
                >
                    <div className="d-flex justify-content-between align-items-start">
                        <span className="admin-kpi-kicker">Advertidos / Suspendidos</span>
                        <span className="admin-badge admin-badge-neutral font-mono">Seguimiento</span>
                    </div>
                    <div className="admin-kpi-value my-1">{warnedOrSuspendedCount}</div>
                    <div className="d-flex justify-content-between align-items-center pt-2 border-top" style={{ borderColor: 'var(--admin-border-subtle)' }}>
                        <span className="admin-kpi-drill-pill">
                            <span>Gestionar sanciones</span>
                            <ChevronRight size={13} />
                        </span>
                        <UserX size={15} style={{ color: 'var(--admin-focus)' }} />
                    </div>
                </div>

                <div
                    className="admin-card admin-kpi-clickable"
                    onClick={() => setActiveSubView('comments-audit')}
                    role="button"
                    tabIndex={0}
                >
                    <div className="d-flex justify-content-between align-items-start">
                        <span className="admin-kpi-kicker">Comentarios Auditables</span>
                        <span className="admin-badge admin-badge-info font-mono">Muros & Tablón</span>
                    </div>
                    <div className="admin-kpi-value my-1">{realComments.length}</div>
                    <div className="d-flex justify-content-between align-items-center pt-2 border-top" style={{ borderColor: 'var(--admin-border-subtle)' }}>
                        <span className="admin-kpi-drill-pill">
                            <span>Buscar y purgar textos</span>
                            <ChevronRight size={13} />
                        </span>
                        <MessageSquare size={15} style={{ color: 'var(--admin-focus)' }} />
                    </div>
                </div>
            </div>

            {/* ESCENARIO PROTAGONISTA */}
            <div className="admin-protagonist-stage">
                <div className="admin-chart-stage">
                    <div>
                        <div className="d-flex justify-content-between align-items-center mb-4">
                            <h2 className="admin-title m-0" style={{ fontSize: '1.05rem' }}>
                                Distribución de Incidencias por Tipología y Nivel de Riesgo
                            </h2>
                            <span className="admin-badge admin-badge-info">Click para Triaje</span>
                        </div>

                        <div className="d-flex flex-column my-2" style={{ gap: '1.3rem' }}>
                            {categoryBreakdown.map((cat) => {
                                const isFocused = focusedCategory === cat.id
                                return (
                                    <div
                                        key={cat.id}
                                        onMouseEnter={() => setFocusedCategory(cat.id)}
                                        onClick={() => setActiveSubView('reports-queue')}
                                        className="admin-chart-interactive-node"
                                        style={{
                                            padding: '1.15rem 1.35rem',
                                            borderRadius: 14,
                                            backgroundColor: isFocused ? 'var(--admin-surface-3)' : 'var(--admin-surface-2)',
                                            border: isFocused ? `1px solid ${cat.color}` : '1px solid var(--admin-border-subtle)',
                                        }}
                                    >
                                        <div className="d-flex justify-content-between align-items-center" style={{ marginBottom: '0.75rem' }}>
                                            <span className="text-white fw-semibold" style={{ fontSize: '0.9rem' }}>
                                                {cat.label}
                                            </span>
                                            <div className="d-flex align-items-center gap-3 font-mono">
                                                <span className="admin-badge admin-badge-neutral">{cat.sla}</span>
                                                <strong className="text-white" style={{ fontSize: '0.95rem' }}>
                                                    {cat.pct}%
                                                </strong>
                                                <ChevronRight size={15} style={{ color: isFocused ? 'var(--admin-focus)' : 'var(--admin-text-muted)' }} />
                                            </div>
                                        </div>

                                        <div className="w-100 rounded overflow-hidden" style={{ height: 9, backgroundColor: 'var(--admin-surface-1)' }}>
                                            <div style={{ width: `${cat.pct}%`, height: '100%', backgroundColor: cat.color, borderRadius: 4 }} />
                                        </div>
                                    </div>
                                )
                            })}
                        </div>
                    </div>

                    <div
                        className="pt-3 border-top d-flex justify-content-between align-items-center"
                        style={{ borderColor: 'var(--admin-border-subtle)', fontSize: '0.78rem', color: 'var(--admin-text-secondary)' }}
                    >
                        <span>Advertencias personalizadas y suspensiones sincronizadas en tiempo real con PostgreSQL</span>
                        <span className="font-mono" style={{ color: 'var(--admin-emerald)' }}>
                            Zero-Trust Activo
                        </span>
                    </div>
                </div>

                {/* Panel Derecho */}
                <div className="admin-decision-panel">
                    <div>
                        <div className="d-flex justify-content-between align-items-center mb-2">
                            <span className="admin-kpi-kicker" style={{ color: 'var(--admin-focus)' }}>
                                PROTOCOLO DISCIPLINARIO
                            </span>
                            <span className="admin-badge admin-badge-neutral font-mono">{activeCatObj.sla}</span>
                        </div>
                        <h3 className="admin-title mb-2" style={{ fontSize: '1rem' }}>
                            {activeCatObj.label}
                        </h3>
                        <p className="admin-subtitle mb-3">{activeCatObj.policy}</p>

                        <div className="d-flex flex-column gap-2.5">
                            <div
                                onClick={() => setActiveSubView('reports-queue')}
                                className="admin-decision-item clickable d-flex justify-content-between align-items-center"
                            >
                                <div>
                                    <div className="text-white fw-semibold" style={{ fontSize: '0.84rem' }}>
                                        Panel de Reportes ({openReportsTotal} abiertos)
                                    </div>
                                    <span style={{ color: 'var(--admin-text-secondary)', fontSize: '0.75rem' }}>
                                        Advertir con mensaje propio o suspender cuentas
                                    </span>
                                </div>
                                <ChevronRight size={15} style={{ color: 'var(--admin-focus)' }} />
                            </div>

                            <div
                                onClick={() => setActiveSubView('user-discipline')}
                                className="admin-decision-item clickable d-flex justify-content-between align-items-center"
                            >
                                <div>
                                    <div className="text-white fw-semibold" style={{ fontSize: '0.84rem' }}>
                                        Buscador Disciplinario de Usuarios
                                    </div>
                                    <span style={{ color: 'var(--admin-text-secondary)', fontSize: '0.75rem' }}>
                                        Enviar avisos individuales o reactivar cuentas
                                    </span>
                                </div>
                                <ChevronRight size={15} style={{ color: 'var(--admin-focus)' }} />
                            </div>

                            <div
                                onClick={() => setActiveSubView('comments-audit')}
                                className="admin-decision-item clickable d-flex justify-content-between align-items-center"
                            >
                                <div>
                                    <div className="text-white fw-semibold" style={{ fontSize: '0.84rem' }}>
                                        Moderación de Comentarios ({realComments.length})
                                    </div>
                                    <span style={{ color: 'var(--admin-text-secondary)', fontSize: '0.75rem' }}>
                                        Auditar textos en muros, tablón y reseñas
                                    </span>
                                </div>
                                <ChevronRight size={15} style={{ color: 'var(--admin-focus)' }} />
                            </div>
                        </div>
                    </div>

                    <button
                        type="button"
                        onClick={() => setActiveSubView('reports-queue')}
                        className="admin-btn w-100 d-flex align-items-center justify-content-between py-2"
                        style={{ backgroundColor: 'var(--admin-focus)', color: '#090B10', fontWeight: 600 }}
                    >
                        <span>Atender Cola de Denuncias</span>
                        <ChevronRight size={15} />
                    </button>
                </div>
            </div>

            {renderModals()}
        </div>
    )
}
