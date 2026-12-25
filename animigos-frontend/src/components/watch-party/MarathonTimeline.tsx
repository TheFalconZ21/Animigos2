import React, { useEffect, useMemo, useState } from 'react'
import { Check, ChevronRight, Layers, Plus } from 'lucide-react'
import type { RoomMember, WatchingAnimeParticipation } from '../../services/watchPartyApi'
import { resolveMediaUrl } from '../../utils/mediaUrl'

interface EnrichedMember extends RoomMember {
    cleanName: string
}

interface MarathonTimelineProps {
    watchingAnimeId: string
    totalEpisodes: number
    isAiring: boolean
    groupTarget: number
    myWatched: number
    participations: WatchingAnimeParticipation[]
    roomMembers: EnrichedMember[]
    currentUserName: string
    currentUserToken: string
    isOwner: boolean
    onSelectEpisode: (ep: number) => void
    onSetTarget: (ep: number) => void
    onAddAiringEpisode?: () => void
}

interface TimelineNode {
    id: string
    kind: 'episode' | 'group' | 'collective'
    start: number
    end: number
    label: string
    subLabel: string
    containsTarget: boolean
    targetEpInNode: number | null
    isWatchedByMe: boolean
    isPartiallyWatchedByMe: boolean
    participants: Array<{
        id: string
        cleanName: string
        avatarUrl: string
        episodesWatched: number
        isMine: boolean
        isBehind: boolean
    }>
}

function cleanNameHelper(raw: string): string {
    if (!raw) return 'Invitado'
    try {
        return decodeURIComponent(raw.replace(/\+/g, ' ')).trim()
    } catch {
        return raw.replace(/\+/g, ' ').trim()
    }
}

const BLOCK_SIZE = 13

export const MarathonTimeline: React.FC<MarathonTimelineProps> = ({
    watchingAnimeId,
    totalEpisodes,
    isAiring,
    groupTarget,
    myWatched,
    participations,
    roomMembers,
    currentUserName,
    currentUserToken,
    isOwner,
    onSelectEpisode,
    onSetTarget,
    onAddAiringEpisode,
}) => {
    const safeTotal = Math.max(1, totalEpisodes)
    const needsGroups = safeTotal > BLOCK_SIZE
    const totalGroupsCount = Math.ceil(safeTotal / BLOCK_SIZE)
    const needsCollectives = totalGroupsCount > BLOCK_SIZE
    const groupsPerCollective = needsCollectives ? Math.ceil(totalGroupsCount / BLOCK_SIZE) : 1
    const epsPerCollective = groupsPerCollective * BLOCK_SIZE

    // Nivel de zoom jerárquico: null = vista raíz automática según cantidad de capítulos
    const [selectedCollectiveIdx, setSelectedCollectiveIdx] = useState<number | null>(null)
    const [selectedGroupIdx, setSelectedGroupIdx] = useState<number | null>(null)

    // Estado de drag & drop de la banderita de Meta
    const [isDraggingFlag, setIsDraggingFlag] = useState(false)
    const [dragOverNodeId, setDragOverNodeId] = useState<string | null>(null)

    // Reiniciar zoom al cambiar de anime
    useEffect(() => {
        setSelectedCollectiveIdx(null)
        setSelectedGroupIdx(null)
    }, [watchingAnimeId])

    // Mapa rápido de avatares por member_id, guest_token y nombre
    const memberAvatarLookup = useMemo(() => {
        const byId = new Map<string, string>()
        const byToken = new Map<string, string>()
        const byName = new Map<string, string>()
        roomMembers.forEach((m) => {
            const av = (m.avatar_url || '').trim()
            if (!av) return
            byId.set(String(m.id), av)
            if (m.guest_token) byToken.set(m.guest_token, av)
            if (m.cleanName) byName.set(m.cleanName.toLowerCase(), av)
        })
        return { byId, byToken, byName }
    }, [roomMembers])

    // Participantes activos enriquecidos con su avatar
    const activeParticipants = useMemo(() => {
        return (participations || [])
            .filter((p) => p.is_participating)
            .map((p) => {
                const cleanName = cleanNameHelper(p.guest_name)
                const avatarUrl =
                    memberAvatarLookup.byId.get(String(p.member_id)) ||
                    (p.guest_token ? memberAvatarLookup.byToken.get(p.guest_token) : '') ||
                    memberAvatarLookup.byName.get(cleanName.toLowerCase()) ||
                    ''
                const isMine =
                    (Boolean(currentUserToken) && p.guest_token === currentUserToken) ||
                    cleanName.toLowerCase() === currentUserName.toLowerCase()
                return {
                    id: p.id,
                    cleanName,
                    avatarUrl,
                    episodesWatched: p.episodes_watched ?? 0,
                    isMine,
                    isBehind: (p.episodes_watched ?? 0) < groupTarget,
                }
            })
    }, [participations, memberAvatarLookup, currentUserToken, currentUserName, groupTarget])

    // Determinar vista activa
    const activeView: 'collectives' | 'groups' | 'episodes' = useMemo(() => {
        if (!needsGroups) return 'episodes'
        if (selectedGroupIdx !== null) return 'episodes'
        if (needsCollectives && selectedCollectiveIdx === null) return 'collectives'
        return 'groups'
    }, [needsGroups, needsCollectives, selectedCollectiveIdx, selectedGroupIdx])

    // Construir nodos visibles (siempre <= 13 nodos de grupo/colectivo, o <= 14 con Inicio en episodios)
    const nodes: TimelineNode[] = useMemo(() => {
        if (activeView === 'collectives') {
            const count = Math.min(BLOCK_SIZE, Math.ceil(safeTotal / epsPerCollective))
            const list: TimelineNode[] = []
            for (let c = 0; c < count; c++) {
                const start = c * epsPerCollective + 1
                const end = Math.min(safeTotal, (c + 1) * epsPerCollective)
                const matchStart = c === 0 ? 0 : start
                const inRange = activeParticipants.filter(
                    (p) => p.episodesWatched >= matchStart && p.episodesWatched <= end,
                )
                const hasTarget = groupTarget >= start && groupTarget <= end
                list.push({
                    id: `col-${c}`,
                    kind: 'collective',
                    start,
                    end,
                    label: `C${c + 1}`,
                    subLabel: `${start}–${end}`,
                    containsTarget: hasTarget,
                    targetEpInNode: hasTarget ? groupTarget : null,
                    isWatchedByMe: myWatched >= end,
                    isPartiallyWatchedByMe: myWatched >= start && myWatched < end,
                    participants: inRange,
                })
            }
            return list
        }

        if (activeView === 'groups') {
            const firstGroup = selectedCollectiveIdx !== null ? selectedCollectiveIdx * groupsPerCollective : 0
            const lastGroupExclusive =
                selectedCollectiveIdx !== null
                    ? Math.min(totalGroupsCount, firstGroup + groupsPerCollective)
                    : totalGroupsCount
            const list: TimelineNode[] = []
            for (let g = firstGroup; g < lastGroupExclusive; g++) {
                const start = g * BLOCK_SIZE + 1
                const end = Math.min(safeTotal, (g + 1) * BLOCK_SIZE)
                const matchStart = g === 0 ? 0 : start
                const inRange = activeParticipants.filter(
                    (p) => p.episodesWatched >= matchStart && p.episodesWatched <= end,
                )
                const hasTarget = groupTarget >= start && groupTarget <= end
                list.push({
                    id: `grp-${g}`,
                    kind: 'group',
                    start,
                    end,
                    label: `G${g + 1}`,
                    subLabel: `${start}–${end}`,
                    containsTarget: hasTarget,
                    targetEpInNode: hasTarget ? groupTarget : null,
                    isWatchedByMe: myWatched >= end,
                    isPartiallyWatchedByMe: myWatched >= start && myWatched < end,
                    participants: inRange,
                })
            }
            return list
        }

        // Vista de episodios individuales (máximo 13 episodios + Inicio si es el primer bloque)
        const groupIdx = selectedGroupIdx ?? 0
        const startEp = needsGroups ? groupIdx * BLOCK_SIZE + 1 : 1
        const endEp = needsGroups ? Math.min(safeTotal, (groupIdx + 1) * BLOCK_SIZE) : safeTotal
        const list: TimelineNode[] = []

        if (startEp === 1) {
            list.push({
                id: 'ep-0',
                kind: 'episode',
                start: 0,
                end: 0,
                label: '0',
                subLabel: 'Inicio',
                containsTarget: groupTarget === 0,
                targetEpInNode: groupTarget === 0 ? 0 : null,
                isWatchedByMe: myWatched >= 0,
                isPartiallyWatchedByMe: false,
                participants: activeParticipants.filter((p) => p.episodesWatched === 0),
            })
        }

        for (let ep = startEp; ep <= endEp; ep++) {
            const isTarget = groupTarget === ep
            list.push({
                id: `ep-${ep}`,
                kind: 'episode',
                start: ep,
                end: ep,
                label: String(ep),
                subLabel: `Cap ${ep}`,
                containsTarget: isTarget,
                targetEpInNode: isTarget ? ep : null,
                isWatchedByMe: myWatched >= ep,
                isPartiallyWatchedByMe: false,
                participants: activeParticipants.filter((p) => p.episodesWatched === ep),
            })
        }
        return list
    }, [
        activeView,
        safeTotal,
        epsPerCollective,
        groupsPerCollective,
        totalGroupsCount,
        selectedCollectiveIdx,
        selectedGroupIdx,
        needsGroups,
        activeParticipants,
        groupTarget,
        myWatched,
    ])

    // Índice del nodo que contiene la Meta (para animar suavemente la banderita a lo largo del riel)
    const flagNodeIndex = useMemo(() => {
        return nodes.findIndex((n) => n.containsTarget)
    }, [nodes])

    // Porcentaje de progreso de la barra conectora: refleja ÚNICAMENTE el avance del usuario actual
    const progressPct = useMemo(() => {
        if (nodes.length <= 1) return 0
        let reachedIdx = -1
        nodes.forEach((n, idx) => {
            if (myWatched >= n.start) reachedIdx = idx
        })
        if (reachedIdx <= 0) return 0
        return Math.min(100, (reachedIdx / (nodes.length - 1)) * 100)
    }, [nodes, myWatched])

    const handleNodeClick = (node: TimelineNode) => {
        if (node.kind === 'collective') {
            const idx = Number(node.id.replace('col-', ''))
            setSelectedCollectiveIdx(idx)
            setSelectedGroupIdx(null)
            return
        }
        if (node.kind === 'group') {
            const idx = Number(node.id.replace('grp-', ''))
            setSelectedGroupIdx(idx)
            return
        }
        onSelectEpisode(node.start)
    }

    const handleDropOnNode = (e: React.DragEvent, node: TimelineNode) => {
        e.preventDefault()
        setIsDraggingFlag(false)
        setDragOverNodeId(null)
        if (!isOwner) return
        const targetEp = node.kind === 'episode' ? Math.max(1, node.start) : node.end
        if (targetEp !== groupTarget) {
            onSetTarget(targetEp)
        }
    }

    // Etiquetas para breadcrumb cuando se hace zoom en bloques de 13
    const collectiveRangeLabel =
        selectedCollectiveIdx !== null
            ? `Caps ${selectedCollectiveIdx * epsPerCollective + 1}–${Math.min(
                  safeTotal,
                  (selectedCollectiveIdx + 1) * epsPerCollective,
              )}`
            : null

    const groupRangeLabel =
        selectedGroupIdx !== null
            ? `Caps ${selectedGroupIdx * BLOCK_SIZE + 1}–${Math.min(
                  safeTotal,
                  (selectedGroupIdx + 1) * BLOCK_SIZE,
              )}`
            : null

    return (
        <div className="wp-timeline-box">
            {/* Cabecera limpia: "Capítulos" + Breadcrumb jerárquico + acción en emisión */}
            <div className="wp-timeline-header">
                <div className="d-flex align-items-center gap-2 flex-wrap">
                    <Layers size={16} style={{ color: 'var(--wp-acento)' }} />
                    <span className="fw-bold text-white" style={{ fontSize: '0.96rem' }}>
                        Capítulos
                    </span>
                    <span className="wp-pill-badge" style={{ fontSize: '0.7rem', padding: '0.12rem 0.5rem' }}>
                        {safeTotal} {safeTotal === 1 ? 'ep' : 'eps'}
                        {isAiring ? ' · En emisión' : ''}
                    </span>

                    {/* Breadcrumb de navegación entre Colectivos -> Grupos -> Capítulos */}
                    {needsGroups && (
                        <nav className="wp-tl-breadcrumbs" aria-label="Nivel de capítulos">
                            {needsCollectives ? (
                                <button
                                    type="button"
                                    className={`wp-tl-crumb ${activeView === 'collectives' ? 'is-active' : ''}`}
                                    onClick={() => {
                                        setSelectedCollectiveIdx(null)
                                        setSelectedGroupIdx(null)
                                    }}
                                >
                                    Colectivos
                                </button>
                            ) : (
                                <button
                                    type="button"
                                    className={`wp-tl-crumb ${activeView === 'groups' ? 'is-active' : ''}`}
                                    onClick={() => setSelectedGroupIdx(null)}
                                >
                                    Grupos (×13)
                                </button>
                            )}

                            {collectiveRangeLabel && (
                                <>
                                    <ChevronRight size={12} className="text-secondary" />
                                    <button
                                        type="button"
                                        className={`wp-tl-crumb ${activeView === 'groups' ? 'is-active' : ''}`}
                                        onClick={() => setSelectedGroupIdx(null)}
                                    >
                                        {collectiveRangeLabel}
                                    </button>
                                </>
                            )}

                            {groupRangeLabel && (
                                <>
                                    <ChevronRight size={12} className="text-secondary" />
                                    <span className="wp-tl-crumb is-active">{groupRangeLabel}</span>
                                </>
                            )}
                        </nav>
                    )}
                </div>

                <div className="d-flex align-items-center gap-2.5 flex-wrap">
                    {isAiring && onAddAiringEpisode && (
                        <button
                            type="button"
                            onClick={onAddAiringEpisode}
                            className="ml-btn ml-btn-fantasma ml-btn-sm d-flex align-items-center gap-1"
                            title="Sumar el capítulo estrenado esta semana"
                        >
                            <Plus size={12} />
                            <span>+ Cap emitido</span>
                        </button>
                    )}

                    {/* Resumen compacto de estado personal en la esquina superior derecha */}
                    <div className="wp-tl-status-callout">
                        <div className="wp-tl-status-line">
                            <span>VAS EN EL CAP</span>{' '}
                            <strong className={myWatched < groupTarget ? 'is-behind' : 'is-ok'}>
                                {myWatched}
                            </strong>
                        </div>
                        <div className="wp-tl-status-line">
                            {groupTarget > myWatched ? (
                                <>
                                    <span>TE {groupTarget - myWatched === 1 ? 'FALTA' : 'FALTAN'}</span>{' '}
                                    <strong className="is-behind">{groupTarget - myWatched}</strong>{' '}
                                    <span>{groupTarget - myWatched === 1 ? 'CAP' : 'CAPS'} PARA ESTAR AL DÍA</span>
                                </>
                            ) : (
                                <strong className="is-ok">¡ESTÁS AL DÍA CON LA META!</strong>
                            )}
                        </div>
                    </div>
                </div>
            </div>

            {/* Riel interactivo con bandera roja animada y drag-and-drop */}
            <div className="wp-timeline-scroll">
                <div
                    className={`wp-timeline-grid-track ${isDraggingFlag ? 'is-dragging' : ''}`}
                    style={{
                        gridTemplateColumns: `repeat(${nodes.length}, minmax(58px, 1fr))`,
                    }}
                >
                    {/* Línea horizontal de conexión y progreso del usuario */}
                    {nodes.length > 1 && (
                        <div
                            className="wp-tl-rail-line"
                            style={{
                                left: `calc(${50 / nodes.length}%)`,
                                right: `calc(${50 / nodes.length}%)`,
                            }}
                        >
                            <div
                                className="wp-timeline-line-progress is-user-only"
                                style={{ width: `${progressPct}%` }}
                            />
                        </div>
                    )}

                    {/* Banderita roja clara animada de Meta (se desliza suavemente y es arrastrable) */}
                    {flagNodeIndex >= 0 && (
                        <div
                            className={`wp-tl-flag-anchor ${isOwner ? 'is-draggable' : ''} ${isDraggingFlag ? 'is-dragging' : ''}`}
                            style={{
                                left: `${((flagNodeIndex + 0.5) / nodes.length) * 100}%`,
                            }}
                            draggable={isOwner}
                            onDragStart={(e) => {
                                if (!isOwner) return
                                setIsDraggingFlag(true)
                                e.dataTransfer.effectAllowed = 'move'
                                e.dataTransfer.setData('text/plain', String(groupTarget))
                            }}
                            onDragEnd={() => {
                                setIsDraggingFlag(false)
                                setDragOverNodeId(null)
                            }}
                            title={
                                isOwner
                                    ? `Meta actual: Cap ${groupTarget} (arrastra la bandera a otro capítulo para moverla)`
                                    : `Meta actual del grupo: Cap ${groupTarget}`
                            }
                        >
                            <svg
                                width="32"
                                height="34"
                                viewBox="0 0 32 34"
                                fill="none"
                                className="wp-tl-red-flag-svg"
                                aria-label={`Meta capítulo ${groupTarget}`}
                            >
                                <line x1="7" y1="3" x2="7" y2="33" stroke="#e2e8f0" strokeWidth="2" strokeLinecap="round" />
                                <circle cx="7" cy="3" r="1.8" fill="#f8fafc" />
                                <path
                                    d="M8 4.2 L29 10.2 L8 17.2 Z"
                                    fill="#ef4444"
                                />
                                <path
                                    d="M8 4.2 L29 10.2 L8 11.2 Z"
                                    fill="#f87171"
                                    fillOpacity="0.45"
                                />
                            </svg>
                        </div>
                    )}

                    {/* Nodos (Capítulos, Grupos de 13 o Colectivos) */}
                    {nodes.map((node) => {
                        const isDropHover = dragOverNodeId === node.id
                        return (
                            <div
                                key={node.id}
                                className={`wp-tl-node-cell ${node.containsTarget ? 'is-target-cell' : ''} ${isDropHover ? 'is-drop-hover' : ''}`}
                                onClick={() => handleNodeClick(node)}
                                onDragOver={(e) => {
                                    if (!isOwner) return
                                    if (node.kind === 'episode' && node.start === 0) return
                                    e.preventDefault()
                                    e.dataTransfer.dropEffect = 'move'
                                    if (dragOverNodeId !== node.id) setDragOverNodeId(node.id)
                                }}
                                onDragLeave={() => {
                                    if (dragOverNodeId === node.id) setDragOverNodeId(null)
                                }}
                                onDrop={(e) => handleDropOnNode(e, node)}
                                title={
                                    node.kind === 'episode'
                                        ? `Capítulo ${node.start}${node.containsTarget ? ' (Meta actual)' : ' — clic para marcar tu avance'}`
                                        : `Abrir ${node.subLabel} (${node.participants.length} participantes en este rango)`
                                }
                            >
                                {/* Fotos de perfil de los miembros en este nodo/rango */}
                                {node.participants.length > 0 && (
                                    <div className="wp-tl-avatars-stack">
                                        {node.participants.slice(0, 4).map((p) => (
                                            <div
                                                key={p.id}
                                                className={`wp-milestone-user-pin ${p.isMine ? 'is-mine' : ''} ${p.isBehind ? 'is-behind' : ''}`}
                                                title={`${p.cleanName} · Cap ${p.episodesWatched}${p.isBehind ? ' (Atrasado)' : ' (Al día)'}`}
                                            >
                                                {p.avatarUrl ? (
                                                    <img
                                                        src={resolveMediaUrl(p.avatarUrl)}
                                                        alt={p.cleanName}
                                                        className="wp-mini-avatar-img"
                                                    />
                                                ) : (
                                                    p.cleanName.slice(0, 2).toUpperCase()
                                                )}
                                            </div>
                                        ))}
                                        {node.participants.length > 4 && (
                                            <div className="wp-milestone-user-pin">
                                                +{node.participants.length - 4}
                                            </div>
                                        )}
                                    </div>
                                )}

                                {/* Círculo / Bloque del nodo */}
                                <div
                                    className={`wp-milestone-node ${node.kind !== 'episode' ? 'is-cluster' : ''} ${
                                        node.isWatchedByMe ? 'is-watched' : ''
                                    } ${node.isPartiallyWatchedByMe ? 'is-partial' : ''} ${
                                        node.containsTarget ? 'is-target' : ''
                                    } ${isDropHover ? 'is-drop-target' : ''}`}
                                >
                                    {node.kind === 'episode' && node.isWatchedByMe && !node.containsTarget && node.start > 0 ? (
                                        <Check size={14} />
                                    ) : (
                                        node.label
                                    )}
                                </div>

                                {/* Etiqueta inferior */}
                                <span className="wp-milestone-label">
                                    {node.subLabel}
                                </span>
                            </div>
                        )
                    })}
                </div>
            </div>
        </div>
    )
}
