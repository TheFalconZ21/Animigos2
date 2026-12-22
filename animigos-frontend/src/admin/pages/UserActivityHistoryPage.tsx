import React, { useState, useEffect, useCallback } from 'react'
import {
    History,
    Search,
    RotateCcw,
    UserCog,
    Send,
    CheckCircle2,
    MessageSquare,
    Edit3,
    Filter,
    X,
    RefreshCw,
} from 'lucide-react'
import {
    getAdminUserActions,
    revertAdminUserAction,
    editAdminActionContent,
    type AdminUserActionItem,
    type AdminUserItem,
    type AdminReversionLogItem,
    type UserActionCategory,
} from '../services/adminApi'
import {
    AdminCustomWarningModal,
    type WarningModalTarget,
} from '../components/AdminCustomWarningModal'
import { AdminEditUserModal } from '../components/AdminEditUserModal'

interface UserActivityHistoryPageProps {
    initialUserId?: string | null
    onClearInitialUser?: () => void
}

const CATEGORY_TABS: Array<{ id: UserActionCategory; label: string }> = [
    { id: 'all', label: 'Todas las Acciones' },
    { id: 'comments', label: 'Comentarios & Muros' },
    { id: 'social_feed', label: 'Tablón Social' },
    { id: 'anime_list', label: 'Reseñas & Listas' },
    { id: 'rooms_votes', label: 'Salas & Votos' },
    { id: 'social_graph', label: 'Amistades' },
    { id: 'moderation', label: 'Moderación & Reportes' },
]

function highlightMatches(text: string, rawQuery: string): React.ReactNode {
    if (!text) return null
    const tokens = rawQuery
        .trim()
        .split(/\s+/)
        .map((t) => t.trim())
        .filter((t) => t.length >= 2)
    if (tokens.length === 0) return text

    const escaped = tokens.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    const regex = new RegExp(`(${escaped.join('|')})`, 'gi')
    const parts = text.split(regex)

    return parts.map((part, idx) => {
        const isMatch = tokens.some((tok) => tok.toLowerCase() === part.toLowerCase())
        return isMatch ? (
            <mark
                key={idx}
                style={{
                    backgroundColor: 'rgba(250, 204, 21, 0.28)',
                    color: '#fef08a',
                    padding: '0 3px',
                    borderRadius: 3,
                }}
            >
                {part}
            </mark>
        ) : (
            <React.Fragment key={idx}>{part}</React.Fragment>
        )
    })
}

export function UserActivityHistoryPage({
    initialUserId,
    onClearInitialUser,
}: UserActivityHistoryPageProps) {
    const [searchInput, setSearchInput] = useState('')
    const [debouncedQuery, setDebouncedQuery] = useState('')
    const [category, setCategory] = useState<UserActionCategory>('all')
    const [onlyWithText, setOnlyWithText] = useState(false)
    const [selectedUserId, setSelectedUserId] = useState<string>(initialUserId || 'all')

    const [actions, setActions] = useState<AdminUserActionItem[]>([])
    const [matchingUsers, setMatchingUsers] = useState<AdminUserItem[]>([])
    const [recentReversions, setRecentReversions] = useState<AdminReversionLogItem[]>([])
    const [kpis, setKpis] = useState({
        total_matching_actions: 0,
        comments_with_text_count: 0,
        unique_actors_count: 0,
        warned_or_suspended_users: 0,
        reverted_count: 0,
    })
    const [isLoading, setIsLoading] = useState(true)
    const [showReversionsLog, setShowReversionsLog] = useState(false)

    // Toast feedback
    const [toast, setToast] = useState<string | null>(null)
    const triggerToast = (msg: string) => {
        setToast(msg)
        setTimeout(() => setToast(null), 3800)
    }

    // Modal de Advertencia Personalizada
    const [warningTarget, setWarningTarget] = useState<WarningModalTarget | null>(null)

    // Modal de Confirmación de Reversión de Acción
    const [revertTarget, setRevertTarget] = useState<AdminUserActionItem | null>(null)
    const [deleteWholeAnimeEntry, setDeleteWholeAnimeEntry] = useState(false)
    const [isReverting, setIsReverting] = useState(false)

    // Modal de Edición en Sitio de Texto de Acción (comentario / post / reseña)
    const [editActionTarget, setEditActionTarget] = useState<AdminUserActionItem | null>(null)
    const [editActionText, setEditActionText] = useState('')
    const [editActionSpoiler, setEditActionSpoiler] = useState(false)
    const [isSavingActionText, setIsSavingActionText] = useState(false)

    // Modal de Edición Integral de Usuario (unificado sin contraseña)
    const [editingUser, setEditingUser] = useState<AdminUserItem | null>(null)

    useEffect(() => {
        if (initialUserId) {
            setSelectedUserId(initialUserId)
        }
    }, [initialUserId])

    // Debounce para búsqueda fluida mientras el admin escribe palabras
    useEffect(() => {
        const timer = setTimeout(() => {
            setDebouncedQuery(searchInput)
        }, 240)
        return () => clearTimeout(timer)
    }, [searchInput])

    const loadActions = useCallback(async () => {
        setIsLoading(true)
        try {
            const res = await getAdminUserActions({
                q: debouncedQuery,
                user_id: selectedUserId,
                category,
                only_text: onlyWithText,
                limit: 220,
            })
            setActions(res.actions)
            setMatchingUsers(res.matching_users)
            setRecentReversions(res.recent_reversions)
            setKpis(res.kpis)
        } catch (err) {
            console.error('Error loading user actions history:', err)
        } finally {
            setIsLoading(false)
        }
    }, [debouncedQuery, selectedUserId, category, onlyWithText])

    useEffect(() => {
        loadActions()
    }, [loadActions])

    const openUserEditor = (u: AdminUserItem) => {
        setEditingUser(u)
    }

    const handleConfirmRevert = async () => {
        if (!revertTarget) return
        setIsReverting(true)
        try {
            const payload = {
                ...revertTarget.revert_payload,
                ...(revertTarget.action_type === 'anime_review' && deleteWholeAnimeEntry
                    ? { delete_entry: true }
                    : {}),
            }
            const res = await revertAdminUserAction(payload)
            setActions((prev) => prev.filter((a) => a.id !== revertTarget.id))
            setRevertTarget(null)
            setDeleteWholeAnimeEntry(false)
            triggerToast(res.message || 'Acción revertida exitosamente')
            loadActions()
        } catch (err: any) {
            triggerToast(err?.message || 'No se pudo revertir la acción')
            setRevertTarget(null)
        } finally {
            setIsReverting(false)
        }
    }

    const handleSaveEditedActionText = async (e: React.FormEvent) => {
        e.preventDefault()
        if (!editActionTarget) return
        setIsSavingActionText(true)
        try {
            const res = await editAdminActionContent({
                revert_payload: editActionTarget.revert_payload,
                content_text: editActionText,
                has_spoiler: editActionSpoiler,
            })
            setActions((prev) =>
                prev.map((a) =>
                    a.id === editActionTarget.id
                        ? { ...a, content_text: editActionText, has_spoiler: editActionSpoiler }
                        : a
                )
            )
            setEditActionTarget(null)
            triggerToast(res.message || 'Texto actualizado correctamente')
        } catch (err: any) {
            triggerToast(err?.message || 'No se pudo actualizar el texto')
        } finally {
            setIsSavingActionText(false)
        }
    }

    const activeSelectedUserObj =
        selectedUserId !== 'all'
            ? matchingUsers.find((u) => u.id === selectedUserId) ||
              actions.find((a) => a.user.id === selectedUserId)?.user ||
              null
            : null

    return (
        <div className="admin-viewport-shell">
            {/* Header Ejecutivo */}
            <div className="admin-section-header">
                <div>
                    <div className="d-flex align-items-center gap-2.5">
                        <h1 className="admin-title m-0" style={{ fontSize: '1.3rem' }}>
                            Historial de Acciones, Buscador de Comentarios & Reversión
                        </h1>
                        <span className="admin-badge admin-badge-info font-mono">
                            {kpis.total_matching_actions} EVENTOS
                        </span>
                    </div>
                    <p className="admin-subtitle m-0 mt-1">
                        Busca palabras en comentarios o nombres de usuarios, modifica perfiles desde aquí y revierte acciones en PostgreSQL
                    </p>
                </div>

                <div className="d-flex align-items-center gap-2">
                    <button
                        type="button"
                        onClick={() => setShowReversionsLog((v) => !v)}
                        className="admin-btn admin-btn-secondary d-flex align-items-center gap-1.5"
                    >
                        <RotateCcw size={13} style={{ color: 'var(--admin-amber)' }} />
                        <span>Reversiones ({kpis.reverted_count})</span>
                    </button>
                    <button
                        type="button"
                        onClick={loadActions}
                        disabled={isLoading}
                        className="admin-btn admin-btn-secondary d-flex align-items-center gap-1.5"
                    >
                        <RefreshCw size={13} className={isLoading ? 'spin' : ''} />
                        <span>Actualizar</span>
                    </button>
                </div>
            </div>

            {toast && (
                <div className="admin-correlative-bridge">
                    <span className="text-white d-flex align-items-center gap-2">
                        <CheckCircle2 size={15} style={{ color: 'var(--admin-emerald)' }} />
                        {toast}
                    </span>
                </div>
            )}

            {/* Barra Protagonista de Búsqueda por Palabras + Filtros */}
            <div className="admin-card p-3">
                <div className="row g-2.5 align-items-center">
                    <div className="col-12 col-lg-6">
                        <div
                            className="d-flex align-items-center gap-2 px-3 py-2 rounded-2"
                            style={{
                                backgroundColor: 'var(--admin-surface-2)',
                                border: '1px solid var(--admin-border)',
                            }}
                        >
                            <Search size={16} style={{ color: 'var(--admin-focus)', flexShrink: 0 }} />
                            <input
                                type="text"
                                value={searchInput}
                                onChange={(e) => setSearchInput(e.target.value)}
                                placeholder="Buscar palabras en comentarios, reseñas, muros, salas o nombres de @usuario..."
                                className="bg-transparent border-0 text-white w-100"
                                style={{ fontSize: '0.85rem', outline: 'none' }}
                            />
                            {searchInput && (
                                <button
                                    type="button"
                                    onClick={() => setSearchInput('')}
                                    className="bg-transparent border-0 p-0 text-secondary"
                                    title="Limpiar búsqueda"
                                >
                                    <X size={15} />
                                </button>
                            )}
                        </div>
                    </div>

                    <div className="col-12 col-sm-6 col-lg-3">
                        <select
                            value={selectedUserId}
                            onChange={(e) => {
                                setSelectedUserId(e.target.value)
                                if (e.target.value === 'all' && onClearInitialUser) {
                                    onClearInitialUser()
                                }
                            }}
                            className="w-100 px-2.5 py-2 rounded-2 text-white"
                            style={{
                                backgroundColor: 'var(--admin-surface-2)',
                                border: '1px solid var(--admin-border)',
                                fontSize: '0.82rem',
                            }}
                        >
                            <option value="all">Todos los usuarios ({matchingUsers.length})</option>
                            {matchingUsers.map((u) => (
                                <option key={u.id} value={u.id}>
                                    {u.name} ({u.username})
                                </option>
                            ))}
                        </select>
                    </div>

                    <div className="col-12 col-sm-6 col-lg-3 d-flex align-items-center justify-content-lg-end">
                        <label
                            className="d-inline-flex align-items-center gap-2 px-3 py-2 rounded-2 w-100 justify-content-center"
                            style={{
                                backgroundColor: onlyWithText ? 'rgba(56, 189, 248, 0.14)' : 'var(--admin-surface-2)',
                                border: onlyWithText ? '1px solid var(--admin-focus)' : '1px solid var(--admin-border)',
                                fontSize: '0.8rem',
                                color: '#fff',
                                cursor: 'pointer',
                            }}
                        >
                            <input
                                type="checkbox"
                                checked={onlyWithText}
                                onChange={(e) => setOnlyWithText(e.target.checked)}
                            />
                            <MessageSquare size={13} style={{ color: 'var(--admin-focus)' }} />
                            <span>Solo comentarios / texto ({kpis.comments_with_text_count})</span>
                        </label>
                    </div>
                </div>

                {/* Pestañas por tipo de acción */}
                <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mt-2.5 pt-2.5 border-top" style={{ borderColor: 'var(--admin-border-subtle)' }}>
                    <div className="admin-subview-switcher flex-wrap">
                        {CATEGORY_TABS.map((tab) => (
                            <button
                                key={tab.id}
                                type="button"
                                onClick={() => setCategory(tab.id)}
                                className={`admin-subview-pill ${category === tab.id ? 'active' : ''}`}
                            >
                                {tab.label}
                            </button>
                        ))}
                    </div>

                    {selectedUserId !== 'all' && (
                        <div className="d-flex align-items-center gap-2">
                            {activeSelectedUserObj && (
                                <button
                                    type="button"
                                    onClick={() => openUserEditor(activeSelectedUserObj)}
                                    className="admin-btn d-inline-flex align-items-center gap-1.5"
                                    style={{ backgroundColor: 'var(--admin-focus)', color: '#090B10', fontWeight: 600 }}
                                >
                                    <UserCog size={13} />
                                    <span>Modificar a {activeSelectedUserObj.username}</span>
                                </button>
                            )}
                            <button
                                type="button"
                                onClick={() => {
                                    setSelectedUserId('all')
                                    onClearInitialUser?.()
                                }}
                                className="admin-btn admin-btn-secondary d-inline-flex align-items-center gap-1"
                            >
                                <X size={13} />
                                <span>Ver todos</span>
                            </button>
                        </div>
                    )}
                </div>

                {/* Coincidencias rápidas de usuarios al escribir en el buscador */}
                {debouncedQuery.trim() && matchingUsers.length > 0 && selectedUserId === 'all' && (
                    <div className="mt-2.5 pt-2 border-top d-flex flex-wrap align-items-center gap-2" style={{ borderColor: 'var(--admin-border-subtle)' }}>
                        <span className="admin-kpi-kicker d-inline-flex align-items-center gap-1">
                            <Filter size={11} /> Usuarios que coinciden:
                        </span>
                        {matchingUsers.slice(0, 8).map((u) => (
                            <div
                                key={u.id}
                                className="d-inline-flex align-items-center gap-1.5 px-2.5 py-1 rounded-pill"
                                style={{
                                    backgroundColor: 'var(--admin-surface-2)',
                                    border: '1px solid var(--admin-border)',
                                    fontSize: '0.76rem',
                                }}
                            >
                                <button
                                    type="button"
                                    onClick={() => setSelectedUserId(u.id)}
                                    className="bg-transparent border-0 p-0 text-white fw-semibold"
                                    title="Filtrar solo acciones de este usuario"
                                >
                                    {highlightMatches(u.name, debouncedQuery)}{' '}
                                    <span className="font-mono" style={{ color: 'var(--admin-text-muted)' }}>
                                        {highlightMatches(u.username, debouncedQuery)}
                                    </span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => openUserEditor(u)}
                                    className="bg-transparent border-0 p-0 ms-1 d-inline-flex align-items-center"
                                    style={{ color: 'var(--admin-focus)' }}
                                    title="Modificar datos de este usuario"
                                >
                                    <UserCog size={13} />
                                </button>
                            </div>
                        ))}
                    </div>
                )}
            </div>

            {/* Bitácora opcional de reversiones ejecutadas */}
            {showReversionsLog && (
                <div className="admin-card p-3" style={{ border: '1px solid var(--admin-amber-border)' }}>
                    <div className="d-flex justify-content-between align-items-center mb-2">
                        <strong className="text-white" style={{ fontSize: '0.9rem' }}>
                            Bitácora de Acciones Revertidas por Administradores ({recentReversions.length})
                        </strong>
                        <button type="button" onClick={() => setShowReversionsLog(false)} className="admin-btn admin-btn-secondary py-1 px-2">
                            Cerrar
                        </button>
                    </div>
                    {recentReversions.length === 0 ? (
                        <div className="text-secondary small">Aún no se han registrado reversiones administrativas.</div>
                    ) : (
                        <div className="d-flex flex-column gap-1.5" style={{ maxHeight: 190, overflowY: 'auto' }}>
                            {recentReversions.map((rev) => (
                                <div
                                    key={rev.id}
                                    className="px-2.5 py-1.5 rounded d-flex flex-wrap justify-content-between align-items-center gap-2"
                                    style={{ backgroundColor: 'var(--admin-surface-2)', fontSize: '0.78rem' }}
                                >
                                    <div>
                                        <span className="font-mono" style={{ color: 'var(--admin-amber)' }}>
                                            {rev.target_username}
                                        </span>{' '}
                                        — <span className="text-white">{rev.description}</span>
                                    </div>
                                    <span className="font-mono" style={{ color: 'var(--admin-text-muted)', fontSize: '0.72rem' }}>
                                        Por {rev.admin_username} • {rev.reverted_at}
                                    </span>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            )}

            {/* Flujo Cronológico de Acciones */}
            <div className="admin-card flex-grow-1 d-flex flex-column" style={{ minHeight: 0 }}>
                {isLoading ? (
                    <div className="p-5 text-center text-secondary">
                        Cargando historial de acciones desde PostgreSQL...
                    </div>
                ) : actions.length === 0 ? (
                    <div className="p-5 text-center">
                        <History size={30} style={{ color: 'var(--admin-text-muted)' }} className="mb-2" />
                        <div className="text-white fw-semibold">No se encontraron acciones para estos filtros</div>
                        <p className="admin-subtitle m-0 mt-1">
                            Prueba con otra palabra clave, limpia el filtro de usuario o desactiva el filtro de solo texto.
                        </p>
                    </div>
                ) : (
                    <div className="d-flex flex-column gap-2.5 custom-scrollbar" style={{ maxHeight: 'calc(100vh - 320px)', overflowY: 'auto', paddingRight: 4 }}>
                        {actions.map((act) => {
                            const u = act.user
                            const isSuspended = u.status === 'suspended'
                            return (
                                <div
                                    key={act.id}
                                    className="p-3 rounded-2"
                                    style={{
                                        backgroundColor: 'var(--admin-surface-2)',
                                        border: isSuspended
                                            ? '1px solid var(--admin-rose-border)'
                                            : act.has_spoiler
                                            ? '1px solid var(--admin-amber-border)'
                                            : '1px solid var(--admin-border-subtle)',
                                    }}
                                >
                                    <div className="d-flex flex-wrap justify-content-between align-items-start gap-2">
                                        {/* Info del usuario + Resumen de la acción */}
                                        <div className="d-flex align-items-start gap-2.5" style={{ minWidth: 0, flex: '1 1 360px' }}>
                                            <img
                                                src={
                                                    u.avatar_url ||
                                                    'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=60&auto=format&fit=crop&q=80'
                                                }
                                                alt={u.name}
                                                onClick={() => setSelectedUserId(u.id)}
                                                style={{
                                                    width: 36,
                                                    height: 36,
                                                    borderRadius: '50%',
                                                    objectFit: 'cover',
                                                    cursor: 'pointer',
                                                    flexShrink: 0,
                                                }}
                                                title="Click para filtrar historial de este usuario"
                                            />
                                            <div style={{ minWidth: 0 }}>
                                                <div className="d-flex flex-wrap align-items-center gap-1.5">
                                                    <button
                                                        type="button"
                                                        onClick={() => setSelectedUserId(u.id)}
                                                        className="bg-transparent border-0 p-0 text-white fw-bold"
                                                        style={{ fontSize: '0.88rem', cursor: 'pointer' }}
                                                        title="Ver todo el historial de este usuario"
                                                    >
                                                        {highlightMatches(u.name, debouncedQuery)}
                                                    </button>
                                                    <span className="font-mono" style={{ color: 'var(--admin-text-muted)', fontSize: '0.75rem' }}>
                                                        {highlightMatches(u.username, debouncedQuery)}
                                                    </span>
                                                    <span className="admin-badge admin-badge-info" style={{ fontSize: '0.68rem' }}>
                                                        {act.action_badge}
                                                    </span>
                                                    {isSuspended && (
                                                        <span className="admin-badge admin-badge-danger" style={{ fontSize: '0.68rem' }}>
                                                            Suspendido
                                                        </span>
                                                    )}
                                                    {u.warnings > 0 && !isSuspended && (
                                                        <span className="admin-badge admin-badge-warning" style={{ fontSize: '0.68rem' }}>
                                                            {u.warnings} adv.
                                                        </span>
                                                    )}
                                                    {act.has_spoiler && (
                                                        <span className="admin-badge admin-badge-warning" style={{ fontSize: '0.68rem' }}>
                                                            Spoiler
                                                        </span>
                                                    )}
                                                </div>

                                                <div className="mt-1" style={{ color: 'var(--admin-text-secondary)', fontSize: '0.82rem' }}>
                                                    {highlightMatches(act.summary, debouncedQuery)}
                                                    {act.context_meta && (
                                                        <span className="font-mono ms-2" style={{ color: 'var(--admin-text-muted)', fontSize: '0.73rem' }}>
                                                            ({act.context_meta})
                                                        </span>
                                                    )}
                                                </div>

                                                {act.content_text && (
                                                    <div
                                                        className="mt-2 px-2.5 py-2 rounded text-white"
                                                        style={{
                                                            backgroundColor: 'var(--admin-surface-1)',
                                                            borderLeft: '3px solid var(--admin-focus)',
                                                            fontSize: '0.84rem',
                                                            lineHeight: 1.45,
                                                            wordBreak: 'break-word',
                                                        }}
                                                    >
                                                        "{highlightMatches(act.content_text, debouncedQuery)}"
                                                    </div>
                                                )}
                                            </div>
                                        </div>

                                        {/* Controles de Fecha + Modificar Usuario + Editar Texto + Revertir Acción */}
                                        <div className="d-flex flex-column align-items-end gap-2">
                                            <span className="font-mono" style={{ color: 'var(--admin-text-muted)', fontSize: '0.73rem' }}>
                                                {act.time_display}
                                            </span>

                                            <div className="d-flex flex-wrap justify-content-end gap-1.5">
                                                <button
                                                    type="button"
                                                    onClick={() => openUserEditor(u)}
                                                    className="admin-btn admin-btn-secondary d-inline-flex align-items-center gap-1"
                                                    title="Modificar perfil, nombre, bio, rol o estado del usuario"
                                                >
                                                    <UserCog size={12} style={{ color: 'var(--admin-focus)' }} />
                                                    <span>Modificar Usuario</span>
                                                </button>

                                                {u.user_type === 'registered' && (
                                                    <button
                                                        type="button"
                                                        onClick={() =>
                                                            setWarningTarget({
                                                                id: u.id,
                                                                name: u.name,
                                                                username: u.username,
                                                                email: u.email,
                                                                avatar_url: u.avatar_url,
                                                                warnings: u.warnings,
                                                                status: u.status,
                                                            })
                                                        }
                                                        className="admin-btn admin-btn-secondary d-inline-flex align-items-center gap-1"
                                                        title="Enviar advertencia personalizada"
                                                    >
                                                        <Send size={12} style={{ color: 'var(--admin-amber)' }} />
                                                        <span>Advertir</span>
                                                    </button>
                                                )}

                                                {act.can_edit_text && (
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setEditActionTarget(act)
                                                            setEditActionText(act.content_text || '')
                                                            setEditActionSpoiler(Boolean(act.has_spoiler))
                                                        }}
                                                        className="admin-btn admin-btn-secondary d-inline-flex align-items-center gap-1"
                                                        title="Editar o moderar el texto publicado por el usuario"
                                                    >
                                                        <Edit3 size={12} />
                                                        <span>Editar Texto</span>
                                                    </button>
                                                )}

                                                {act.can_revert && (
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setDeleteWholeAnimeEntry(false)
                                                            setRevertTarget(act)
                                                        }}
                                                        className="admin-btn d-inline-flex align-items-center gap-1"
                                                        style={{
                                                            backgroundColor: 'rgba(244, 63, 94, 0.15)',
                                                            border: '1px solid rgba(244, 63, 94, 0.4)',
                                                            color: '#fda4af',
                                                            fontWeight: 600,
                                                        }}
                                                        title={act.revert_hint}
                                                    >
                                                        <RotateCcw size={12} />
                                                        <span>Revertir: {act.revert_label}</span>
                                                    </button>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            )
                        })}
                    </div>
                )}
            </div>

            {/* MODAL 1: EDITOR INTEGRAL DE USUARIO DESDE EL HISTORIAL */}
            <AdminEditUserModal
                user={editingUser}
                onClose={() => setEditingUser(null)}
                onSaved={(_updated, msg) => {
                    triggerToast(msg)
                    loadActions()
                }}
            />

            {/* MODAL 2: CONFIRMAR REVERSIÓN DE ACCIÓN */}
            {revertTarget && (
                <div
                    className="position-fixed top-0 start-0 w-100 h-100 d-flex align-items-center justify-content-center p-3"
                    style={{ backgroundColor: 'rgba(5, 7, 12, 0.82)', backdropFilter: 'blur(7px)', zIndex: 1080 }}
                >
                    <div
                        className="admin-card w-100"
                        style={{ maxWidth: 480, border: '1px solid var(--admin-rose-border)' }}
                        onClick={(e) => e.stopPropagation()}
                    >
                        <h3 className="admin-title mb-1.5" style={{ fontSize: '1.05rem' }}>
                            ¿Revertir esta acción de {revertTarget.user.username}?
                        </h3>
                        <p className="admin-subtitle mb-3" style={{ fontSize: '0.83rem', lineHeight: 1.45 }}>
                            {revertTarget.revert_hint}
                        </p>

                        {revertTarget.content_text && (
                            <div
                                className="p-2.5 rounded mb-3 text-white fst-italic"
                                style={{ backgroundColor: 'var(--admin-surface-2)', fontSize: '0.81rem' }}
                            >
                                "{revertTarget.content_text}"
                            </div>
                        )}

                        {revertTarget.action_type === 'anime_review' && (
                            <label
                                className="d-flex align-items-center gap-2 mb-3 p-2.5 rounded text-white"
                                style={{ backgroundColor: 'var(--admin-surface-2)', fontSize: '0.8rem', cursor: 'pointer' }}
                            >
                                <input
                                    type="checkbox"
                                    checked={deleteWholeAnimeEntry}
                                    onChange={(e) => setDeleteWholeAnimeEntry(e.target.checked)}
                                />
                                <span>Quitar también el anime completo de su lista (no solo limpiar la reseña)</span>
                            </label>
                        )}

                        <div className="d-flex justify-content-end gap-2">
                            <button
                                type="button"
                                onClick={() => setRevertTarget(null)}
                                disabled={isReverting}
                                className="admin-btn admin-btn-secondary"
                            >
                                Cancelar
                            </button>
                            <button
                                type="button"
                                onClick={handleConfirmRevert}
                                disabled={isReverting}
                                className="admin-btn d-inline-flex align-items-center gap-1.5"
                                style={{ backgroundColor: '#e11d48', color: '#fff', fontWeight: 700 }}
                            >
                                <RotateCcw size={13} />
                                <span>{isReverting ? 'Revirtiendo...' : `Sí, ${revertTarget.revert_label}`}</span>
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* MODAL 3: EDITAR / MODERAR TEXTO EN SITIO */}
            {editActionTarget && (
                <div
                    className="position-fixed top-0 start-0 w-100 h-100 d-flex align-items-center justify-content-center p-3"
                    style={{ backgroundColor: 'rgba(5, 7, 12, 0.82)', backdropFilter: 'blur(7px)', zIndex: 1080 }}
                >
                    <div
                        className="admin-card w-100"
                        style={{ maxWidth: 520, border: '1px solid var(--admin-border)' }}
                        onClick={(e) => e.stopPropagation()}
                    >
                        <h3 className="admin-title mb-1" style={{ fontSize: '1.05rem' }}>
                            Editar contenido de {editActionTarget.user.username}
                        </h3>
                        <p className="admin-subtitle mb-3">
                            {editActionTarget.action_badge} en {editActionTarget.target_label}
                        </p>

                        <form onSubmit={handleSaveEditedActionText}>
                            <textarea
                                rows={4}
                                value={editActionText}
                                onChange={(e) => setEditActionText(e.target.value)}
                                className="w-100 px-3 py-2 rounded text-white mb-2.5"
                                style={{
                                    backgroundColor: 'var(--admin-surface-2)',
                                    border: '1px solid var(--admin-border)',
                                    fontSize: '0.84rem',
                                }}
                            />

                            {editActionTarget.action_type === 'wall_comment' && (
                                <label className="d-flex align-items-center gap-2 text-white mb-3" style={{ fontSize: '0.81rem', cursor: 'pointer' }}>
                                    <input
                                        type="checkbox"
                                        checked={editActionSpoiler}
                                        onChange={(e) => setEditActionSpoiler(e.target.checked)}
                                    />
                                    <span>Marcar este comentario con etiqueta de Spoiler</span>
                                </label>
                            )}

                            <div className="d-flex justify-content-end gap-2">
                                <button
                                    type="button"
                                    onClick={() => setEditActionTarget(null)}
                                    disabled={isSavingActionText}
                                    className="admin-btn admin-btn-secondary"
                                >
                                    Cancelar
                                </button>
                                <button
                                    type="submit"
                                    disabled={isSavingActionText}
                                    className="admin-btn"
                                    style={{ backgroundColor: 'var(--admin-focus)', color: '#090B10', fontWeight: 700 }}
                                >
                                    {isSavingActionText ? 'Guardando...' : 'Guardar Texto Editado'}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* MODAL 4: ADVERTENCIA PERSONALIZADA */}
            <AdminCustomWarningModal
                target={warningTarget}
                onClose={() => setWarningTarget(null)}
                onSuccess={(res) => {
                    triggerToast(res.summaryMessage)
                    loadActions()
                }}
            />
        </div>
    )
}
