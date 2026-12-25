import React, { useEffect, useMemo, useState } from 'react'
import {
    Users,
    Search,
    UserPlus,
    Check,
    Clock,
    ExternalLink,
    Tv,
    List,
    Sparkles,
    Trophy,
    AlertTriangle,
    Scale,
    Crown,
    HeartHandshake,
    BarChart3,
    Loader2,
} from 'lucide-react'
import { Dialogo } from '../mi-lista/piezas'
import { resolveMediaUrl } from '../../utils/mediaUrl'
import { navigate } from '../../utils/navigation'
import {
    fetchFriendsOverview,
    sendFriendRequest,
    type FriendshipStatus,
} from '../../services/friendsApi'
import type { RoomCandidate, RoomMember, WatchingAnimeItem } from '../../services/watchPartyApi'

export type KpiModalType = 'animigos' | 'fase' | 'quorum' | 'favorito' | null

export interface EnrichedRoomMember extends RoomMember {
    cleanName: string
}

interface WatchPartyKpiModalsProps {
    activeModal: KpiModalType
    onClose: () => void
    roomName: string
    roomMembers: EnrichedRoomMember[]
    candidates: RoomCandidate[]
    isDeciding: boolean
    quorumPct: number
    currentUserName: string
    currentUserToken: string
    currentUsername?: string
    isAuthenticated: boolean
    activeWatchingAnimes: WatchingAnimeItem[]
    isParticipatingCurrent: boolean
    myWatchedCurrent: number
    onSelectAnime?: (malId: number) => void
    onGoToTab?: (tab: 'sesion' | 'votacion' | 'analisis' | 'chat') => void
}

function cleanNameHelper(name: string): string {
    if (!name) return 'Invitado'
    try {
        return decodeURIComponent(name.replace(/\+/g, ' ')).trim()
    } catch {
        return name.replace(/\+/g, ' ').trim()
    }
}

export const WatchPartyKpiModals: React.FC<WatchPartyKpiModalsProps> = ({
    activeModal,
    onClose,
    roomName,
    roomMembers,
    candidates,
    isDeciding,
    quorumPct,
    currentUserName,
    currentUserToken,
    currentUsername,
    isAuthenticated,
    activeWatchingAnimes,
    isParticipatingCurrent,
    myWatchedCurrent,
    onSelectAnime,
    onGoToTab,
}) => {
    // Estado del modal de Animigos
    const [memberSearch, setMemberSearch] = useState('')
    const [friendshipMap, setFriendshipMap] = useState<Record<string, FriendshipStatus>>({})
    const [loadingFriends, setLoadingFriends] = useState(false)
    const [sendingReqFor, setSendingReqFor] = useState<string | null>(null)
    const [friendActionMsg, setFriendActionMsg] = useState<{ text: string; isError: boolean } | null>(null)

    // Filtro de categoría en el modal de Quórum
    const [quorumFilter, setQuorumFilter] = useState<'all' | 'full' | 'partial' | 'none'>('all')

    // Cargar estado de amistades al abrir el modal "animigos"
    useEffect(() => {
        if (activeModal !== 'animigos') return
        setMemberSearch('')
        setFriendActionMsg(null)
        if (!isAuthenticated) return

        let cancelled = false
        setLoadingFriends(true)
        fetchFriendsOverview()
            .then((overview) => {
                if (cancelled) return
                const map: Record<string, FriendshipStatus> = {}
                overview.friends.forEach((f) => {
                    if (f.username) map[f.username.toLowerCase()] = 'friends'
                })
                overview.outgoing_requests.forEach((r) => {
                    if (r.username) map[r.username.toLowerCase()] = 'pending_sent'
                })
                overview.incoming_requests.forEach((r) => {
                    if (r.username) map[r.username.toLowerCase()] = 'pending_received'
                })
                setFriendshipMap(map)
            })
            .catch(() => {})
            .finally(() => {
                if (!cancelled) setLoadingFriends(false)
            })

        return () => {
            cancelled = true
        }
    }, [activeModal, isAuthenticated])

    useEffect(() => {
        if (activeModal === 'quorum') {
            setQuorumFilter('all')
        }
    }, [activeModal])

    const filteredMembers = useMemo(() => {
        const q = memberSearch.trim().toLowerCase()
        if (!q) return roomMembers
        return roomMembers.filter(
            (m) =>
                m.cleanName.toLowerCase().includes(q) ||
                (m.username || '').toLowerCase().includes(q)
        )
    }, [roomMembers, memberSearch])

    const handleSendFriendRequest = async (username: string, displayName: string) => {
        if (!username || sendingReqFor) return
        setSendingReqFor(username)
        setFriendActionMsg(null)
        try {
            const res = await sendFriendRequest(username)
            setFriendshipMap((prev) => ({
                ...prev,
                [username.toLowerCase()]: res.friendship_status || 'pending_sent',
            }))
            setFriendActionMsg({
                text:
                    res.friendship_status === 'friends'
                        ? `¡Ahora tú y ${displayName} son animigos!`
                        : `Solicitud de amistad enviada a ${displayName}.`,
                isError: false,
            })
        } catch (err: unknown) {
            setFriendActionMsg({
                text: err instanceof Error ? err.message : 'No se pudo enviar la solicitud.',
                isError: true,
            })
        } finally {
            setSendingReqFor(null)
        }
    }

    const handleOpenProfile = (username?: string | null) => {
        if (!username) return
        onClose()
        navigate(`/perfil/${encodeURIComponent(username)}`)
    }

    // Cálculo detallado de participación por miembro para el gráfico de torta de Quórum
    const quorumBreakdown = useMemo(() => {
        const totalCands = candidates.length
        const rows = roomMembers.map((m) => {
            let votedCount = 0
            candidates.forEach((cand) => {
                const hasVoted = cand.votes?.some(
                    (v) =>
                        (m.guest_token && v.voter_id === m.guest_token) ||
                        cleanNameHelper(v.voter_name || (v as any).guest_name).toLowerCase() === m.cleanName.toLowerCase()
                )
                if (hasVoted) votedCount += 1
            })
            let status: 'full' | 'partial' | 'none' = 'none'
            if (totalCands > 0 && votedCount >= totalCands) {
                status = 'full'
            } else if (votedCount > 0) {
                status = 'partial'
            }
            return { member: m, votedCount, totalCands, status }
        })

        const full = rows.filter((r) => r.status === 'full')
        const partial = rows.filter((r) => r.status === 'partial')
        const none = rows.filter((r) => r.status === 'none')

        return { rows, full, partial, none, totalCands, totalMembers: Math.max(1, rows.length) }
    }, [roomMembers, candidates])

    // Análisis de favorito, empate y varianza
    const favoriteAnalysis = useMemo(() => {
        if (candidates.length === 0) {
            return { state: 'empty' as const, top: null, tied: [] as RoomCandidate[], isHighVariance: false }
        }
        const top = candidates[0]
        const topScore = top.happiness_result?.final_score ?? top.avg_interest ?? 0
        const topVotes = top.votes?.length || 0
        const totalVotesRoom = candidates.reduce((acc, c) => acc + (c.votes?.length || 0), 0)

        if (totalVotesRoom === 0) {
            return { state: 'no_votes' as const, top, tied: [] as RoomCandidate[], isHighVariance: false }
        }

        const tied = candidates.filter((c) => {
            const sc = c.happiness_result?.final_score ?? c.avg_interest ?? 0
            return Math.abs(sc - topScore) < 0.5 && (c.votes?.length || 0) > 0
        })

        const dispersion = top.happiness_result?.interest_dispersion ?? 0
        const isHighVariance = dispersion >= 2.0

        if (tied.length > 1) {
            return { state: 'tie' as const, top, tied, isHighVariance, dispersion, topScore, topVotes }
        }
        return {
            state: isHighVariance ? ('high_variance' as const) : ('clear' as const),
            top,
            tied: [top],
            isHighVariance,
            dispersion,
            topScore,
            topVotes,
        }
    }, [candidates])

    // Mi progreso de votación para mostrar en el modal de Fase
    const myVotedCount = useMemo(() => {
        return quorumBreakdown.rows.find(
            (r) =>
                (r.member.guest_token && r.member.guest_token === currentUserToken) ||
                r.member.cleanName.toLowerCase() === currentUserName.toLowerCase()
        )?.votedCount ?? 0
    }, [quorumBreakdown.rows, currentUserToken, currentUserName])

    // Segmentos SVG del gráfico de torta (donut)
    const pieSegments = useMemo(() => {
        const total = quorumBreakdown.totalMembers
        const radius = 52
        const circumference = 2 * Math.PI * radius
        const items = [
            { key: 'full', count: quorumBreakdown.full.length, color: '#34d399', label: 'Votaron todo' },
            { key: 'partial', count: quorumBreakdown.partial.length, color: '#fbbf24', label: 'Parcialmente' },
            { key: 'none', count: quorumBreakdown.none.length, color: '#475569', label: 'Sin participar' },
        ]
        let offset = 0
        return items.map((item) => {
            const ratio = item.count / total
            const length = ratio * circumference
            const seg = {
                ...item,
                pct: Math.round(ratio * 100),
                dasharray: `${length} ${circumference - length}`,
                dashoffset: -offset,
                radius,
                circumference,
            }
            offset += length
            return seg
        })
    }, [quorumBreakdown])

    const visibleQuorumRows = useMemo(() => {
        if (quorumFilter === 'all') return quorumBreakdown.rows
        return quorumBreakdown.rows.filter((r) => r.status === quorumFilter)
    }, [quorumBreakdown.rows, quorumFilter])

    return (
        <>
            {/* ==============================================================
                MODAL 1: ANIMIGOS EN LA LISTA GRUPAL
               ============================================================== */}
            <Dialogo
                abierto={activeModal === 'animigos'}
                onCerrar={onClose}
                etiqueta={`Animigos en ${roomName}`}
                ancho={520}
            >
                <div className="wp-kpi-modal-body">
                    <div className="wp-kpi-modal-head">
                        <div className="d-flex align-items-center gap-2">
                            <Users size={18} style={{ color: 'var(--wp-acento, #a78bfa)' }} />
                            <div>
                                <h3 className="h6 fw-bold text-white mb-0">
                                    Animigos en la lista ({roomMembers.length})
                                </h3>
                                <p className="small text-secondary mb-0">
                                    Haz clic en un integrante para visitar su perfil o envíale solicitud de amistad.
                                </p>
                            </div>
                        </div>
                    </div>

                    {/* Buscador */}
                    <div className="wp-nom-search-wrap">
                        <Search size={15} className="wp-nom-search-icon" />
                        <input
                            type="text"
                            className="wp-nom-search-input"
                            placeholder="Buscar animigo por nombre o @usuario..."
                            value={memberSearch}
                            onChange={(e) => setMemberSearch(e.target.value)}
                            autoFocus
                        />
                    </div>

                    {friendActionMsg && (
                        <div
                            className="px-3 py-2 rounded-3 small fw-semibold"
                            style={{
                                background: friendActionMsg.isError
                                    ? 'rgba(239, 68, 68, 0.14)'
                                    : 'rgba(52, 211, 153, 0.14)',
                                border: `1px solid ${friendActionMsg.isError ? 'rgba(239, 68, 68, 0.35)' : 'rgba(52, 211, 153, 0.35)'}`,
                                color: friendActionMsg.isError ? '#fca5a5' : '#6ee7b7',
                            }}
                        >
                            {friendActionMsg.text}
                        </div>
                    )}

                    {/* Listado de integrantes */}
                    <div className="wp-kpi-member-list">
                        {filteredMembers.length === 0 ? (
                            <div className="text-center py-4 small text-secondary">
                                No se encontraron integrantes con "{memberSearch}".
                            </div>
                        ) : (
                            filteredMembers.map((m) => {
                                const uname = (m.username || '').trim()
                                const isMe =
                                    (m.guest_token && m.guest_token === currentUserToken) ||
                                    (currentUsername && uname.toLowerCase() === currentUsername.toLowerCase()) ||
                                    m.cleanName.toLowerCase() === currentUserName.toLowerCase()
                                const fStatus: FriendshipStatus = uname
                                    ? friendshipMap[uname.toLowerCase()] || 'none'
                                    : 'none'

                                return (
                                    <div key={m.id} className="wp-kpi-member-row">
                                        <button
                                            type="button"
                                            className={`wp-kpi-member-profile-btn ${uname ? 'is-clickable' : ''}`}
                                            onClick={() => uname && handleOpenProfile(uname)}
                                            disabled={!uname}
                                            title={uname ? `Ver perfil de ${m.cleanName}` : 'Usuario invitado sin perfil público'}
                                        >
                                            <span className={`wp-kpi-member-avatar ${m.role === 'owner' ? 'is-owner' : ''}`}>
                                                {m.avatar_url ? (
                                                    <img
                                                        src={resolveMediaUrl(m.avatar_url)}
                                                        alt={m.cleanName}
                                                        className="wp-mini-avatar-img"
                                                    />
                                                ) : (
                                                    m.cleanName.slice(0, 2).toUpperCase()
                                                )}
                                            </span>
                                            <div className="wp-kpi-member-meta">
                                                <div className="d-flex align-items-center gap-1.5">
                                                    <span className="wp-kpi-member-name">{m.cleanName}</span>
                                                    {m.role === 'owner' && (
                                                        <span className="wp-kpi-role-tag is-owner">👑 Anfitrión</span>
                                                    )}
                                                    {isMe && <span className="wp-kpi-role-tag is-me">Tú</span>}
                                                </div>
                                                <span className="wp-kpi-member-sub">
                                                    {uname ? (
                                                        <>
                                                            @{uname} <ExternalLink size={10} className="ms-1 opacity-75" />
                                                        </>
                                                    ) : (
                                                        'Invitado en sala'
                                                    )}
                                                </span>
                                            </div>
                                        </button>

                                        <div className="wp-kpi-member-action">
                                            {isMe ? null : !uname ? (
                                                <span className="small text-secondary">Invitado</span>
                                            ) : !isAuthenticated ? null : loadingFriends ? (
                                                <Loader2 size={14} className="text-secondary" style={{ animation: 'spin 1s linear infinite' }} />
                                            ) : fStatus === 'friends' ? (
                                                <span className="wp-kpi-friend-badge is-friend">
                                                    <Check size={12} />
                                                    <span>Animigos</span>
                                                </span>
                                            ) : fStatus === 'pending_sent' ? (
                                                <span className="wp-kpi-friend-badge is-pending">
                                                    <Clock size={12} />
                                                    <span>Enviada</span>
                                                </span>
                                            ) : fStatus === 'pending_received' ? (
                                                <button
                                                    type="button"
                                                    className="ml-btn ml-btn-acento ml-btn-sm d-flex align-items-center gap-1"
                                                    disabled={sendingReqFor === uname}
                                                    onClick={() => handleSendFriendRequest(uname, m.cleanName)}
                                                >
                                                    <Check size={12} />
                                                    <span>Aceptar</span>
                                                </button>
                                            ) : (
                                                <button
                                                    type="button"
                                                    className="ml-btn ml-btn-sm d-flex align-items-center gap-1"
                                                    disabled={sendingReqFor === uname}
                                                    onClick={() => handleSendFriendRequest(uname, m.cleanName)}
                                                    title={`Enviar solicitud de amistad a ${m.cleanName}`}
                                                >
                                                    {sendingReqFor === uname ? (
                                                        <Loader2 size={12} style={{ animation: 'spin 1s linear infinite' }} />
                                                    ) : (
                                                        <UserPlus size={12} />
                                                    )}
                                                    <span>Agregar</span>
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                )
                            })
                        )}
                    </div>
                </div>
            </Dialogo>

            {/* ==============================================================
                MODAL 2: DIAGRAMA DEL CICLO DE FASES (VOTACIÓN Y TRACKING)
               ============================================================== */}
            <Dialogo
                abierto={activeModal === 'fase'}
                onCerrar={onClose}
                etiqueta="Ciclo de Fases de la Lista Grupal"
                ancho={580}
            >
                {(() => {
                    const activeStep = isDeciding
                        ? candidates.length === 0
                            ? 1
                            : 2
                        : 3

                    const steps = [
                        {
                            num: 1,
                            title: 'Postulación de Candidatos',
                            badge: 'Preparación',
                            icon: <List size={16} />,
                            desc: 'Los animigos proponen animes desde el catálogo usando filtros de género, año y formato.',
                        },
                        {
                            num: 2,
                            title: 'Votación Grupal (Decidiendo)',
                            badge: 'Fase Decidiendo',
                            icon: <BarChart3 size={16} />,
                            desc: 'Cada integrante califica sus ganas del 0 al 10. El anfitrión puede cerrar la votación en cualquier momento, incluso con quórum parcial.',
                        },
                        {
                            num: 3,
                            title: 'Sesión & Tracking (Viendo)',
                            badge: 'Fase Viendo',
                            icon: <Tv size={16} />,
                            desc: 'Quienes votaron pasan automáticamente al tracker de capítulos. Quienes no votaron pueden entrar al anime elegido y sumarse cuando quieran.',
                        },
                        {
                            num: 4,
                            title: 'Completado y Nueva Ronda',
                            badge: 'Ciclo continuo',
                            icon: <Sparkles size={16} />,
                            desc: 'Al finalizar la maratón (o en paralelo), el grupo puede postular nuevos candidatos y repetir el ciclo.',
                        },
                    ]

                    return (
                        <div className="wp-kpi-modal-body">
                            <div className="wp-kpi-modal-head">
                                <div className="d-flex align-items-center gap-2">
                                    <Tv size={18} style={{ color: isDeciding ? '#facc15' : '#34d399' }} />
                                    <div>
                                        <h3 className="h6 fw-bold text-white mb-0">
                                            Ciclo de Votación y Tracking
                                        </h3>
                                        <p className="small text-secondary mb-0">
                                            Estado actual de la sala:{' '}
                                            <strong style={{ color: isDeciding ? '#facc15' : '#34d399' }}>
                                                {isDeciding ? 'Decidiendo' : 'Viendo en grupo'}
                                            </strong>
                                        </p>
                                    </div>
                                </div>
                            </div>

                            {/* Diagrama vertical conectado */}
                            <div className="wp-phase-diagram">
                                {steps.map((st, idx) => {
                                    const isCurrent = st.num === activeStep
                                    const isDone = st.num < activeStep
                                    return (
                                        <div
                                            key={st.num}
                                            className={`wp-phase-step ${isCurrent ? 'is-current' : ''} ${isDone ? 'is-done' : ''}`}
                                        >
                                            <div className="wp-phase-rail">
                                                <div className="wp-phase-node">
                                                    {isDone ? <Check size={14} /> : st.icon}
                                                </div>
                                                {idx < steps.length - 1 && <div className="wp-phase-connector" />}
                                            </div>
                                            <div className="wp-phase-content">
                                                <div className="d-flex align-items-center gap-2 flex-wrap mb-1">
                                                    <span className="wp-phase-title">{st.title}</span>
                                                    {isCurrent && (
                                                        <span className="wp-phase-here-pill">● Estás aquí</span>
                                                    )}
                                                    {isDone && (
                                                        <span className="wp-phase-done-pill">✓ Completado</span>
                                                    )}
                                                </div>
                                                <p className="wp-phase-desc mb-0">{st.desc}</p>
                                            </div>
                                        </div>
                                    )
                                })}
                            </div>

                            {/* Tu situación personal en la fase actual */}
                            <div className="wp-phase-user-box">
                                <span className="small text-secondary">Tu estado actual:</span>
                                <span className="small text-white fw-semibold">
                                    {isDeciding
                                        ? candidates.length === 0
                                            ? 'Aún no hay candidatos postulados. ¡Postula el primer anime!'
                                            : `Has votado en ${myVotedCount} de ${candidates.length} candidatos.`
                                        : isParticipatingCurrent
                                            ? `Participando activamente en el tracking (Capítulo ${myWatchedCurrent}).`
                                            : `Hay ${activeWatchingAnimes.length} anime(s) en curso. Aún no te sumas al tracking; puedes hacerlo en Sesión & Tracker.`}
                                </span>
                                {onGoToTab && (
                                    <button
                                        type="button"
                                        className="ml-btn ml-btn-acento ml-btn-sm mt-1 align-self-start"
                                        onClick={() => {
                                            onClose()
                                            onGoToTab(isDeciding ? 'votacion' : 'sesion')
                                        }}
                                    >
                                        {isDeciding ? 'Ir a Votación de Animes' : 'Ir a Sesión & Tracker'}
                                    </button>
                                )}
                            </div>
                        </div>
                    )
                })()}
            </Dialogo>

            {/* ==============================================================
                MODAL 3: QUÓRUM (GRÁFICO DE TORTA + LISTADO POR PARTICIPACIÓN)
               ============================================================== */}
            <Dialogo
                abierto={activeModal === 'quorum'}
                onCerrar={onClose}
                etiqueta="Desglose de Quórum y Participación"
                ancho={560}
            >
                <div className="wp-kpi-modal-body">
                    <div className="wp-kpi-modal-head">
                        <div className="d-flex align-items-center gap-2">
                            <Sparkles size={18} style={{ color: '#34d399' }} />
                            <div>
                                <h3 className="h6 fw-bold text-white mb-0">
                                    Participación de la sala ({quorumPct}% quórum)
                                </h3>
                                <p className="small text-secondary mb-0">
                                    Distribución de los {roomMembers.length} animigos según sus votos en las {quorumBreakdown.totalCands} opciones disponibles.
                                </p>
                            </div>
                        </div>
                    </div>

                    {/* Gráfico de torta (Donut SVG) + Leyenda interactiva */}
                    <div className="wp-quorum-chart-row">
                        <div className="wp-quorum-donut-wrap">
                            <svg viewBox="0 0 130 130" className="wp-quorum-donut-svg" role="img" aria-label={`Quórum ${quorumPct}%`}>
                                <circle
                                    cx="65"
                                    cy="65"
                                    r="52"
                                    fill="none"
                                    stroke="rgba(255,255,255,0.06)"
                                    strokeWidth="16"
                                />
                                {pieSegments.map((seg) =>
                                    seg.count > 0 ? (
                                        <circle
                                            key={seg.key}
                                            cx="65"
                                            cy="65"
                                            r={seg.radius}
                                            fill="none"
                                            stroke={seg.color}
                                            strokeWidth="16"
                                            strokeDasharray={seg.dasharray}
                                            strokeDashoffset={seg.dashoffset}
                                            transform="rotate(-90 65 65)"
                                            style={{ transition: 'stroke-dasharray 0.35s ease' }}
                                        />
                                    ) : null
                                )}
                            </svg>
                            <div className="wp-quorum-donut-center">
                                <span className="wp-quorum-donut-pct">{quorumPct}%</span>
                                <span className="wp-quorum-donut-sub">quórum</span>
                            </div>
                        </div>

                        <div className="wp-quorum-legend">
                            <button
                                type="button"
                                className={`wp-quorum-legend-btn ${quorumFilter === 'all' ? 'active' : ''}`}
                                onClick={() => setQuorumFilter('all')}
                            >
                                <span className="wp-quorum-dot" style={{ background: '#a78bfa' }} />
                                <span className="flex-grow-1 text-start">Todos</span>
                                <strong>{roomMembers.length}</strong>
                            </button>
                            {pieSegments.map((seg) => (
                                <button
                                    key={seg.key}
                                    type="button"
                                    className={`wp-quorum-legend-btn ${quorumFilter === seg.key ? 'active' : ''}`}
                                    onClick={() => setQuorumFilter(seg.key as 'full' | 'partial' | 'none')}
                                >
                                    <span className="wp-quorum-dot" style={{ background: seg.color }} />
                                    <span className="flex-grow-1 text-start">{seg.label}</span>
                                    <strong>
                                        {seg.count} <span className="text-secondary fw-normal">({seg.pct}%)</span>
                                    </strong>
                                </button>
                            ))}
                        </div>
                    </div>

                    {/* Listado de integrantes filtrable por participación */}
                    <div className="wp-kpi-member-list">
                        {visibleQuorumRows.length === 0 ? (
                            <div className="text-center py-3 small text-secondary">
                                No hay animigos en esta categoría.
                            </div>
                        ) : (
                            visibleQuorumRows.map(({ member, votedCount, totalCands, status }) => {
                                const badgeLabel =
                                    status === 'full'
                                        ? 'Votó todo'
                                        : status === 'partial'
                                            ? 'Parcial'
                                            : 'Sin votar'
                                return (
                                    <div key={member.id} className="wp-kpi-member-row">
                                        <div className="d-flex align-items-center gap-2.5 min-w-0">
                                            <span className={`wp-kpi-member-avatar ${member.role === 'owner' ? 'is-owner' : ''}`}>
                                                {member.avatar_url ? (
                                                    <img
                                                        src={resolveMediaUrl(member.avatar_url)}
                                                        alt={member.cleanName}
                                                        className="wp-mini-avatar-img"
                                                    />
                                                ) : (
                                                    member.cleanName.slice(0, 2).toUpperCase()
                                                )}
                                            </span>
                                            <div className="min-w-0">
                                                <div className="wp-kpi-member-name">{member.cleanName}</div>
                                                <div className="wp-kpi-member-sub">
                                                    {votedCount} de {totalCands} {totalCands === 1 ? 'opción' : 'opciones'}
                                                </div>
                                            </div>
                                        </div>
                                        <span className={`wp-quorum-status-pill is-${status}`}>{badgeLabel}</span>
                                    </div>
                                )
                            })
                        )}
                    </div>
                </div>
            </Dialogo>

            {/* ==============================================================
                MODAL 4: FAVORITO ACTUAL & EXPLICACIÓN DEL ALGORITMO DE FELICIDAD
               ============================================================== */}
            <Dialogo
                abierto={activeModal === 'favorito'}
                onCerrar={onClose}
                etiqueta="Razonamiento del Favorito Actual"
                ancho={600}
            >
                <div className="wp-kpi-modal-body">
                    <div className="wp-kpi-modal-head">
                        <div className="d-flex align-items-center gap-2">
                            <Trophy size={18} style={{ color: '#facc15' }} />
                            <div>
                                <h3 className="h6 fw-bold text-white mb-0">
                                    ¿Por qué es el favorito actual?
                                </h3>
                                <p className="small text-secondary mb-0">
                                    Transparencia del Algoritmo de Felicidad Grupal.
                                </p>
                            </div>
                        </div>
                    </div>

                    {/* Estado A / B: Sin candidatos o sin votos */}
                    {(favoriteAnalysis.state === 'empty' || favoriteAnalysis.state === 'no_votes') && (
                        <div className="wp-fav-alert is-neutral">
                            <Scale size={18} className="flex-shrink-0 mt-0.5" />
                            <div>
                                <strong className="d-block text-white mb-1">
                                    {favoriteAnalysis.state === 'empty'
                                        ? 'Aún no hay candidatos en la lista'
                                        : 'Aún no hay votos registrados'}
                                </strong>
                                <p className="small text-secondary mb-0">
                                    {favoriteAnalysis.state === 'empty'
                                        ? 'Postula algunos animes del catálogo para que el grupo pueda puntuarlos.'
                                        : 'En cuanto los animigos asignen sus ganas del 0 al 10, aquí verás el ganador y el porqué de su puntaje.'}
                                </p>
                            </div>
                        </div>
                    )}

                    {/* Estado C: Empate en el primer lugar */}
                    {favoriteAnalysis.state === 'tie' && (
                        <div className="wp-fav-alert is-tie">
                            <Scale size={18} className="flex-shrink-0 mt-0.5 text-warning" />
                            <div className="flex-grow-1">
                                <strong className="d-block text-white mb-1">
                                    ¡Hay un empate en el primer lugar!
                                </strong>
                                <p className="small text-secondary mb-2">
                                    Estos candidatos tienen prácticamente el mismo índice de felicidad grupal ({Number(favoriteAnalysis.topScore).toFixed(1)}/10). Otro voto o la decisión del anfitrión definirá al ganador.
                                </p>
                                <div className="d-flex flex-column gap-2">
                                    {favoriteAnalysis.tied.map((cand) => {
                                        const title = cand.title || (cand as any).anime?.title || 'Anime'
                                        const img = cand.image_url || (cand as any).anime?.image_url || ''
                                        const mean = cand.happiness_result?.interest_mean ?? cand.avg_interest ?? 0
                                        const disp = cand.happiness_result?.interest_dispersion ?? 0
                                        return (
                                            <button
                                                key={cand.id}
                                                type="button"
                                                className="wp-fav-tie-item"
                                                onClick={() => {
                                                    if (onSelectAnime && cand.anime_id) {
                                                        onClose()
                                                        onSelectAnime(cand.anime_id)
                                                    }
                                                }}
                                            >
                                                <img src={img} alt={title} className="wp-fav-mini-poster" />
                                                <div className="text-start min-w-0 flex-grow-1">
                                                    <div className="text-white fw-bold small text-truncate">{title}</div>
                                                    <div className="small text-secondary font-mono" style={{ fontSize: '0.73rem' }}>
                                                        Ganas {Number(mean).toFixed(1)}/10 · Dispersión ±{Number(disp).toFixed(1)}
                                                    </div>
                                                </div>
                                            </button>
                                        )
                                    })}
                                </div>
                            </div>
                        </div>
                    )}

                    {/* Estado D / E: Hay un favorito claro o con alta varianza */}
                    {(favoriteAnalysis.state === 'clear' || favoriteAnalysis.state === 'high_variance') && favoriteAnalysis.top && (
                        <>
                            {favoriteAnalysis.isHighVariance && (
                                <div className="wp-fav-alert is-variance">
                                    <AlertTriangle size={18} className="flex-shrink-0 mt-0.5 text-warning" />
                                    <div>
                                        <strong className="d-block text-white mb-1">
                                            Atención: Alta varianza (gustos divididos)
                                        </strong>
                                        <p className="small text-secondary mb-0">
                                            Aunque lidera la lista, las notas están muy polarizadas (desviación ±{Number(favoriteAnalysis.dispersion).toFixed(1)}). A algunos les encanta y a otros no tanto; el algoritmo ya aplicó una penalización por desacuerdo.
                                        </p>
                                    </div>
                                </div>
                            )}

                            {(() => {
                                const top = favoriteAnalysis.top!
                                const title = top.title || (top as any).anime?.title || 'Anime'
                                const img = top.image_url || (top as any).anime?.image_url || ''
                                const mean = top.happiness_result?.interest_mean ?? top.avg_interest ?? 0
                                const disp = top.happiness_result?.interest_dispersion ?? 0
                                const finalScore = top.happiness_result?.final_score ?? mean * 10
                                const consensusPct = Math.max(0, Math.min(100, Math.round((1 - Math.min(disp, 4) / 4) * 100)))
                                const explanations = top.happiness_result?.explanations || []

                                return (
                                    <div className="wp-fav-winner-card">
                                        <img src={img} alt={title} className="wp-fav-winner-poster" />
                                        <div className="flex-grow-1 min-w-0">
                                            <div className="d-flex align-items-center gap-2 mb-1 flex-wrap">
                                                <span className="wp-pill-badge is-live" style={{ fontSize: '0.7rem' }}>
                                                    <Crown size={11} />
                                                    <span>Índice de Felicidad: {Number(finalScore).toFixed(1)} / 10</span>
                                                </span>
                                            </div>
                                            <h4 className="h6 fw-bold text-white mb-1 text-truncate">{title}</h4>
                                            <div className="d-flex flex-wrap gap-3 small text-secondary font-mono mb-2">
                                                <span>Ganas prom.: <strong className="text-white">{Number(mean).toFixed(1)}/10</strong></span>
                                                <span>Consenso: <strong className="text-white">{consensusPct}%</strong></span>
                                                <span>Votos: <strong className="text-white">{top.votes?.length || 0}/{roomMembers.length}</strong></span>
                                            </div>
                                            {explanations.length > 0 && (
                                                <div className="d-flex flex-wrap gap-1.5">
                                                    {explanations.map((exp, i) => (
                                                        <span key={i} className="wp-fav-reason-chip">{exp}</span>
                                                    ))}
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                )
                            })()}
                        </>
                    )}

                    {/* Explicación en términos simples del Algoritmo de Felicidad */}
                    <div className="wp-algo-box">
                        <div className="d-flex align-items-center gap-2 mb-2">
                            <HeartHandshake size={16} style={{ color: 'var(--wp-acento, #a78bfa)' }} />
                            <span className="small fw-bold text-white">¿Cómo funciona el Algoritmo de Felicidad?</span>
                        </div>
                        <p className="small text-secondary mb-2.5">
                            En vez de usar solo el promedio simple, buscamos el anime que deje más contento a todo el grupo:
                        </p>
                        <div className="wp-algo-pillars">
                            <div className="wp-algo-pillar">
                                <span className="wp-algo-num">1</span>
                                <div>
                                    <strong className="text-white small d-block">Ganas promedio</strong>
                                    <span className="text-secondary" style={{ fontSize: '0.76rem' }}>
                                        Es la base del puntaje: refleja cuánto interés general tiene el grupo en ver la serie.
                                    </span>
                                </div>
                            </div>
                            <div className="wp-algo-pillar">
                                <span className="wp-algo-num">2</span>
                                <div>
                                    <strong className="text-white small d-block">Premio al consenso (penaliza varianza)</strong>
                                    <span className="text-secondary" style={{ fontSize: '0.76rem' }}>
                                        Un anime con notas parejas (ej. todos 8) supera a uno polarizado (ej. 10 y 2) para evitar que alguien la pase mal.
                                    </span>
                                </div>
                            </div>
                            <div className="wp-algo-pillar">
                                <span className="wp-algo-num">3</span>
                                <div>
                                    <strong className="text-white small d-block">Quórum y calidad base</strong>
                                    <span className="text-secondary" style={{ fontSize: '0.76rem' }}>
                                        Si dos animes están muy cerca, prioriza el que tenga más votos del grupo y mejor nota de la comunidad.
                                    </span>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </Dialogo>
        </>
    )
}
