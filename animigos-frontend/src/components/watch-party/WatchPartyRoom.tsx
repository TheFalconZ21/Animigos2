import React, { useState, useEffect, useRef, useMemo } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
    Users,
    Plus,
    Minus,
    Share2,
    Check,
    CheckCircle2,
    Clock,
    ChevronLeft,
    SlidersHorizontal,
    Radio,
    Send,
    MessageSquare,
    Trophy,
    Target,
    ShieldAlert,
    BarChart3,
    List,
    LogOut,
    Loader2,
    Crown,
    Search,
    Tv,
    Sparkles,
    Smile,
    Calendar,
    Star,
    Layers,
    Settings,
    UserPlus,
    UserMinus,
    Trash2,
    AlertTriangle,
    Lock,
    X,
    Flag,
} from 'lucide-react'
import { ReportDialog, type ReportTarget } from '../shared/ReportDialog'
import { useWatchParty } from '../../hooks/useWatchParty'
import {
    fetchAllRooms,
    fetchRoomByCode,
    createRoomApi,
    joinRoomApi,
    selectWinningAnimeApi,
    joinWatchingAnimeApi,
    updateAnimeProgressApi,
    setAnimeTargetApi,
    updateRoomSettingsApi,
    kickRoomMemberApi,
    inviteFriendToRoomApi,
    dissolveRoomApi,
    type RoomSummary,
    type RoomMember,
    type WatchingAnimeItem,
} from '../../services/watchPartyApi'
import { fetchFriends, type FriendUser } from '../../services/friendsApi'
import { resolveMediaUrl } from '../../utils/mediaUrl'
import { useAuth } from '../../context/AuthContext'
import { buildShareableUrl, getCurrentPath, navigate, subscribeNavigation } from '../../utils/navigation'
import { useCatalogQuery, useGenresQuery, useYearsQuery } from '../../hooks/useCatalog'
import type { ApiAnimeData } from '../../services/userListApi'
import { useThemeAccent } from '../../hooks/useThemeAccent'
import { Dialogo } from '../mi-lista/piezas'
import { AnimeProfileView } from '../catalogo/AnimeProfileView'
import { WatchPartyKpiModals, type KpiModalType } from './WatchPartyKpiModals'
import '../mi-lista/mi-lista.css'
import './watch-party.css'

const QUICK_EMOJIS = ['🍿', '🎉', '🔥', '👏', '😱', '❤️']

/** Decodifica nombres codificados en URL (ej: "M.+Falc%C3%B3n" -> "M. Falcón") */
function cleanUserName(name: string): string {
    if (!name) return 'Invitado'
    try {
        return decodeURIComponent(name.replace(/\+/g, ' '))
    } catch {
        return name.replace(/\+/g, ' ')
    }
}

export const WatchPartyRoom: React.FC = () => {
    const { acento } = useThemeAccent()
    const { user } = useAuth()
    const queryClient = useQueryClient()
    const rawUserName = user?.display_name || user?.username || 'Invitado'
    const userName = cleanUserName(rawUserName)
    const userToken = user ? `user_${user.id}` : 'guest_anon'

    // Estado de vista: 'dashboard' o 'sala'
    const [selectedRoomId, setSelectedRoomId] = useState<string | null>(null)
    const [roomsList, setRoomsList] = useState<RoomSummary[]>([])
    const [isLoadingRooms, setIsLoadingRooms] = useState(false)

    // Búsqueda / unirse por código de lista grupal
    const [searchCodeInput, setSearchCodeInput] = useState('')
    const [searchCodeError, setSearchCodeError] = useState<string | null>(null)
    const [isSearchingCode, setIsSearchingCode] = useState(false)

    // Sub-vistas dentro de la sala
    const [roomTab, setRoomTab] = useState<'sesion' | 'votacion' | 'analisis' | 'chat'>('sesion')
    const [chartMode, setChartMode] = useState<'matriz' | 'apilado'>('matriz')

    // Anime seleccionado para tracker detallado en maratón
    const [selectedWatchingAnimeId, setSelectedWatchingAnimeId] = useState<string | null>(null)
    const [isJoiningAnime, setIsJoiningAnime] = useState(false)
    const [participationFeedback, setParticipationFeedback] = useState<string | null>(null)

    // Valores locales de votación numérica por candidato
    const [localVotes, setLocalVotes] = useState<Record<string, number>>({})
    const [draftVotes, setDraftVotes] = useState<Record<string, string>>({})
    const [voteFeedback, setVoteFeedback] = useState<string | null>(null)

    // Miembro seleccionado para ver su tarjeta de usuario (popover/modal)
    const [selectedMemberCard, setSelectedMemberCard] = useState<RoomMember | null>(null)
    const [activeKpiModal, setActiveKpiModal] = useState<KpiModalType>(null)

    // Adaptabilidad a series en emisión: episodios emitidos disponibles
    const [airingEpisodesAvailable, setAiringEpisodesAvailable] = useState<number | null>(null)

    // Modales
    const [showCreateModal, setShowCreateModal] = useState(false)
    const [reportTarget, setReportTarget] = useState<ReportTarget | null>(null)
    const [newRoomName, setNewRoomName] = useState('')
    const [newRoomDesc, setNewRoomDesc] = useState('')

    const [showNominateModal, setShowNominateModal] = useState(false)
    const [nominateSearch, setNominateSearch] = useState('')
    const [nominateDebouncedSearch, setNominateDebouncedSearch] = useState('')
    const [nominateGenre, setNominateGenre] = useState('')
    const [nominateFormat, setNominateFormat] = useState('')
    const [nominateYear, setNominateYear] = useState('')
    const [nominateStatus, setNominateStatus] = useState('')
    const [nominateMinScore, setNominateMinScore] = useState('')
    const [nominateOrdering, setNominateOrdering] = useState('-popularity')
    const [nominateNoSequels, setNominateNoSequels] = useState(true)
    const [nominateNotInMyList, setNominateNotInMyList] = useState(false)
    const [nominateFriendsRecs, setNominateFriendsRecs] = useState(false)
    const [nominatePage, setNominatePage] = useState(1)
    const [nominateError, setNominateError] = useState<string | null>(null)
    const [isNominatingId, setIsNominatingId] = useState<number | null>(null)
    const [removingCandidateId, setRemovingCandidateId] = useState<string | null>(null)
    const [inspectAnimeMalId, setInspectAnimeMalId] = useState<number | null>(null)
    const [focusedChartCandId, setFocusedChartCandId] = useState<string | null>(null)
    const [expandedVoteCards, setExpandedVoteCards] = useState<Record<string, boolean>>({})

    // Modal de Ajustes (reemplaza modal de criterios suelto)
    const [showSettingsModal, setShowSettingsModal] = useState(false)
    const [settingsTab, setSettingsTab] = useState<'criterios' | 'sala'>('criterios')
    const [criteriaDuration, setCriteriaDuration] = useState('1-28 caps')
    const [criteriaGenres, setCriteriaGenres] = useState('Sci-Fi, Fantasía, Misterio')
    const [criteriaYears, setCriteriaYears] = useState('2010-2026')
    const [criteriaFormat, setCriteriaFormat] = useState('Cualquiera')
    const [criteriaMinScore, setCriteriaMinScore] = useState('7.0')
    const [roomMaxMembers, setRoomMaxMembers] = useState(10)
    const [isSavingSettings, setIsSavingSettings] = useState(false)
    const [settingsFeedback, setSettingsFeedback] = useState<string | null>(null)
    const [memberToKick, setMemberToKick] = useState<RoomMember | null>(null)
    const [isKickingMember, setIsKickingMember] = useState(false)
    const [showDissolveConfirm, setShowDissolveConfirm] = useState(false)
    const [isDissolving, setIsDissolving] = useState(false)

    const [showScheduleModal, setShowScheduleModal] = useState(false)
    const [scheduleDate, setScheduleDate] = useState('')
    const [scheduleNotes, setScheduleNotes] = useState('')

    // Modal para que el creador de la sala invite a sus amigos de Animigos
    const [showInviteFriendsModal, setShowInviteFriendsModal] = useState(false)
    const [myFriends, setMyFriends] = useState<FriendUser[]>([])
    const [loadingMyFriends, setLoadingMyFriends] = useState(false)
    const [inviteFriendQuery, setInviteFriendQuery] = useState('')
    const [invitingFriendId, setInvitingFriendId] = useState<number | null>(null)
    const [inviteFeedback, setInviteFeedback] = useState<{ text: string; isError: boolean } | null>(null)

    // Mensajes y chat
    const [copiedCode, setCopiedCode] = useState<string | null>(null)
    const [chatInput, setChatInput] = useState('')
    const chatScrollRef = useRef<HTMLDivElement>(null)

    // Cargar listas al iniciar o al cambiar el usuario/token
    useEffect(() => {
        loadRooms()
    }, [userToken])

    // Limpiar votos borrador locales al cambiar de sala
    useEffect(() => {
        setLocalVotes({})
        setDraftVotes({})
        setExpandedVoteCards({})
    }, [selectedRoomId])

    // Soporte de navegación por rutas limpias: /sala/<codigo> o /sala / /listas
    useEffect(() => {
        const handleRouteChange = () => {
            const path = getCurrentPath()
            const match = path.match(/^\/sala\/([a-zA-Z0-9_-]+)/i)
            const initialCode = match ? match[1] : ''

            if (initialCode) {
                handleOpenByCode(initialCode)
            } else if (path === '/sala' || path === '/listas' || path === '/votacion') {
                setSelectedRoomId(null)
            }
        }

        handleRouteChange()
        return subscribeNavigation(handleRouteChange)
    }, [])

    const loadRooms = async () => {
        setIsLoadingRooms(true)
        try {
            const rooms = await fetchAllRooms(userToken)
            setRoomsList(rooms)
        } catch (e) {
            console.error('Error cargando listas grupales:', e)
        } finally {
            setIsLoadingRooms(false)
        }
    }

    const handleCreateRoom = async (e: React.FormEvent) => {
        e.preventDefault()
        if (!newRoomName.trim()) return

        try {
            const created = await createRoomApi({
                name: newRoomName.trim(),
                description: newRoomDesc.trim(),
                creator_name: userName,
                guest_token: userToken,
            })
            setRoomsList((prev) => [created, ...prev])
            setSelectedRoomId(created.id)
            setShowCreateModal(false)
            setNewRoomName('')
            setNewRoomDesc('')
            navigate(`/sala/${created.invite_code}`)
        } catch (e) {
            console.error('Error creando lista grupal:', e)
        }
    }

    const handleOpenByCode = async (code: string) => {
        try {
            const found = await fetchRoomByCode(code)
            if (found) {
                setSelectedRoomId(found.id)
            }
        } catch (e) {
            console.error('Error buscando sala por código hash:', e)
        }
    }

    const handleSearchOrJoinByCode = async (e: React.FormEvent) => {
        e.preventDefault()
        const cleanCode = searchCodeInput.trim().toUpperCase()
        if (!cleanCode) return

        setIsSearchingCode(true)
        setSearchCodeError(null)

        try {
            const found = await fetchRoomByCode(cleanCode)
            if (!found || !found.id) {
                setSearchCodeError('No encontramos una lista grupal con ese código.')
                return
            }
            const joined = await joinRoomApi(found.id, userName, userToken)
            const targetId = joined?.id || found.id
            const targetCode = joined?.invite_code || found.invite_code || cleanCode
            setSelectedRoomId(targetId)
            if (joined?.id) {
                setRoom(joined)
            }
            navigate(`/sala/${targetCode}`)
            setSearchCodeInput('')
            loadRooms()
        } catch (err: any) {
            setSearchCodeError(err?.message || 'Código de lista inválido o no encontrado.')
        } finally {
            setIsSearchingCode(false)
        }
    }

    // Hook principal de tiempo real para la sala seleccionada
    const {
        room,
        setRoom,
        chatMessages,
        floatingReactions,
        scheduleSession,
        voteCandidate,
        nominateCandidate,
        removeCandidate,
        sendChat,
        sendReaction,
    } = useWatchParty({ roomId: selectedRoomId || '', userName, userToken })

    // Determinar si el usuario actual es el creador/anfitrión de la sala
    const isOwner = useMemo(() => {
        if (!room?.members) return false
        return (
            room.members.some(
                (m) =>
                    m.role === 'owner' &&
                    (m.guest_token === userToken ||
                        (user && (m.guest_name === user.username || m.guest_name === user.display_name)))
            ) || (room.members.length === 1 && room.members[0].guest_token === userToken)
        )
    }, [room?.members, userToken, user])

    // Sincronizar ajustes de la sala cuando se carga o actualiza la sala
    useEffect(() => {
        if (room) {
            if (room.criteria_data) {
                if (room.criteria_data.duration) setCriteriaDuration(room.criteria_data.duration)
                if (room.criteria_data.genres) setCriteriaGenres(room.criteria_data.genres)
                if (room.criteria_data.years) setCriteriaYears(room.criteria_data.years)
                if (room.criteria_data.format) setCriteriaFormat(room.criteria_data.format)
                if (room.criteria_data.min_score) setCriteriaMinScore(room.criteria_data.min_score)
            }
            if (room.max_members) {
                setRoomMaxMembers(room.max_members)
            }
        }
    }, [room?.id, room?.criteria_data, room?.max_members])

    // Guardar criterios de postulación
    const handleSaveCriteria = async () => {
        if (!room) return
        setIsSavingSettings(true)
        setSettingsFeedback(null)
        try {
            const updated = await updateRoomSettingsApi(room.id, {
                criteria_data: {
                    duration: criteriaDuration,
                    genres: criteriaGenres,
                    years: criteriaYears,
                    format: criteriaFormat,
                    min_score: criteriaMinScore,
                },
                guest_token: userToken,
            })
            setRoom(updated)
            setSettingsFeedback('✓ Criterios guardados correctamente.')
            setTimeout(() => setSettingsFeedback(null), 3500)
        } catch (e: any) {
            setSettingsFeedback(`❌ Error: ${e.message || 'No se pudieron guardar los criterios'}`)
        } finally {
            setIsSavingSettings(false)
        }
    }

    // Guardar límite máximo de miembros
    const handleSaveMaxMembers = async () => {
        if (!room) return
        setIsSavingSettings(true)
        setSettingsFeedback(null)
        try {
            const updated = await updateRoomSettingsApi(room.id, {
                max_members: Number(roomMaxMembers),
                guest_token: userToken,
            })
            setRoom(updated)
            setSettingsFeedback(`✓ Capacidad máxima actualizada a ${roomMaxMembers} miembros.`)
            setTimeout(() => setSettingsFeedback(null), 3500)
        } catch (e: any) {
            setSettingsFeedback(`❌ Error: ${e.message || 'No se pudo actualizar el límite'}`)
        } finally {
            setIsSavingSettings(false)
        }
    }

    // Expulsar a un integrante
    const handleKickMember = async (member: RoomMember) => {
        if (!room) return
        setIsKickingMember(true)
        try {
            const updated = await kickRoomMemberApi(room.id, member.id, userToken)
            setRoom(updated)
            setMemberToKick(null)
            setSettingsFeedback(`✓ ${cleanUserName(member.guest_name)} ha sido expulsado de la sala.`)
            setTimeout(() => setSettingsFeedback(null), 3500)
        } catch (e: any) {
            setSettingsFeedback(`❌ Error: ${e.message || 'No se pudo expulsar al integrante'}`)
        } finally {
            setIsKickingMember(false)
        }
    }

    // Abrir modal para invitar amigos de Animigos a la sala (Solo Creador)
    const handleOpenInviteFriendsModal = async () => {
        setShowInviteFriendsModal(true)
        setInviteFeedback(null)
        setInviteFriendQuery('')
        if (!user) return
        setLoadingMyFriends(true)
        try {
            const list = await fetchFriends()
            setMyFriends(list)
        } catch {
            setMyFriends([])
        } finally {
            setLoadingMyFriends(false)
        }
    }

    // Invitar directamente a un amigo a la sala grupal
    const handleInviteFriendToRoom = async (friend: FriendUser) => {
        if (!room || invitingFriendId !== null) return
        setInvitingFriendId(friend.id)
        setInviteFeedback(null)
        try {
            const res = await inviteFriendToRoomApi(
                room.id,
                { friend_id: friend.id, friend_username: friend.username },
                userToken
            )
            if (res.room) {
                setRoom(res.room)
            }
            setInviteFeedback({
                text: res.message || `¡${friend.display_name} fue invitado a la sala!`,
                isError: false,
            })
        } catch (err: unknown) {
            setInviteFeedback({
                text: err instanceof Error ? err.message : 'No se pudo invitar al amigo.',
                isError: true,
            })
        } finally {
            setInvitingFriendId(null)
        }
    }

    // Disolver la lista grupal (con confirmación)
    const handleDissolveRoom = async () => {
        if (!room) return
        setIsDissolving(true)
        try {
            await dissolveRoomApi(room.id, userToken)
            setShowDissolveConfirm(false)
            setShowSettingsModal(false)
            setSelectedRoomId(null)
            navigate('/listas')
            await loadRooms()
        } catch (e: any) {
            alert(e.message || 'No se pudo disolver la sala grupal')
        } finally {
            setIsDissolving(false)
        }
    }

    // Sincronizar votos del usuario en mapa local
    useEffect(() => {
        if (room?.candidates) {
            const initialMap: Record<string, number> = {}
            room.candidates.forEach((cand) => {
                const existingVote = cand.votes?.find(
                    (v) => cleanUserName(v.voter_name || (v as any).guest_name) === userName
                )
                initialMap[cand.id] = existingVote
                    ? (existingVote.interest_score ?? (existingVote as any).score ?? 5)
                    : 5
            })
            setLocalVotes(initialMap)
        }
    }, [room?.candidates, userName])

    // Scroll automático del chat interno
    useEffect(() => {
        if (chatScrollRef.current) {
            chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight
        }
    }, [chatMessages])

    const handleCopy = (code: string, e?: React.MouseEvent) => {
        if (e) e.stopPropagation()
        const fullUrl = buildShareableUrl(`/sala/${code}`)
        navigator.clipboard.writeText(fullUrl)
        setCopiedCode(code)
        setTimeout(() => setCopiedCode(null), 2500)
    }

    // Debounce de búsqueda + consulta paginada al Catálogo con los mismos criterios de Catálogo
    useEffect(() => {
        const t = window.setTimeout(() => {
            setNominateDebouncedSearch(nominateSearch.trim())
            setNominatePage(1)
        }, 250)
        return () => window.clearTimeout(t)
    }, [nominateSearch])

    const { data: catalogGenres = [] } = useGenresQuery()
    const { data: catalogYears = [] } = useYearsQuery()

    const nominateFilterParams = useMemo(
        () => ({
            q: nominateDebouncedSearch || undefined,
            genre: nominateGenre || undefined,
            format: nominateFormat || undefined,
            year: nominateYear || undefined,
            status: nominateStatus || undefined,
            min_score: nominateMinScore || undefined,
            ordering: nominateOrdering || '-popularity',
            no_sequels: nominateNoSequels ? true : undefined,
            not_in_my_list: nominateNotInMyList ? true : undefined,
            recommended_by_friends: nominateFriendsRecs ? true : undefined,
            page: nominatePage,
            page_size: 16,
        }),
        [
            nominateDebouncedSearch,
            nominateGenre,
            nominateFormat,
            nominateYear,
            nominateStatus,
            nominateMinScore,
            nominateOrdering,
            nominateNoSequels,
            nominateNotInMyList,
            nominateFriendsRecs,
            nominatePage,
        ]
    )

    const { data: catalogPageData, isFetching: isSearchingCatalog } = useCatalogQuery(nominateFilterParams)
    const catalogResults = catalogPageData?.results || []
    const catalogTotalCount = catalogPageData?.count || 0
    const catalogTotalPages = Math.max(1, Math.ceil(catalogTotalCount / 16))
    const hasActiveNominateFilters = Boolean(
        nominateSearch.trim() ||
            nominateGenre ||
            nominateFormat ||
            nominateYear ||
            nominateStatus ||
            nominateMinScore ||
            nominateOrdering !== '-popularity' ||
            !nominateNoSequels ||
            nominateNotInMyList ||
            nominateFriendsRecs
    )

    const resetNominateFilters = () => {
        setNominateSearch('')
        setNominateDebouncedSearch('')
        setNominateGenre('')
        setNominateFormat('')
        setNominateYear('')
        setNominateStatus('')
        setNominateMinScore('')
        setNominateOrdering('-popularity')
        setNominateNoSequels(true)
        setNominateNotInMyList(false)
        setNominateFriendsRecs(false)
        setNominatePage(1)
        setNominateError(null)
    }

    const handleNominateAnime = async (animeId: number) => {
        setNominateError(null)
        setIsNominatingId(animeId)
        try {
            await nominateCandidate(animeId)
            setVoteFeedback('¡Anime postulado a la sala!')
            setTimeout(() => setVoteFeedback(null), 2400)
        } catch (e: any) {
            setNominateError(e?.message || 'No se pudo postular este anime.')
        } finally {
            setIsNominatingId(null)
        }
    }

    const handleRemoveCandidate = async (candidateId: string, title: string) => {
        if (!window.confirm(`¿Eliminar "${title}" de los candidatos de esta lista grupal?`)) return
        setRemovingCandidateId(candidateId)
        try {
            await removeCandidate(candidateId)
            setVoteFeedback(`"${title}" eliminado de los candidatos.`)
            setTimeout(() => setVoteFeedback(null), 2400)
        } catch (err: any) {
            setVoteFeedback(err?.message || 'No se pudo eliminar el candidato.')
            setTimeout(() => setVoteFeedback(null), 2600)
        } finally {
            setRemovingCandidateId(null)
        }
    }

    const handleVoteScoreChange = async (candidateId: string, score: number) => {
        const clamped = Math.max(0, Math.min(10, Math.round(score)))
        setLocalVotes((prev) => ({ ...prev, [candidateId]: clamped }))
        try {
            await voteCandidate(candidateId, clamped)
            setVoteFeedback(`¡Ganas ${clamped}/10 guardadas!`)
            setTimeout(() => setVoteFeedback(null), 2000)
        } catch (err: any) {
            setVoteFeedback(err?.message || 'Error al guardar tu voto.')
            setTimeout(() => setVoteFeedback(null), 2600)
        }
    }

    const handleCommitDraftVote = (candidateId: string, raw: string) => {
        const normalized = raw.trim().replace(',', '.')
        setDraftVotes((prev) => {
            const next = { ...prev }
            delete next[candidateId]
            return next
        })
        if (!normalized) return
        const parsed = parseFloat(normalized)
        if (Number.isNaN(parsed)) return
        handleVoteScoreChange(candidateId, Math.round(parsed))
    }

    const handleStepVote = (candidateId: string, current: number | null, delta: number) => {
        const base = current !== null ? Math.round(current) : 5
        const nextVal = Math.max(0, Math.min(10, base + delta))
        setDraftVotes((prev) => {
            const next = { ...prev }
            delete next[candidateId]
            return next
        })
        handleVoteScoreChange(candidateId, nextVal)
    }

    // Candidatos ordenados por mayor agrado grupal
    const candidates = useMemo(() => {
        if (!room?.candidates) return []
        return [...room.candidates].sort((a, b) => {
            const scoreA = a.happiness_result?.final_score ?? a.avg_interest ?? 0
            const scoreB = b.happiness_result?.final_score ?? b.avg_interest ?? 0
            return scoreB - scoreA
        })
    }, [room?.candidates])

    // Orden congelado sincrónicamente por sala: mientras el usuario permanezca en la sala/página,
    // las tarjetas NUNCA cambian de posición al votar; solo se reordenan al salir y volver a entrar.
    const frozenOrderRoomRef = useRef<string | null>(null)
    const frozenOrderIdsRef = useRef<string[]>([])

    const realRankById = useMemo(() => {
        const map: Record<string, number> = {}
        candidates.forEach((c, idx) => {
            map[String(c.id || c.anime_id)] = idx + 1
        })
        return map
    }, [candidates])

    const votingCandidates = useMemo(() => {
        const currentRoomKey = selectedRoomId || room?.id || null
        if (frozenOrderRoomRef.current !== currentRoomKey) {
            frozenOrderRoomRef.current = currentRoomKey
            frozenOrderIdsRef.current = []
        }

        if (candidates.length === 0) return []

        const keyOf = (c: (typeof candidates)[number]) => String(c.id || c.anime_id)

        if (frozenOrderIdsRef.current.length === 0) {
            frozenOrderIdsRef.current = candidates.map(keyOf)
            return candidates
        }

        const byKey = new Map(candidates.map((c) => [keyOf(c), c]))
        const nextOrder: string[] = []
        const ordered: typeof candidates = []

        for (const key of frozenOrderIdsRef.current) {
            const found = byKey.get(key)
            if (found) {
                ordered.push(found)
                nextOrder.push(key)
                byKey.delete(key)
            }
        }

        // Cualquier candidato nuevo postulado durante la sesión se agrega al final sin mover los existentes
        byKey.forEach((cand, key) => {
            ordered.push(cand)
            nextOrder.push(key)
        })

        frozenOrderIdsRef.current = nextOrder
        return ordered
    }, [candidates, selectedRoomId, room?.id])

    const topCandidate = candidates[0] || null

    // Animes activos en maratón grupal
    const activeWatchingAnimes = useMemo(() => {
        return room?.watching_animes?.filter((w) => w.is_active) || []
    }, [room?.watching_animes])

    // Estado binario de la sala: 'Decidiendo' o 'Viendo'
    const isDeciding = useMemo(() => {
        return activeWatchingAnimes.length === 0 || room?.status === 'deciding'
    }, [activeWatchingAnimes.length, room?.status])

    // Ajuste de pestaña automática cuando la sala está en 'Decidiendo'
    useEffect(() => {
        if (room) {
            const active = room.watching_animes?.filter((w) => w.is_active) || []
            if (active.length === 0 || room.status === 'deciding') {
                setRoomTab('votacion')
            }
        }
    }, [room?.id])

    useEffect(() => {
        if (isDeciding && roomTab === 'sesion') {
            setRoomTab('votacion')
        }
    }, [isDeciding, roomTab])

    // Anime en visualización activa dentro de Sesión & Tracker
    const currentWatchingAnime: WatchingAnimeItem | null = useMemo(() => {
        if (activeWatchingAnimes.length === 0) return null
        if (selectedWatchingAnimeId) {
            const found = activeWatchingAnimes.find((w) => w.id === selectedWatchingAnimeId)
            if (found) return found
        }
        if (activeWatchingAnimes.length === 1) {
            return activeWatchingAnimes[0]
        }
        return null
    }, [activeWatchingAnimes, selectedWatchingAnimeId])

    // Participación del usuario actual en el anime en visualización
    const myParticipationCurrent = useMemo(() => {
        if (!currentWatchingAnime?.participations) return null
        return (
            currentWatchingAnime.participations.find(
                (p) =>
                    (p.guest_token && p.guest_token === userToken) ||
                    cleanUserName(p.guest_name).toLowerCase() === userName.toLowerCase()
            ) || null
        )
    }, [currentWatchingAnime, userToken, userName])

    const isParticipatingCurrent = !!myParticipationCurrent?.is_participating
    const myWatchedCurrent = myParticipationCurrent?.episodes_watched ?? 0
    const groupTargetCurrent = currentWatchingAnime?.current_episode || 1
    const totalEpisodesCurrent = currentWatchingAnime?.episodes_total || currentWatchingAnime?.anime?.episodes || 24

    // Acciones de Maratón y Tracker
    const handleJoinAnime = async (watchingAnimeId?: string, animeId?: number) => {
        if (!room) return
        setIsJoiningAnime(true)
        setParticipationFeedback(null)
        try {
            const updated = await joinWatchingAnimeApi(room.id, {
                watching_anime_id: watchingAnimeId,
                anime_id: animeId,
                guest_token: userToken,
                guest_name: userName,
            })
            setRoom(updated)
            queryClient.invalidateQueries({ queryKey: ['my-list'] })
            queryClient.invalidateQueries({ queryKey: ['agenda'] })
            setParticipationFeedback('✓ ¡Te has sumado a la maratón! El anime se agregó a tu lista personal en "Viendo".')
            setTimeout(() => setParticipationFeedback(null), 4000)
        } catch (e: any) {
            setParticipationFeedback(`❌ Error: ${e.message || 'No se pudo unir a la maratón'}`)
            setTimeout(() => setParticipationFeedback(null), 4000)
        } finally {
            setIsJoiningAnime(false)
        }
    }

    const handleUpdateAnimeProgress = async (watchingAnimeId: string, episodesWatched: number) => {
        if (!room) return
        try {
            const updated = await updateAnimeProgressApi(room.id, {
                watching_anime_id: watchingAnimeId,
                episodes_watched: episodesWatched,
                guest_token: userToken,
                guest_name: userName,
            })
            setRoom(updated)
            queryClient.invalidateQueries({ queryKey: ['my-list'] })
            queryClient.invalidateQueries({ queryKey: ['agenda'] })
        } catch (e: any) {
            console.error('Error al actualizar avance:', e)
        }
    }

    const handleSetAnimeTarget = async (watchingAnimeId: string, episode: number) => {
        if (!room) return
        try {
            const updated = await setAnimeTargetApi(room.id, {
                watching_anime_id: watchingAnimeId,
                episode,
                guest_token: userToken,
            })
            setRoom(updated)
        } catch (e: any) {
            console.error('Error al actualizar meta:', e)
        }
    }

    const handleToggleWatchingAnime = async (animeId: number) => {
        if (!room) return
        try {
            const updated = await selectWinningAnimeApi(room.id, animeId, 'toggle', userToken)
            setRoom(updated)
            queryClient.invalidateQueries({ queryKey: ['my-list'] })
            queryClient.invalidateQueries({ queryKey: ['agenda'] })
            const active = updated.watching_animes?.filter((w) => w.is_active) || []
            if (active.length > 0) {
                setRoomTab('sesion')
                if (active.length === 1) {
                    setSelectedWatchingAnimeId(active[0].id)
                } else {
                    setSelectedWatchingAnimeId(null)
                }
            }
        } catch (e: any) {
            alert(e.message || 'No se pudo actualizar el anime de maratón')
        }
    }

    // Miembros de la sala ordenados y deduplicados
    const roomMembers = useMemo(() => {
        if (!room?.members) return []
        const seen = new Set<string>()
        const list = [...room.members]
            .sort((a, b) => (a.role === 'owner' ? -1 : b.role === 'owner' ? 1 : 0))
            .filter((m) => {
                const key = cleanUserName(m.guest_name).toLowerCase().trim()
                if (seen.has(key)) return false
                seen.add(key)
                return true
            })
        return list.map((m) => ({
            ...m,
            cleanName: cleanUserName(m.guest_name),
        }))
    }, [room?.members])

    const totalMembers = roomMembers.length || 1

    const quorumPct = useMemo(() => {
        if (!room?.members?.length || !candidates.length) return 0
        const totalExpected = room.members.length * candidates.length
        let totalVotes = 0
        candidates.forEach((c) => {
            totalVotes += c.votes?.length || 0
        })
        return Math.min(100, Math.round((totalVotes / Math.max(1, totalExpected)) * 100))
    }, [room?.members, candidates])

    const handleFinishVoting = () => {
        if (!topCandidate) return
        const topTitle = topCandidate.title || (topCandidate as any).anime?.title || 'el anime ganador'
        const msg =
            quorumPct < 100
                ? `El quórum actual es del ${quorumPct}% (aún faltan votos). ¿Terminar la votación y pasar a tracking con "${topTitle}"? Quienes no votaron podrán acceder al anime elegido y sumarse luego.`
                : `¿Terminar la votación y pasar a tracking con "${topTitle}"?`
        if (!window.confirm(msg)) return
        handleToggleWatchingAnime(topCandidate.anime_id)
    }

    const groupTarget = currentWatchingAnime?.current_episode || room?.current_episode || 1
    const totalEpisodes = currentWatchingAnime?.episodes_total || totalEpisodesCurrent || 24

    // Miembros que faltan por ponerse al día en el anime activo
    const currentAnimeCatchup = useMemo(() => {
        if (!currentWatchingAnime?.participations) return []
        return currentWatchingAnime.participations
            .filter((p) => p.is_participating && p.episodes_watched < groupTargetCurrent)
            .map((p) => ({
                ...p,
                cleanName: cleanUserName(p.guest_name),
                behind: groupTargetCurrent - p.episodes_watched,
            }))
    }, [currentWatchingAnime, groupTargetCurrent])

    // ==============================================================
    // VISTA 1: DASHBOARD / LOBBY (CUANDO NO HAY SALA SELECCIONADA)
    // ==============================================================
    if (!selectedRoomId) {
        return (
            <div
                className="wp-root py-4 px-3 px-md-5"
                style={{ '--wp-acento': acento, '--ml-acento': acento } as React.CSSProperties}
            >
                <div className="container" style={{ maxWidth: '1200px' }}>
                    <header className="wp-lobby-header">
                        <div>
                            <span className="ml-eyebrow">COORDINACIÓN GRUPAL · WATCH PARTY</span>
                            <h1 className="ml-titulo mt-1 mb-2">Listas Grupales</h1>
                            <p className="ml-sub mb-0" style={{ maxWidth: '640px' }}>
                                Organiza qué ver con tus amigos. Postulen candidatos, comparen notas por usuario en tiempo real y sigan la maratón juntos sin discusiones.
                            </p>
                        </div>
                        <button
                            type="button"
                            onClick={() => setShowCreateModal(true)}
                            className="ml-btn ml-btn-acento d-flex align-items-center gap-2"
                        >
                            <Plus size={16} />
                            <span>Crear Lista Grupal</span>
                        </button>
                    </header>

                    {/* Barra de Búsqueda / Código */}
                    <form onSubmit={handleSearchOrJoinByCode} className="wp-join-bar">
                        <div className="d-flex align-items-center gap-2.5 flex-grow-1 px-3">
                            <Search size={16} style={{ color: 'var(--wp-text-dim)' }} />
                            <input
                                type="text"
                                className="bg-transparent border-0 text-white w-100"
                                style={{ outline: 'none', fontSize: '0.9rem' }}
                                placeholder="Buscar o unirte mediante código de sala (ej: 83B80802)..."
                                value={searchCodeInput}
                                onChange={(e) => setSearchCodeInput(e.target.value.toUpperCase())}
                                maxLength={16}
                            />
                        </div>
                        <button
                            type="submit"
                            className="ml-btn ml-btn-acento text-nowrap d-flex align-items-center gap-2"
                            disabled={!searchCodeInput.trim() || isSearchingCode}
                        >
                            {isSearchingCode ? (
                                <Loader2 size={15} style={{ animation: 'spin 1s linear infinite' }} />
                            ) : (
                                <Search size={15} />
                            )}
                            <span>Unirse a la Lista</span>
                        </button>
                    </form>
                    {searchCodeError && (
                        <div className="small text-danger mb-3 d-flex align-items-center gap-2 px-1">
                            <ShieldAlert size={14} />
                            <span>{searchCodeError}</span>
                        </div>
                    )}

                    {/* Grilla de Salas */}
                    {isLoadingRooms ? (
                        <div className="text-center py-5">
                            <Loader2 size={30} className="text-secondary mb-2" style={{ animation: 'spin 1s linear infinite' }} />
                            <p className="small text-secondary">Cargando tus listas grupales...</p>
                        </div>
                    ) : roomsList.length === 0 ? (
                        <div
                            className="text-center py-5 p-4 rounded-4"
                            style={{
                                background: 'var(--wp-surface)',
                                border: '1px dashed var(--wp-border)',
                                borderRadius: 'var(--wp-radio-lg)',
                            }}
                        >
                            <Users size={40} className="mb-3 text-secondary opacity-50" />
                            <h3 className="h6 fw-bold text-white mb-2">No tienes listas grupales activas</h3>
                            <p className="small mb-4 text-secondary" style={{ maxWidth: '440px', margin: '0 auto' }}>
                                Crea un grupo para que todos voten animes y sintonicen sus maratones semanales sin discusiones.
                            </p>
                            <button
                                type="button"
                                onClick={() => setShowCreateModal(true)}
                                className="ml-btn ml-btn-acento d-flex align-items-center gap-2 mx-auto"
                            >
                                <Plus size={16} />
                                <span>Crear mi primera lista</span>
                            </button>
                        </div>
                    ) : (
                        <div className="wp-rooms-grid">
                            {roomsList.map((r) => {
                                const isRoomWatching =
                                    r.status === 'watching' ||
                                    (r.watching_animes && r.watching_animes.some((w) => w.is_active))
                                const statusLabel = isRoomWatching ? 'Viendo' : 'Decidiendo'

                                return (
                                    <div key={r.id} className="wp-room-card">
                                        <div>
                                            <div className="wp-room-card-header">
                                                <span
                                                    className={`wp-pill-badge ${isRoomWatching ? 'is-live' : ''} wp-status-badge`}
                                                    style={{
                                                        background: isRoomWatching ? 'rgba(52, 211, 153, 0.12)' : 'rgba(234, 179, 8, 0.12)',
                                                        color: isRoomWatching ? '#34d399' : '#facc15',
                                                        borderColor: isRoomWatching ? 'rgba(52, 211, 153, 0.3)' : 'rgba(234, 179, 8, 0.3)',
                                                    }}
                                                >
                                                    <Radio size={10} className="wp-status-icon" />
                                                    <span>{statusLabel}</span>
                                                </span>
                                                <span className="small text-secondary d-flex align-items-center gap-1.5">
                                                    <Users size={12} />
                                                    <span>{r.members?.length || r.members_count || 1} amigos</span>
                                                </span>
                                            </div>

                                            <h3 className="wp-room-card-title">{r.name}</h3>
                                            <p className="small text-secondary mb-3 text-truncate" style={{ fontSize: '0.85rem' }}>
                                                {r.description || 'Grupo para maratón y coordinación de anime.'}
                                            </p>
                                        </div>

                                        <div>
                                            <div
                                                className="d-flex justify-content-between align-items-center mb-3 pt-2.5 border-top"
                                                style={{ borderColor: 'var(--wp-border)' }}
                                            >
                                                <span className="small font-mono text-white fw-bold" style={{ letterSpacing: '0.05em' }}>
                                                    CÓDIGO: {r.invite_code}
                                                </span>
                                                <button
                                                    type="button"
                                                    onClick={(e) => handleCopy(r.invite_code, e)}
                                                    className="ml-btn ml-btn-fantasma ml-btn-sm d-flex align-items-center gap-1.5"
                                                    style={{ fontSize: '0.75rem' }}
                                                >
                                                    {copiedCode === r.invite_code ? <Check size={12} className="text-success" /> : <Share2 size={12} />}
                                                    <span>{copiedCode === r.invite_code ? 'Copiado' : 'Copiar enlace'}</span>
                                                </button>
                                            </div>

                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setSelectedRoomId(r.id)
                                                    navigate(`/sala/${r.invite_code}`)
                                                }}
                                                className="ml-btn ml-btn-acento w-100 justify-content-center d-flex align-items-center gap-2"
                                            >
                                                <span>Entrar a la Sala</span>
                                                <span>→</span>
                                            </button>
                                        </div>
                                    </div>
                                )
                            })}
                        </div>
                    )}
                </div>

                {/* Modal Crear Sala */}
                <Dialogo
                    abierto={showCreateModal}
                    onCerrar={() => setShowCreateModal(false)}
                    etiqueta="Crear Nueva Lista Grupal"
                    ancho={480}
                >
                    <form onSubmit={handleCreateRoom} className="p-4 d-flex flex-column gap-3.5">
                        <div>
                            <h3 className="h6 fw-bold text-white mb-1">Crear Nueva Lista Grupal</h3>
                            <p className="small text-secondary mb-0">
                                Una sala privada donde tus amigos pueden sugerir animes y votarlos en tiempo real.
                            </p>
                        </div>

                        <div>
                            <label className="form-label small fw-semibold text-white mb-1">Nombre del Grupo / Maratón</label>
                            <input
                                type="text"
                                placeholder="Ej: Anime de los Viernes 🍿"
                                value={newRoomName}
                                onChange={(e) => setNewRoomName(e.target.value)}
                                className="form-control text-white"
                                style={{ background: 'var(--wp-surface-2)', border: '1px solid var(--wp-border)', borderRadius: '12px' }}
                                required
                            />
                        </div>

                        <div>
                            <label className="form-label small fw-semibold text-white mb-1">Objetivo o Notas (Opcional)</label>
                            <textarea
                                rows={2}
                                placeholder="Ej: Buscamos un Shonen o Seinen de 12 a 24 episodios."
                                value={newRoomDesc}
                                onChange={(e) => setNewRoomDesc(e.target.value)}
                                className="form-control text-white"
                                style={{ background: 'var(--wp-surface-2)', border: '1px solid var(--wp-border)', borderRadius: '12px' }}
                            />
                        </div>

                        <div className="d-flex justify-content-end gap-2 pt-2 border-top" style={{ borderColor: 'var(--wp-border)' }}>
                            <button
                                type="button"
                                className="ml-btn ml-btn-fantasma ml-btn-sm"
                                onClick={() => setShowCreateModal(false)}
                            >
                                Cancelar
                            </button>
                            <button type="submit" className="ml-btn ml-btn-acento ml-btn-sm">
                                Crear Lista
                            </button>
                        </div>
                    </form>
                </Dialogo>
            </div>
        )
    }

    // ==============================================================
    // VISTA 2: SALA FIT Y FLUIDA (SIN SCROLL DOBLE + SUB-VISTAS)
    // ==============================================================
    return (
        <div
            className="wp-root px-3 px-md-4 py-3"
            style={{ '--wp-acento': acento, '--ml-acento': acento } as React.CSSProperties}
        >
            <div className="wp-viewport-room">
                {/* 1. Cabecera Principal Limpia: Volver a Listas + Nombre en grande */}
                <header className="wp-room-header">
                    <div className="wp-room-header-left">
                        <button
                            type="button"
                            onClick={() => {
                                setSelectedRoomId(null)
                                navigate('/listas')
                            }}
                            className="ml-btn ml-btn-fantasma ml-btn-sm d-flex align-items-center gap-1.5"
                            title="Volver a listas"
                        >
                            <ChevronLeft size={16} />
                            <span>Listas</span>
                        </button>

                        <h1 className="wp-room-title">{room?.name || 'Lista Grupal'}</h1>
                    </div>

                    <div className="wp-room-header-actions">
                        {isOwner && user && (
                            <button
                                type="button"
                                onClick={handleOpenInviteFriendsModal}
                                className="ml-btn ml-btn-sm d-flex align-items-center gap-1.5"
                                style={{
                                    borderColor: 'color-mix(in srgb, var(--wp-accent, #a78bfa) 45%, transparent)',
                                    background: 'color-mix(in srgb, var(--wp-accent, #a78bfa) 14%, transparent)',
                                    color: '#ffffff',
                                }}
                                title="Invitar amigos de Animigos a esta lista grupal (Solo Creador)"
                            >
                                <UserPlus size={13} />
                                <span>Invitar Amigos</span>
                            </button>
                        )}

                        {isOwner && (
                            <button
                                type="button"
                                onClick={() => {
                                    setSettingsTab('criterios')
                                    setShowSettingsModal(true)
                                }}
                                className="ml-btn ml-btn-sm d-flex align-items-center gap-1.5"
                                title="Ajustes de la Sala Grupal (Solo Creador)"
                            >
                                <Settings size={13} />
                                <span>Ajustes</span>
                            </button>
                        )}

                        <button
                            type="button"
                            onClick={() => handleCopy(room?.invite_code || '')}
                            className="ml-btn ml-btn-sm d-flex align-items-center gap-1.5"
                            title="Copiar enlace de invitación"
                        >
                            <Share2 size={13} />
                            <span>{copiedCode === room?.invite_code ? 'Copiado' : room?.invite_code || 'Invitar'}</span>
                        </button>

                        <button
                            type="button"
                            onClick={() => {
                                setSelectedRoomId(null)
                                navigate('/listas')
                            }}
                            className="ml-btn ml-btn-fantasma ml-btn-sm text-danger"
                            title="Salir de la sala"
                        >
                            <LogOut size={13} />
                        </button>
                    </div>
                </header>

                {/* 2. Cinta de KPIs interactivos: Animigos · Fase · Quórum % · Favorito actual */}
                <div className="wp-kpi-strip" role="region" aria-label="Resumen de la lista grupal">
                    <button
                        type="button"
                        onClick={() => setActiveKpiModal('animigos')}
                        className="wp-kpi-pill"
                        title="Ver todos los animigos de la lista, perfiles y solicitudes de amistad"
                    >
                        <Users size={14} />
                        <strong>{totalMembers} {totalMembers === 1 ? 'animigo' : 'animigos'}</strong>
                    </button>

                    <div className="wp-kpi-divider" />

                    <button
                        type="button"
                        onClick={() => setActiveKpiModal('fase')}
                        className={`wp-kpi-pill ${isDeciding ? '' : 'is-success'}`}
                        title="Ver diagrama del ciclo de votación y tracking"
                    >
                        <Tv size={14} style={{ color: isDeciding ? '#facc15' : '#34d399' }} />
                        <span>Fase:</span>
                        <strong style={{ color: isDeciding ? '#facc15' : '#34d399' }}>
                            {isDeciding ? 'Decidiendo' : 'Viendo'}
                        </strong>
                    </button>

                    <div className="wp-kpi-divider" />

                    <button
                        type="button"
                        onClick={() => setActiveKpiModal('quorum')}
                        className="wp-kpi-pill is-success"
                        title="Ver gráfico de participación y desglose de votos"
                    >
                        <Sparkles size={14} />
                        <span>Quórum:</span>
                        <strong>{quorumPct}%</strong>
                    </button>

                    <div className="wp-kpi-divider" />

                    <button
                        type="button"
                        onClick={() => setActiveKpiModal('favorito')}
                        className="wp-kpi-pill is-gold"
                        title="Ver por qué es el favorito según el Algoritmo de Felicidad"
                    >
                        <Trophy size={14} />
                        <span>Favorito:</span>
                        <strong>{topCandidate ? topCandidate.title : 'Por definir'}</strong>
                    </button>
                </div>

                {/* Feedback Toast flotante (sin desplazar el layout ni el gráfico) */}
                {voteFeedback && (
                    <div
                        className="py-2 px-3.5 rounded-pill small fw-bold"
                        style={{
                            position: 'fixed',
                            bottom: '24px',
                            right: '24px',
                            zIndex: 1090,
                            pointerEvents: 'none',
                            background: 'rgba(14, 18, 26, 0.94)',
                            color: '#6ee7b7',
                            border: '1px solid rgba(52, 211, 153, 0.42)',
                            boxShadow: '0 10px 28px rgba(0, 0, 0, 0.55)',
                            backdropFilter: 'blur(8px)',
                            animation: 'wp-fade-in 0.18s ease-out',
                        }}
                    >
                        {voteFeedback}
                    </div>
                )}

                {/* 3. Barra de Sub-vistas (Redondeadas y Cómodas) */}
                <div className="wp-subview-nav">
                    <div className="wp-tabs">
                        <button
                            type="button"
                            className={`wp-tab ${roomTab === 'sesion' ? 'active' : ''} ${isDeciding ? 'is-disabled' : ''}`}
                            aria-selected={roomTab === 'sesion'}
                            onClick={() => {
                                if (isDeciding) return
                                setRoomTab('sesion')
                            }}
                            title={
                                isDeciding
                                    ? 'Se habilitará al elegir un anime para ver en grupo (Fase Decidiendo)'
                                    : 'Sesión & Tracker'
                            }
                        >
                            {isDeciding ? <Lock size={13} className="text-secondary" /> : <Target size={14} />}
                            <span>Sesión & Tracker</span>
                            {isDeciding ? (
                                <span className="wp-tab-badge" style={{ background: 'rgba(255,255,255,0.08)', color: 'var(--wp-text-dim)' }}>
                                    Bloqueado
                                </span>
                            ) : activeWatchingAnimes.length > 1 ? (
                                <span className="wp-tab-badge">{activeWatchingAnimes.length}</span>
                            ) : null}
                        </button>

                        <button
                            type="button"
                            className={`wp-tab ${roomTab === 'votacion' ? 'active' : ''}`}
                            aria-selected={roomTab === 'votacion'}
                            onClick={() => setRoomTab('votacion')}
                        >
                            <List size={14} />
                            <span>Votación de Animes</span>
                            <span className="wp-tab-badge">{candidates.length}</span>
                        </button>

                        <button
                            type="button"
                            className={`wp-tab ${roomTab === 'analisis' ? 'active' : ''}`}
                            aria-selected={roomTab === 'analisis'}
                            onClick={() => setRoomTab('analisis')}
                        >
                            <BarChart3 size={14} />
                            <span>Matriz de Decisión</span>
                        </button>

                        <button
                            type="button"
                            className={`wp-tab ${roomTab === 'chat' ? 'active' : ''}`}
                            aria-selected={roomTab === 'chat'}
                            onClick={() => setRoomTab('chat')}
                        >
                            <MessageSquare size={14} />
                            <span>Chat en Vivo</span>
                            {chatMessages.length > 0 && (
                                <span className="wp-tab-badge">{chatMessages.length}</span>
                            )}
                        </button>
                    </div>

                    {roomTab === 'sesion' && (
                        <div className="d-flex align-items-center gap-2">
                            <button
                                type="button"
                                onClick={() => setShowScheduleModal(true)}
                                className="ml-btn ml-btn-sm d-flex align-items-center gap-1.5"
                            >
                                <Calendar size={13} />
                                <span>Agendar Sesión</span>
                            </button>
                        </div>
                    )}
                </div>

                {/* 4. Panel de Sub-vista Activa */}
                <div className="wp-subview-pane">
                    {/* ==============================================================
                        SUB-VISTA 1: SESIÓN & TRACKER (LÍNEA DE TIEMPO CON HITOS)
                       ============================================================== */}
                    {/* CASO A: Sala en estado Decidiendo (Sesión & Tracker Bloqueado) */}
                    {roomTab === 'sesion' && isDeciding && (
                        <div className="wp-tracker-unified-card">
                            <div
                                className="p-5 text-center rounded-4"
                                style={{
                                    background: 'var(--wp-surface-2)',
                                    border: '1px dashed var(--wp-border)',
                                    borderRadius: 'var(--wp-radio-lg)',
                                }}
                            >
                                <Lock size={36} className="text-secondary opacity-50 mb-3 mx-auto" />
                                <h3 className="h6 fw-bold text-white mb-2">Fase de Decisión: Sesión & Tracker bloqueado</h3>
                                <p className="small text-secondary mb-4 mx-auto" style={{ maxWidth: '520px' }}>
                                    Esta sala grupal se encuentra en estado <strong>Decidiendo</strong>. Cuando el dueño de la sala seleccione al menos un anime ganador en la pestaña de votación, la sala pasará al estado <strong>Viendo</strong> y se habilitará el tracker y la línea de tiempo de episodios.
                                </p>
                                <button
                                    type="button"
                                    onClick={() => setRoomTab('votacion')}
                                    className="ml-btn ml-btn-acento d-flex align-items-center gap-2 mx-auto"
                                >
                                    <List size={15} />
                                    <span>Ir a Votación de Animes →</span>
                                </button>
                            </div>
                        </div>
                    )}

                    {/* CASO B: Sala en Viendo con Múltiples Animes (Menú Selector de Anime) */}
                    {roomTab === 'sesion' && !isDeciding && activeWatchingAnimes.length > 1 && !selectedWatchingAnimeId && (
                        <div className="wp-tracker-unified-card">
                            <div className="d-flex align-items-center justify-content-between flex-wrap gap-2 mb-3">
                                <div>
                                    <div className="d-flex align-items-center gap-2 mb-1">
                                        <span className="small text-secondary fw-semibold text-uppercase" style={{ fontSize: '0.72rem', letterSpacing: '0.04em' }}>
                                            Maratones Activas en Simultáneo
                                        </span>
                                        <span className="wp-pill-badge is-live" style={{ fontSize: '0.7rem' }}>
                                            <Tv size={11} />
                                            <span>{activeWatchingAnimes.length} animes en grupo</span>
                                        </span>
                                    </div>
                                    <h2 className="h5 fw-bold text-white mb-0.5">Elige qué anime deseas seguir</h2>
                                    <p className="small text-secondary mb-0">
                                        Selecciona un anime para ver su línea de tiempo, sincronizar tus episodios o participar en la maratón.
                                    </p>
                                </div>
                            </div>

                            {/* Toast feedback de participación */}
                            {participationFeedback && (
                                <div
                                    className="p-2.5 mb-3 rounded-3 text-center small fw-semibold"
                                    style={{
                                        background: 'rgba(52, 211, 153, 0.15)',
                                        color: '#34d399',
                                        border: '1px solid rgba(52, 211, 153, 0.3)',
                                    }}
                                >
                                    {participationFeedback}
                                </div>
                            )}

                            {/* Grilla de Animes en Maratón */}
                            <div className="wp-watching-animes-grid">
                                {activeWatchingAnimes.map((wItem) => {
                                    const anime = wItem.anime
                                    const myPart = wItem.participations?.find(
                                        (p) =>
                                            (p.guest_token && p.guest_token === userToken) ||
                                            cleanUserName(p.guest_name).toLowerCase() === userName.toLowerCase()
                                    )
                                    const isPart = !!myPart?.is_participating
                                    const myEps = myPart?.episodes_watched ?? 0
                                    const totalEps = wItem.episodes_total || anime.episodes || 24

                                    return (
                                        <div key={wItem.id} className="wp-watching-anime-card">
                                            <img
                                                src={anime.image_url}
                                                alt={anime.title}
                                                className="wp-watching-card-poster"
                                            />
                                            <div className="wp-watching-card-content">
                                                <div className="d-flex align-items-center justify-content-between gap-2 mb-1">
                                                    <span className="wp-pill-badge" style={{ fontSize: '0.68rem', padding: '0.15rem 0.5rem' }}>
                                                        <Tv size={10} />
                                                        <span>Meta: Cap {wItem.current_episode} de {totalEps}</span>
                                                    </span>
                                                    <span className="small text-secondary d-flex align-items-center gap-1 font-mono" style={{ fontSize: '0.72rem' }}>
                                                        <Users size={11} />
                                                        <span>{wItem.participants_count || wItem.participations?.filter((p) => p.is_participating).length || 0} amigos</span>
                                                    </span>
                                                </div>

                                                <h3 className="wp-watching-card-title" title={anime.title}>
                                                    {anime.title}
                                                </h3>

                                                <div className="d-flex align-items-center gap-2 small text-secondary font-mono mb-3" style={{ fontSize: '0.75rem' }}>
                                                    <span className="text-warning d-flex align-items-center gap-0.5">
                                                        <Star size={11} /> {anime.score || '8.5'}
                                                    </span>
                                                    <span>·</span>
                                                    <span>{totalEps} eps</span>
                                                    <span>·</span>
                                                    {isPart ? (
                                                        <span className="text-success fw-semibold">
                                                            ✓ Viendo (Cap {myEps})
                                                        </span>
                                                    ) : (
                                                        <span className="text-secondary">Sin participar</span>
                                                    )}
                                                </div>

                                                <div className="d-flex align-items-center gap-2 mt-auto">
                                                    {!isPart && (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleJoinAnime(wItem.id, anime.mal_id)}
                                                            disabled={isJoiningAnime}
                                                            className="ml-btn ml-btn-acento ml-btn-sm d-flex align-items-center gap-1.5 flex-grow-1 justify-content-center"
                                                            title="Unirse a la maratón y agregar a 'Mi Lista' en Viendo"
                                                        >
                                                            <Plus size={13} />
                                                            <span>Participar</span>
                                                        </button>
                                                    )}
                                                    <button
                                                        type="button"
                                                        onClick={() => setSelectedWatchingAnimeId(wItem.id)}
                                                        className={`ml-btn ${isPart ? 'ml-btn-acento' : 'ml-btn-fantasma'} ml-btn-sm d-flex align-items-center gap-1.5 ${isPart ? 'w-100' : ''} justify-content-center`}
                                                    >
                                                        <span>Abrir Tracker</span>
                                                        <span>→</span>
                                                    </button>
                                                </div>
                                            </div>
                                        </div>
                                    )
                                })}
                            </div>
                        </div>
                    )}

                    {/* CASO C: Sala en Viendo con Tracker Específico Seleccionado */}
                    {roomTab === 'sesion' && !isDeciding && currentWatchingAnime && (
                        <div className="wp-tracker-unified-card">
                            {/* Si hay múltiples animes viendo, botón para regresar al selector */}
                            {activeWatchingAnimes.length > 1 && (
                                <div className="mb-2">
                                    <button
                                        type="button"
                                        onClick={() => setSelectedWatchingAnimeId(null)}
                                        className="ml-btn ml-btn-fantasma ml-btn-sm d-flex align-items-center gap-1.5"
                                        style={{ fontSize: '0.78rem' }}
                                    >
                                        <ChevronLeft size={14} />
                                        <span>← Ver todos los animes en maratón ({activeWatchingAnimes.length})</span>
                                    </button>
                                </div>
                            )}

                            {/* Banner de Invitación a Sumarse (para quienes no votaron o aún no participan) */}
                            {!isParticipatingCurrent && (
                                <div
                                    className="p-3 mb-3 rounded-3 d-flex align-items-center justify-content-between flex-wrap gap-2"
                                    style={{
                                        background: 'rgba(234, 179, 8, 0.1)',
                                        border: '1px solid rgba(234, 179, 8, 0.25)',
                                    }}
                                >
                                    <div className="d-flex align-items-center gap-2">
                                        <Sparkles size={16} className="text-warning flex-shrink-0" />
                                        <span className="small text-white">
                                            <strong>Este anime fue elegido por el grupo.</strong> ¿Quieres sumarte al tracking? Al aceptar sincronizarás tus capítulos y se añadirá a tu lista personal en <em>"Viendo"</em>.
                                        </span>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => handleJoinAnime(currentWatchingAnime.id, currentWatchingAnime.anime.mal_id)}
                                        disabled={isJoiningAnime}
                                        className="ml-btn ml-btn-acento ml-btn-sm d-flex align-items-center gap-1.5"
                                    >
                                        <Check size={14} />
                                        <span>Sumarme a este anime</span>
                                    </button>
                                </div>
                            )}

                            {/* Toast feedback de participación */}
                            {participationFeedback && (
                                <div
                                    className="p-2.5 mb-3 rounded-3 text-center small fw-semibold"
                                    style={{
                                        background: 'rgba(52, 211, 153, 0.15)',
                                        color: '#34d399',
                                        border: '1px solid rgba(52, 211, 153, 0.3)',
                                    }}
                                >
                                    {participationFeedback}
                                </div>
                            )}

                            {/* Hero Banner del Anime en Maratón */}
                            <div className="wp-marathon-header-banner">
                                <img
                                    src={currentWatchingAnime.anime.image_url}
                                    alt={currentWatchingAnime.anime.title}
                                    className="wp-marathon-poster-thumb"
                                />
                                <div className="wp-marathon-meta-block">
                                    <div className="d-flex align-items-center gap-2 mb-1">
                                        <span className="small text-secondary fw-semibold text-uppercase" style={{ fontSize: '0.72rem', letterSpacing: '0.04em' }}>
                                            Anime en Maratón Grupal
                                        </span>
                                        <span className="wp-pill-badge is-live" style={{ fontSize: '0.7rem' }}>
                                            <Tv size={11} />
                                            <span>Meta actual: Cap {groupTargetCurrent} de {totalEpisodesCurrent}</span>
                                        </span>
                                        {isParticipatingCurrent && (
                                            <span className="wp-pill-badge" style={{ fontSize: '0.7rem', color: '#34d399', borderColor: 'rgba(52, 211, 153, 0.3)' }}>
                                                <Check size={10} />
                                                <span>Participando (Cap {myWatchedCurrent})</span>
                                            </span>
                                        )}
                                    </div>
                                    <h2 className="h5 fw-bold text-white mb-1">{currentWatchingAnime.anime.title}</h2>
                                    <div className="d-flex align-items-center gap-3 text-secondary small font-mono">
                                        <span className="d-flex align-items-center gap-1 text-warning">
                                            <Star size={13} /> {currentWatchingAnime.anime.score || '8.5'}
                                        </span>
                                        <span>·</span>
                                        <span>{totalEpisodesCurrent} capítulos estimados</span>
                                        {airingEpisodesAvailable !== null && (
                                            <>
                                                <span>·</span>
                                                <span className="text-info">🟢 En emisión: {airingEpisodesAvailable} emitidos</span>
                                            </>
                                        )}
                                    </div>
                                </div>

                                {/* Acciones de progreso y meta */}
                                <div className="wp-marathon-controls ms-auto">
                                    {isParticipatingCurrent ? (
                                        <button
                                            type="button"
                                            onClick={() => handleUpdateAnimeProgress(currentWatchingAnime.id, myWatchedCurrent + 1)}
                                            disabled={myWatchedCurrent >= totalEpisodesCurrent}
                                            className="wp-btn-catchup d-flex align-items-center gap-1.5"
                                        >
                                            <Plus size={15} />
                                            <span>¡Vi el Cap {myWatchedCurrent + 1}!</span>
                                        </button>
                                    ) : (
                                        <button
                                            type="button"
                                            onClick={() => handleJoinAnime(currentWatchingAnime.id, currentWatchingAnime.anime.mal_id)}
                                            disabled={isJoiningAnime}
                                            className="wp-btn-catchup d-flex align-items-center gap-1.5"
                                        >
                                            <Plus size={15} />
                                            <span>Participar</span>
                                        </button>
                                    )}

                                    {isOwner && (
                                        <button
                                            type="button"
                                            onClick={() => handleSetAnimeTarget(currentWatchingAnime.id, groupTargetCurrent + 1)}
                                            className="ml-btn ml-btn-sm d-flex align-items-center gap-1.5"
                                            title="Avanzar la meta de maratón del grupo al siguiente episodio"
                                        >
                                            <span>Avanzar Meta (+1)</span>
                                        </button>
                                    )}
                                </div>
                            </div>

                            {/* Línea de Tiempo Dinámica de Capítulos según el anime */}
                            <div className="wp-timeline-box">
                                <div className="wp-timeline-header">
                                    <div className="d-flex align-items-center gap-2">
                                        <Layers size={16} style={{ color: 'var(--wp-acento)' }} />
                                        <span className="fw-bold text-white small">Línea de Tiempo de Capítulos ({totalEpisodesCurrent} eps)</span>
                                        <span className="small text-secondary font-mono">
                                            (Haz click en un capítulo para sincronizar tu avance)
                                        </span>
                                    </div>

                                    <div className="d-flex align-items-center gap-2">
                                        <button
                                            type="button"
                                            onClick={() => {
                                                const next = (airingEpisodesAvailable ?? totalEpisodesCurrent) + 1
                                                setAiringEpisodesAvailable(next)
                                            }}
                                            className="ml-btn ml-btn-fantasma ml-btn-sm d-flex align-items-center gap-1"
                                            title="Si la serie está en emisión, agrega el capítulo estrenado esta semana"
                                        >
                                            <Plus size={12} />
                                            <span>+ Sumar capítulo emitido</span>
                                        </button>
                                    </div>
                                </div>

                                {/* Pista Horizontal de Hitos con Avatares */}
                                <div className="wp-timeline-scroll">
                                    <div className="wp-timeline-track">
                                        {/* Barra conectora con progreso visual */}
                                        <div className="wp-timeline-line">
                                            <div
                                                className="wp-timeline-line-progress"
                                                style={{
                                                    width: `${Math.min(100, (Math.max(groupTargetCurrent, myWatchedCurrent) / Math.max(1, totalEpisodesCurrent)) * 100)}%`,
                                                }}
                                            />
                                        </div>

                                        {/* Hito Cap 0 / Inicio */}
                                        <div
                                            className="wp-timeline-milestone"
                                            onClick={() => handleUpdateAnimeProgress(currentWatchingAnime.id, 0)}
                                            title="Punto de partida (Capítulo 0)"
                                        >
                                            {/* Participantes en 0 */}
                                            {currentWatchingAnime.participations?.filter((p) => p.is_participating && p.episodes_watched === 0).length > 0 && (
                                                <div className="wp-milestone-users-stack">
                                                    {currentWatchingAnime.participations
                                                        .filter((p) => p.is_participating && p.episodes_watched === 0)
                                                        .map((p) => {
                                                            const cleanName = cleanUserName(p.guest_name)
                                                            const isMine = cleanName === userName || (userToken && p.guest_token === userToken)
                                                            return (
                                                                <div
                                                                    key={p.id}
                                                                    className={`wp-milestone-user-pin ${isMine ? 'is-mine' : ''}`}
                                                                    title={`${cleanName} (Inicio / 0 eps)`}
                                                                >
                                                                    {cleanName.slice(0, 2).toUpperCase()}
                                                                </div>
                                                            )
                                                        })}
                                                </div>
                                            )}
                                            <div className={`wp-milestone-node ${myWatchedCurrent >= 0 ? 'is-watched' : ''}`}>
                                                0
                                            </div>
                                            <span className="wp-milestone-label">Inicio</span>
                                        </div>

                                        {/* Hitos dinámicos para cada capítulo disponible de este anime */}
                                        {Array.from({ length: totalEpisodesCurrent }, (_, i) => i + 1).map((ep) => {
                                            const isWatchedByMe = myWatchedCurrent >= ep
                                            const isTarget = groupTargetCurrent === ep
                                            const isFuture = ep > (airingEpisodesAvailable ?? totalEpisodesCurrent)

                                            // Participantes posicionados exactamente en este capítulo
                                            const usersAtThisEp =
                                                currentWatchingAnime.participations?.filter(
                                                    (p) => p.is_participating && p.episodes_watched === ep
                                                ) || []

                                            return (
                                                <div
                                                    key={ep}
                                                    className={`wp-timeline-milestone ${isTarget ? 'is-active' : ''}`}
                                                    onClick={() => !isFuture && handleUpdateAnimeProgress(currentWatchingAnime.id, ep)}
                                                    title={`Capítulo ${ep}${isTarget ? ' (Meta actual del grupo)' : ''}`}
                                                >
                                                    {usersAtThisEp.length > 0 && (
                                                        <div className="wp-milestone-users-stack">
                                                            {usersAtThisEp.map((p) => {
                                                                const cleanName = cleanUserName(p.guest_name)
                                                                const isBehind = p.episodes_watched < groupTargetCurrent
                                                                const isMine = cleanName === userName || (userToken && p.guest_token === userToken)
                                                                return (
                                                                    <div
                                                                        key={p.id}
                                                                        className={`wp-milestone-user-pin ${isMine ? 'is-mine' : ''} ${isBehind ? 'is-behind' : ''}`}
                                                                        title={`${cleanName} en Cap ${ep}${isBehind ? ' (Atrasado)' : ' (Al día)'}`}
                                                                    >
                                                                        {cleanName.slice(0, 2).toUpperCase()}
                                                                    </div>
                                                                )
                                                            })}
                                                        </div>
                                                    )}

                                                    <div
                                                        className={`wp-milestone-node ${isWatchedByMe ? 'is-watched' : ''} ${isTarget ? 'is-target' : ''} ${isFuture ? 'is-future' : ''}`}
                                                    >
                                                        {isWatchedByMe && !isTarget ? <Check size={14} /> : ep}
                                                    </div>

                                                    <span className="wp-milestone-label">
                                                        {isTarget ? `🎯 Meta ${ep}` : `Cap ${ep}`}
                                                    </span>
                                                </div>
                                            )
                                        })}
                                    </div>
                                </div>

                                {/* Banner de Sintonía Grupal */}
                                <div className="d-flex align-items-center justify-content-between p-3 rounded-3" style={{ background: 'var(--wp-surface-3)', border: '1px solid var(--wp-border)' }}>
                                    <div className="d-flex align-items-center gap-2">
                                        {currentAnimeCatchup.length > 0 ? (
                                            <>
                                                <Clock size={16} className="text-warning flex-shrink-0" />
                                                <span className="small text-warning">
                                                    Poniéndose al día con la meta (Cap {groupTargetCurrent}):{' '}
                                                    <strong>
                                                        {currentAnimeCatchup.map((c) => `${c.cleanName} (-${c.behind})`).join(', ')}
                                                    </strong>
                                                </span>
                                            </>
                                        ) : (
                                            <>
                                                <CheckCircle2 size={16} className="text-success flex-shrink-0" />
                                                <span className="small text-success fw-semibold">
                                                    ✨ ¡Todos los participantes están al día con la meta actual!
                                                </span>
                                            </>
                                        )}
                                    </div>

                                    <div className="d-flex align-items-center gap-2">
                                        <span className="small text-secondary">
                                            {isParticipatingCurrent ? (
                                                <>Tu avance: <strong>Cap {myWatchedCurrent}</strong> de {totalEpisodesCurrent}</>
                                            ) : (
                                                <span className="text-secondary opacity-75">No estás participando aún</span>
                                            )}
                                        </span>
                                    </div>
                                </div>
                            </div>
                        </div>
                    )}

                    {/* ==============================================================
                        SUB-VISTA 2: VOTACIÓN DE ANIMES (TARJETAS ESCALABLES SIN SCROLL HORIZONTAL)
                       ============================================================== */}
                    {roomTab === 'votacion' && (
                        <div className="wp-voting-matrix-card">
                            <div className="d-flex align-items-center justify-content-between flex-wrap gap-2">
                                <div>
                                    <h3 className="h6 fw-bold text-white mb-0.5">Votación de Animes</h3>
                                    <p className="small text-secondary mb-0">
                                        Califica tus ganas del 0 al 10 en cada candidato. Haz clic en cualquier integrante para ver su tarjeta.
                                    </p>
                                </div>

                                <div className="d-flex align-items-center gap-2 flex-wrap">
                                    <span className="wp-scale-hint-pill">
                                        <Star size={12} />
                                        <span>Escala 0 – 10</span>
                                    </span>
                                    {isOwner && isDeciding && candidates.length > 0 && (
                                        <button
                                            type="button"
                                            onClick={handleFinishVoting}
                                            className="ml-btn ml-btn-sm d-flex align-items-center gap-1.5"
                                            style={{
                                                background: 'rgba(52, 211, 153, 0.14)',
                                                borderColor: 'rgba(52, 211, 153, 0.38)',
                                                color: '#6ee7b7',
                                            }}
                                            title="Cerrar la votación con el favorito actual y pasar a tracking (aunque falten integrantes por votar)"
                                        >
                                            <Crown size={13} />
                                            <span>Terminar votación</span>
                                        </button>
                                    )}
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setNominateError(null)
                                            setShowNominateModal(true)
                                        }}
                                        className="ml-btn ml-btn-acento ml-btn-sm d-flex align-items-center gap-1.5"
                                    >
                                        <Plus size={14} />
                                        <span>Postular Anime</span>
                                    </button>
                                </div>
                            </div>

                            {candidates.length === 0 ? (
                                <div
                                    className="p-5 text-center rounded-4 my-auto"
                                    style={{ background: 'var(--wp-surface-2)', border: '1px dashed var(--wp-border)' }}
                                >
                                    <List size={36} className="text-secondary opacity-40 mb-2" />
                                    <p className="text-secondary mb-3">Aún no hay animes postulados en esta lista grupal.</p>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setNominateError(null)
                                            setShowNominateModal(true)
                                        }}
                                        className="ml-btn ml-btn-acento d-flex align-items-center gap-1.5 mx-auto"
                                    >
                                        <Plus size={15} />
                                        <span>Postular el primer anime</span>
                                    </button>
                                </div>
                            ) : (
                                <div className="wp-cand-list">
                                    {/* Cabecera de columnas */}
                                    <div className="wp-cand-list-header">
                                        <span className="wp-cand-col-label">Anime</span>
                                        <span className="wp-cand-col-label wp-cand-col-score">Puntuación</span>
                                    </div>
                                    {votingCandidates.map((cand, index) => {
                                        const rankNum = realRankById[String(cand.id || cand.anime_id)] ?? index + 1
                                        const happinessScore = cand.happiness_result?.final_score ?? cand.avg_interest ?? 0
                                        const dispersion = cand.happiness_result?.interest_dispersion ?? 0.8
                                        const isPolarized = dispersion >= 2.0
                                        const isConsensusWinner = rankNum === 1 && !isPolarized
                                        const isWatchingCand = activeWatchingAnimes.some(
                                            (w) => w.anime_id === cand.anime_id
                                        )

                                        const myVoteObj = cand.votes?.find(
                                            (v) =>
                                                v.voter_id === userToken ||
                                                cleanUserName(v.voter_name || (v as any).guest_name) === userName
                                        )
                                        const myScore: number | null =
                                            localVotes[cand.id] !== undefined
                                                ? Math.round(localVotes[cand.id])
                                                : myVoteObj?.interest_score !== undefined
                                                    ? Math.round(myVoteObj.interest_score)
                                                    : null
                                        const myScoreClass =
                                            myScore === null
                                                ? 'none'
                                                : myScore >= 8
                                                    ? 'high'
                                                    : myScore >= 6
                                                        ? 'mid'
                                                        : 'low'

                                        const maxVisibleMembers = 10
                                        const isExpanded = Boolean(expandedVoteCards[cand.id])
                                        const visibleMembers = isExpanded
                                            ? roomMembers
                                            : roomMembers.slice(0, maxVisibleMembers)
                                        const hiddenCount = Math.max(0, roomMembers.length - visibleMembers.length)
                                        const votedCount = roomMembers.filter((m) =>
                                            cand.votes?.some(
                                                (v) =>
                                                    v.voter_id === m.guest_token ||
                                                    cleanUserName(v.voter_name || (v as any).guest_name) === m.cleanName
                                            )
                                        ).length

                                        const candTitle = cand.title || (cand as any).anime?.title || 'Anime'
                                        const candImage = cand.image_url || (cand as any).anime?.image_url || ''
                                        const candScore = cand.score ?? (cand as any).anime?.score ?? null
                                        const candEpisodes = cand.episodes ?? (cand as any).anime?.episodes ?? null
                                        const candMalId = cand.anime_id || (cand as any).anime?.mal_id || 0
                                        const canRemoveCand =
                                            isOwner ||
                                            cleanUserName(cand.suggested_by).toLowerCase() === userName.trim().toLowerCase()

                                        return (
                                            <div key={cand.id} className={`wp-cand-card ${isConsensusWinner ? 'is-leader' : ''}`}>
                                                <div className="wp-cand-main">
                                                    {/* 1. Puesto + Póster + Info (clicables para ver ficha del anime) */}
                                                    <div className="wp-cand-identity">
                                                        <div className="wp-cand-rank">
                                                            {rankNum === 1 ? (
                                                                <Crown size={18} className="text-warning" />
                                                            ) : (
                                                                <span>#{rankNum}</span>
                                                            )}
                                                        </div>
                                                        <button
                                                            type="button"
                                                            className="wp-cand-poster-btn"
                                                            onClick={() => candMalId && setInspectAnimeMalId(candMalId)}
                                                            title={`Ver información completa de ${candTitle}`}
                                                        >
                                                            <img
                                                                src={candImage}
                                                                alt={candTitle}
                                                                className="wp-cand-poster"
                                                            />
                                                        </button>
                                                        <div className="wp-cand-meta">
                                                            <button
                                                                type="button"
                                                                className="wp-cand-title-btn"
                                                                onClick={() => candMalId && setInspectAnimeMalId(candMalId)}
                                                                title={`Ver información completa de ${candTitle}`}
                                                            >
                                                                {candTitle}
                                                            </button>
                                                            <span className="wp-cand-sub">
                                                                ★ {candScore ? Number(candScore).toFixed(2) : '—'} · {candEpisodes || '?'} eps · por {cleanUserName(cand.suggested_by)}
                                                            </span>
                                                            <div className="wp-cand-badges">
                                                                <span className={`wp-pill-badge ${isConsensusWinner ? 'is-live' : ''}`} style={{ fontSize: '0.7rem', padding: '0.14rem 0.52rem' }}>
                                                                    {Number(happinessScore).toFixed(0)}% · {isConsensusWinner ? '👑 Favorito' : isPolarized ? '⚡ Dividido' : 'En sintonía'}
                                                                </span>
                                                                <span className="wp-cand-quorum-text">
                                                                    {votedCount}/{roomMembers.length} votos
                                                                </span>
                                                            </div>
                                                        </div>
                                                    </div>

                                                    {/* 2. Tu voto (0 a 10) + Acción */}
                                                    <div className="wp-cand-controls">
                                                        <div className="wp-my-vote-control">
                                                            <div className={`wp-score-input-group ${myScoreClass}`}>
                                                                <button
                                                                    type="button"
                                                                    className="wp-score-step-btn"
                                                                    onClick={() => handleStepVote(cand.id, myScore, -1)}
                                                                    disabled={myScore !== null && myScore <= 0}
                                                                    aria-label="Disminuir ganas en 1"
                                                                    title="-1"
                                                                >
                                                                    <Minus size={12} />
                                                                </button>
                                                                <input
                                                                    type="text"
                                                                    inputMode="numeric"
                                                                    maxLength={2}
                                                                    placeholder="—"
                                                                    value={
                                                                        draftVotes[cand.id] !== undefined
                                                                            ? draftVotes[cand.id]
                                                                            : myScore !== null
                                                                                ? String(myScore)
                                                                                : ''
                                                                    }
                                                                    onFocus={(e) => {
                                                                        e.currentTarget.select()
                                                                    }}
                                                                    onChange={(e) => {
                                                                        const val = e.target.value.replace(/[^\d]/g, '').slice(0, 2)
                                                                        setDraftVotes((prev) => ({ ...prev, [cand.id]: val }))
                                                                    }}
                                                                    onBlur={(e) => handleCommitDraftVote(cand.id, e.target.value)}
                                                                    onKeyDown={(e) => {
                                                                        if (e.key === 'Enter') {
                                                                            e.currentTarget.blur()
                                                                        } else if (e.key === 'Escape') {
                                                                            setDraftVotes((prev) => {
                                                                                const next = { ...prev }
                                                                                delete next[cand.id]
                                                                                return next
                                                                            })
                                                                            e.currentTarget.blur()
                                                                        } else if (e.key === 'ArrowUp') {
                                                                            e.preventDefault()
                                                                            handleStepVote(cand.id, myScore, 1)
                                                                        } else if (e.key === 'ArrowDown') {
                                                                            e.preventDefault()
                                                                            handleStepVote(cand.id, myScore, -1)
                                                                        }
                                                                    }}
                                                                    className="wp-score-number-input"
                                                                    aria-label={`Tus ganas para ${candTitle} (0 a 10)`}
                                                                    title="Escribe un número del 0 al 10 y presiona Enter"
                                                                />
                                                                <button
                                                                    type="button"
                                                                    className="wp-score-step-btn"
                                                                    onClick={() => handleStepVote(cand.id, myScore, 1)}
                                                                    disabled={myScore !== null && myScore >= 10}
                                                                    aria-label="Aumentar ganas en 1"
                                                                    title="+1"
                                                                >
                                                                    <Plus size={12} />
                                                                </button>
                                                            </div>
                                                        </div>

                                                        <div className="wp-cand-action">
                                                            {isOwner ? (
                                                                isWatchingCand ? (
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => handleToggleWatchingAnime(cand.anime_id)}
                                                                        className="ml-btn ml-btn-sm d-flex align-items-center gap-1.5"
                                                                        style={{
                                                                            background: 'rgba(52, 211, 153, 0.15)',
                                                                            borderColor: 'rgba(52, 211, 153, 0.4)',
                                                                            color: '#34d399',
                                                                            fontSize: '0.78rem',
                                                                        }}
                                                                    >
                                                                        <Check size={12} />
                                                                        <span>Viendo (Quitar)</span>
                                                                    </button>
                                                                ) : (
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => handleToggleWatchingAnime(cand.anime_id)}
                                                                        className="ml-btn ml-btn-acento ml-btn-sm d-flex align-items-center gap-1.5"
                                                                        style={{ fontSize: '0.78rem' }}
                                                                    >
                                                                        <Crown size={12} />
                                                                        <span>Elegir para Ver</span>
                                                                    </button>
                                                                )
                                                            ) : isWatchingCand ? (
                                                                <span className="wp-pill-badge is-live" style={{ fontSize: '0.74rem', padding: '0.24rem 0.6rem' }}>
                                                                    <Check size={11} />
                                                                    <span>En Maratón</span>
                                                                </span>
                                                            ) : null}
                                                            {canRemoveCand && (
                                                                <button
                                                                    type="button"
                                                                    className="wp-cand-delete-btn"
                                                                    disabled={removingCandidateId === cand.id}
                                                                    onClick={() => handleRemoveCandidate(cand.id, candTitle)}
                                                                    title={`Eliminar "${candTitle}" de la lista grupal`}
                                                                    aria-label={`Eliminar ${candTitle}`}
                                                                >
                                                                    {removingCandidateId === cand.id ? (
                                                                        <Loader2 size={13} style={{ animation: 'spin 1s linear infinite' }} />
                                                                    ) : (
                                                                        <Trash2 size={14} />
                                                                    )}
                                                                </button>
                                                            )}
                                                        </div>
                                                    </div>
                                                </div>

                                                {/* 3. Votos de todos los integrantes en grid envolvente (0 scroll lateral) */}
                                                <div className="wp-members-votes-row">
                                                    {visibleMembers.map((m) => {
                                                        const isMe = m.cleanName === userName
                                                        const memberVote = cand.votes?.find(
                                                            (v) =>
                                                                v.voter_id === m.guest_token ||
                                                                cleanUserName(v.voter_name || (v as any).guest_name) === m.cleanName
                                                        )
                                                        const mScore = isMe
                                                            ? myScore
                                                            : memberVote?.interest_score !== undefined
                                                                ? Math.round(memberVote.interest_score)
                                                                : null
                                                        const mClass =
                                                            mScore === null
                                                                ? 'none'
                                                                : mScore >= 8
                                                                    ? 'high'
                                                                    : mScore >= 6
                                                                        ? 'mid'
                                                                        : 'low'
                                                        const shortName = isMe ? 'Tú' : m.cleanName.split(/\s+/)[0].slice(0, 12)
                                                        return (
                                                            <button
                                                                key={m.id}
                                                                type="button"
                                                                onClick={() => setSelectedMemberCard(m)}
                                                                className={`wp-member-vote-pill ${isMe ? 'is-me' : ''} score-${mClass}`}
                                                                title={`${m.cleanName}: ${mScore !== null ? `${mScore}/10 ganas` : 'Sin voto aún'}`}
                                                            >
                                                                <span className={`wp-mini-avatar ${m.role === 'owner' ? 'is-owner' : ''}`}>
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
                                                                <span className="wp-mini-name">{shortName}</span>
                                                                <span className={`wp-mini-score score-${mClass}`}>
                                                                    {mScore !== null ? mScore : '—'}
                                                                </span>
                                                            </button>
                                                        )
                                                    })}
                                                    {hiddenCount > 0 && (
                                                        <button
                                                            type="button"
                                                            className="wp-member-more-btn"
                                                            onClick={() =>
                                                                setExpandedVoteCards((prev) => ({ ...prev, [cand.id]: true }))
                                                            }
                                                        >
                                                            +{hiddenCount} más
                                                        </button>
                                                    )}
                                                    {isExpanded && roomMembers.length > maxVisibleMembers && (
                                                        <button
                                                            type="button"
                                                            className="wp-member-more-btn"
                                                            onClick={() =>
                                                                setExpandedVoteCards((prev) => ({ ...prev, [cand.id]: false }))
                                                            }
                                                        >
                                                            Mostrar menos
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

                    {/* ==============================================================
                        SUB-VISTA 3: MATRIZ DE DECISIÓN (MAPA 2D INTERACTIVO & RESUMEN)
                       ============================================================== */}
                    {roomTab === 'analisis' && (
                        <div className="wp-voting-matrix-card">
                            <div className="d-flex align-items-center justify-content-between flex-wrap gap-2">
                                <div>
                                    <h3 className="h6 fw-bold text-white mb-0.5">Mapa 2D de Gustos Grupales</h3>
                                    <span className="small text-secondary" style={{ fontSize: '0.8rem' }}>
                                        Arriba-derecha = la mejor opción para el grupo. Haz clic en cualquier anime para inspeccionarlo o ajustar tu voto en vivo.
                                    </span>
                                </div>

                                <div className="d-flex gap-1.5">
                                    <button
                                        type="button"
                                        onClick={() => setChartMode('matriz')}
                                        className={`ml-btn ml-btn-sm ${chartMode === 'matriz' ? 'ml-btn-acento' : 'ml-btn-fantasma'}`}
                                    >
                                        Mapa 2D
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setChartMode('apilado')}
                                        className={`ml-btn ml-btn-sm ${chartMode === 'apilado' ? 'ml-btn-acento' : 'ml-btn-fantasma'}`}
                                    >
                                        Lista Resumen
                                    </button>
                                </div>
                            </div>

                            {candidates.length === 0 ? (
                                <div
                                    className="p-5 text-center rounded-4"
                                    style={{ background: 'var(--wp-surface-2)', border: '1px dashed var(--wp-border)' }}
                                >
                                    <BarChart3 size={34} className="text-secondary opacity-40 mb-2" />
                                    <p className="text-secondary mb-0">
                                        Postula al menos un anime para visualizar el Mapa 2D de gustos del grupo.
                                    </p>
                                </div>
                            ) : chartMode === 'matriz' ? (
                                (() => {
                                    // Calcular coordenadas con anti-colisión suave y ejes naturales:
                                    // X: 0% (izquierda = dividido) -> 100% (derecha = alta sintonía)
                                    // Y: 100% (abajo = 0 ganas) -> 0% (arriba = 10 ganas)
                                    const bucketCounts: Record<string, number> = {}
                                    const plotted = candidates.map((cand, idx) => {
                                        const cTitle = cand.title || (cand as any).anime?.title || 'Anime'
                                        const cImage = cand.image_url || (cand as any).anime?.image_url || ''
                                        const cMalId = cand.anime_id || (cand as any).anime?.mal_id || 0
                                        const mean = cand.happiness_result?.interest_mean ?? cand.avg_interest ?? 5
                                        const disp = cand.happiness_result?.interest_dispersion ?? 0.5
                                        const happiness = cand.happiness_result?.final_score ?? mean * 10
                                        const consensusPct = Math.max(0, Math.min(100, Math.round((1 - Math.min(disp, 4) / 4) * 100)))

                                        // Mapear al área segura [8%, 92%] para nunca cortar nodos en los bordes
                                        const rawX = 8 + (consensusPct / 100) * 84
                                        const rawY = 92 - (Math.max(0, Math.min(10, mean)) / 10) * 84
                                        const bKey = `${Math.round(rawX / 7)}_${Math.round(rawY / 10)}`
                                        const slot = bucketCounts[bKey] || 0
                                        bucketCounts[bKey] = slot + 1

                                        // Separación suave en espiral si varios nodos caen exactamente en el mismo punto
                                        const angle = slot * 2.2
                                        const radius = slot === 0 ? 0 : Math.min(10, 4.5 + slot * 2.2)
                                        const xPct = Math.max(7, Math.min(93, rawX + Math.cos(angle) * radius))
                                        const yPct = Math.max(10, Math.min(90, rawY + Math.sin(angle) * radius))

                                        let quadLabel = '🎯 Opción segura'
                                        let quadClass = 'safe'
                                        if (mean >= 5 && consensusPct >= 50) {
                                            quadLabel = '👑 Ganador seguro'
                                            quadClass = 'winner'
                                        } else if (mean >= 5 && consensusPct < 50) {
                                            quadLabel = '⚡ Amor u odio'
                                            quadClass = 'divided'
                                        } else if (mean < 5 && consensusPct < 50) {
                                            quadLabel = '💤 Poco interés'
                                            quadClass = 'low'
                                        }

                                        return {
                                            cand,
                                            idx,
                                            cTitle,
                                            cImage,
                                            cMalId,
                                            mean,
                                            disp,
                                            happiness,
                                            consensusPct,
                                            xPct,
                                            yPct,
                                            quadLabel,
                                            quadClass,
                                        }
                                    })

                                    const activeNode =
                                        plotted.find((p) => p.cand.id === focusedChartCandId) || plotted[0]

                                    const activeMyVoteObj = activeNode.cand.votes?.find(
                                        (v) =>
                                            v.voter_id === userToken ||
                                            cleanUserName(v.voter_name || (v as any).guest_name) === userName
                                    )
                                    const activeMyScore =
                                        localVotes[activeNode.cand.id] !== undefined
                                            ? Math.round(localVotes[activeNode.cand.id])
                                            : activeMyVoteObj?.interest_score !== undefined
                                                ? Math.round(activeMyVoteObj.interest_score)
                                                : null
                                    const activeIsWatching = activeWatchingAnimes.some(
                                        (w) => w.anime_id === activeNode.cMalId
                                    )

                                    return (
                                        <div className="wp-decision-grid">
                                            {/* Lienzo del Mapa 2D con franjas de etiquetas separadas (0 solapamiento) */}
                                            <div className="wp-plot-shell">
                                                {/* Franja superior de cuadrantes (fuera del área de nodos) */}
                                                <div className="wp-plot-quad-bar is-top">
                                                    <span className="wp-quad-tag is-divided">⚡ Amor u odio (Dividido)</span>
                                                    <span className="wp-quad-tag is-winner">👑 Ganador seguro (En sintonía)</span>
                                                </div>

                                                {/* Área interactiva de nodos */}
                                                <div className="wp-plot-stage">
                                                    {/* Zona destacada arriba-derecha (Ganador Seguro) */}
                                                    <div className="wp-plot-winner-zone" aria-hidden="true" />

                                                    {/* Líneas guía y ejes */}
                                                    <div className="wp-plot-axis-h" aria-hidden="true" />
                                                    <div className="wp-plot-axis-v" aria-hidden="true" />
                                                    <span className="wp-plot-tick-y" style={{ top: '6%' }}>10</span>
                                                    <span className="wp-plot-tick-y" style={{ top: '50%' }}>5</span>
                                                    <span className="wp-plot-tick-y" style={{ top: '94%' }}>0</span>

                                                    {/* Nodos animados */}
                                                    {plotted.map((item) => {
                                                        const isSelected = activeNode.cand.id === item.cand.id
                                                        const isLeader = item.idx === 0
                                                        return (
                                                            <button
                                                                key={item.cand.id}
                                                                type="button"
                                                                className={`wp-plot-node ${isLeader ? 'is-leader' : ''} ${isSelected ? 'is-selected' : ''}`}
                                                                style={{
                                                                    left: `${item.xPct}%`,
                                                                    top: `${item.yPct}%`,
                                                                }}
                                                                onMouseEnter={() => setFocusedChartCandId(item.cand.id)}
                                                                onFocus={() => setFocusedChartCandId(item.cand.id)}
                                                                onClick={() => setFocusedChartCandId(item.cand.id)}
                                                                aria-label={`${item.cTitle}: ganas ${item.mean.toFixed(1)}/10, sintonía ${item.consensusPct}%`}
                                                            >
                                                                <div className="wp-plot-node-frame">
                                                                    <img
                                                                        src={item.cImage}
                                                                        alt={item.cTitle}
                                                                        className="wp-plot-node-img"
                                                                    />
                                                                    <span className={`wp-plot-rank-dot ${isLeader ? 'is-leader' : ''}`}>
                                                                        {isLeader ? '👑' : `#${item.idx + 1}`}
                                                                    </span>
                                                                </div>
                                                                <span className="wp-plot-node-label">{item.cTitle}</span>
                                                            </button>
                                                        )
                                                    })}
                                                </div>

                                                {/* Franja inferior de cuadrantes + leyenda de ejes */}
                                                <div className="wp-plot-quad-bar is-bottom">
                                                    <span className="wp-quad-tag is-low">💤 Poco interés</span>
                                                    <span className="wp-axis-caption">← Más dividido · Sintonía · Más consenso →</span>
                                                    <span className="wp-quad-tag is-safe">🎯 Opción segura</span>
                                                </div>
                                            </div>

                                            {/* Panel lateral de detalle en vivo (nunca tapa ningún póster ni etiqueta) */}
                                            <aside className="wp-decision-inspector">
                                                <div className="wp-inspector-top">
                                                    <button
                                                        type="button"
                                                        className="wp-cand-poster-btn"
                                                        onClick={() => activeNode.cMalId && setInspectAnimeMalId(activeNode.cMalId)}
                                                        title="Ver ficha completa del anime"
                                                    >
                                                        <img
                                                            src={activeNode.cImage}
                                                            alt={activeNode.cTitle}
                                                            className="wp-inspector-poster"
                                                        />
                                                    </button>
                                                    <div className="wp-inspector-head">
                                                        <span className={`wp-inspector-quad is-${activeNode.quadClass}`}>
                                                            {activeNode.quadLabel} · #{activeNode.idx + 1}
                                                        </span>
                                                        <button
                                                            type="button"
                                                            className="wp-cand-title-btn"
                                                            style={{ whiteSpace: 'normal', fontSize: '0.96rem', lineHeight: 1.25 }}
                                                            onClick={() => activeNode.cMalId && setInspectAnimeMalId(activeNode.cMalId)}
                                                        >
                                                            {activeNode.cTitle}
                                                        </button>
                                                        <span className="small text-secondary font-mono" style={{ fontSize: '0.73rem' }}>
                                                            {activeNode.cand.votes?.length || 0}/{roomMembers.length} votos · Consenso {activeNode.consensusPct}%
                                                        </span>
                                                    </div>
                                                </div>

                                                {/* Barras de métricas */}
                                                <div className="wp-inspector-metrics">
                                                    <div className="wp-inspector-metric">
                                                        <div className="d-flex justify-content-between small mb-1">
                                                            <span className="text-secondary">Ganas promedio</span>
                                                            <strong className="text-white font-mono">{activeNode.mean.toFixed(1)} / 10</strong>
                                                        </div>
                                                        <div className="wp-inspector-bar">
                                                            <div
                                                                className="wp-inspector-bar-fill is-interest"
                                                                style={{ width: `${Math.max(4, Math.min(100, activeNode.mean * 10))}%` }}
                                                            />
                                                        </div>
                                                    </div>

                                                    <div className="wp-inspector-metric">
                                                        <div className="d-flex justify-content-between small mb-1">
                                                            <span className="text-secondary">Sintonía grupal</span>
                                                            <strong className="text-white font-mono">{Number(activeNode.happiness).toFixed(0)}%</strong>
                                                        </div>
                                                        <div className="wp-inspector-bar">
                                                            <div
                                                                className="wp-inspector-bar-fill is-harmony"
                                                                style={{ width: `${Math.max(4, Math.min(100, Number(activeNode.happiness)))}%` }}
                                                            />
                                                        </div>
                                                    </div>
                                                </div>

                                                {/* Ajuste de tu voto en vivo desde el gráfico */}
                                                <div className="wp-inspector-vote-row">
                                                    <span className="small fw-semibold text-secondary">Tus ganas:</span>
                                                    <div className="wp-score-input-group high">
                                                        <button
                                                            type="button"
                                                            className="wp-score-step-btn"
                                                            onClick={() => handleStepVote(activeNode.cand.id, activeMyScore, -1)}
                                                            disabled={activeMyScore !== null && activeMyScore <= 0}
                                                            title="-1"
                                                        >
                                                            <Minus size={12} />
                                                        </button>
                                                        <input
                                                            type="text"
                                                            inputMode="numeric"
                                                            maxLength={2}
                                                            placeholder="—"
                                                            value={
                                                                draftVotes[activeNode.cand.id] !== undefined
                                                                    ? draftVotes[activeNode.cand.id]
                                                                    : activeMyScore !== null
                                                                        ? String(activeMyScore)
                                                                        : ''
                                                            }
                                                            onFocus={(e) => {
                                                                e.currentTarget.select()
                                                            }}
                                                            onChange={(e) => {
                                                                const val = e.target.value.replace(/[^\d]/g, '').slice(0, 2)
                                                                setDraftVotes((prev) => ({ ...prev, [activeNode.cand.id]: val }))
                                                            }}
                                                            onBlur={(e) => handleCommitDraftVote(activeNode.cand.id, e.target.value)}
                                                            onKeyDown={(e) => {
                                                                if (e.key === 'Enter') {
                                                                    e.currentTarget.blur()
                                                                } else if (e.key === 'Escape') {
                                                                    setDraftVotes((prev) => {
                                                                        const next = { ...prev }
                                                                        delete next[activeNode.cand.id]
                                                                        return next
                                                                    })
                                                                    e.currentTarget.blur()
                                                                } else if (e.key === 'ArrowUp') {
                                                                    e.preventDefault()
                                                                    handleStepVote(activeNode.cand.id, activeMyScore, 1)
                                                                } else if (e.key === 'ArrowDown') {
                                                                    e.preventDefault()
                                                                    handleStepVote(activeNode.cand.id, activeMyScore, -1)
                                                                }
                                                            }}
                                                            className="wp-score-number-input"
                                                            aria-label={`Tus ganas para ${activeNode.cTitle} (0 a 10)`}
                                                            title="Escribe un número del 0 al 10 y presiona Enter"
                                                        />
                                                        <button
                                                            type="button"
                                                            className="wp-score-step-btn"
                                                            onClick={() => handleStepVote(activeNode.cand.id, activeMyScore, 1)}
                                                            disabled={activeMyScore !== null && activeMyScore >= 10}
                                                            title="+1"
                                                        >
                                                            <Plus size={12} />
                                                        </button>
                                                    </div>
                                                </div>

                                                {/* Acciones rápidas */}
                                                <div className="d-flex gap-2 mt-auto pt-2" style={{ borderTop: '1px solid rgba(255,255,255,0.07)' }}>
                                                    <button
                                                        type="button"
                                                        className="ml-btn ml-btn-fantasma ml-btn-sm flex-grow-1 justify-content-center"
                                                        onClick={() => activeNode.cMalId && setInspectAnimeMalId(activeNode.cMalId)}
                                                    >
                                                        Ver ficha
                                                    </button>
                                                    {isOwner && (
                                                        <button
                                                            type="button"
                                                            className={`ml-btn ml-btn-sm flex-grow-1 justify-content-center ${activeIsWatching ? '' : 'ml-btn-acento'}`}
                                                            onClick={() => handleToggleWatchingAnime(activeNode.cMalId)}
                                                        >
                                                            {activeIsWatching ? '✓ Viendo' : '👑 Elegir'}
                                                        </button>
                                                    )}
                                                </div>
                                            </aside>
                                        </div>
                                    )
                                })()
                            ) : (
                                <div className="d-flex flex-column gap-2">
                                    {candidates.map((cand, idx) => {
                                        const cTitle = cand.title || (cand as any).anime?.title || 'Anime'
                                        const cImage = cand.image_url || (cand as any).anime?.image_url || ''
                                        const cMalId = cand.anime_id || (cand as any).anime?.mal_id || 0
                                        const mean = cand.happiness_result?.interest_mean ?? cand.avg_interest ?? 0
                                        const happiness = cand.happiness_result?.final_score ?? mean * 10
                                        return (
                                            <div
                                                key={cand.id}
                                                className="wp-summary-row"
                                                onClick={() => cMalId && setInspectAnimeMalId(cMalId)}
                                            >
                                                <div className="d-flex align-items-center gap-3 min-w-0 flex-grow-1">
                                                    <span className={`fw-bold font-mono ${idx === 0 ? 'text-warning' : 'text-secondary'}`}>
                                                        {idx === 0 ? '👑' : `#${idx + 1}`}
                                                    </span>
                                                    <img
                                                        src={cImage}
                                                        alt={cTitle}
                                                        style={{ width: 40, height: 56, objectFit: 'cover', borderRadius: '8px', flexShrink: 0 }}
                                                    />
                                                    <div className="min-w-0 flex-grow-1">
                                                        <strong className="text-white d-block text-truncate">{cTitle}</strong>
                                                        <span className="small text-secondary">
                                                            {cand.votes?.length || 0}/{roomMembers.length} votos · Sintonía {Number(happiness).toFixed(0)}%
                                                        </span>
                                                        <div className="wp-inspector-bar mt-1.5" style={{ maxWidth: '240px' }}>
                                                            <div
                                                                className="wp-inspector-bar-fill is-interest"
                                                                style={{ width: `${Math.max(4, Math.min(100, mean * 10))}%` }}
                                                            />
                                                        </div>
                                                    </div>
                                                </div>

                                                <span className="wp-pill-badge is-live text-nowrap">
                                                    ★ {mean.toFixed(1)} / 10
                                                </span>
                                            </div>
                                        )
                                    })}
                                </div>
                            )}
                        </div>
                    )}

                    {/* ==============================================================
                        SUB-VISTA 4: CHAT EN VIVO SOCIAL
                       ============================================================== */}
                    {roomTab === 'chat' && (
                        <div className="wp-voting-matrix-card position-relative overflow-hidden">
                            {/* Reacciones Flotantes Animadas */}
                            {floatingReactions.map((r) => (
                                <span
                                    key={r.id}
                                    style={{
                                        position: 'absolute',
                                        bottom: '70px',
                                        left: `${r.xPos}%`,
                                        fontSize: '1.6rem',
                                        pointerEvents: 'none',
                                        zIndex: 10,
                                        animation: 'wp-fade-in 1.5s ease-out forwards',
                                    }}
                                >
                                    {r.emoji}
                                </span>
                            ))}
                            <div className="d-flex align-items-center justify-content-between pb-2 border-bottom" style={{ borderColor: 'var(--wp-border)' }}>
                                <div className="d-flex align-items-center gap-2">
                                    <MessageSquare size={16} style={{ color: 'var(--wp-acento)' }} />
                                    <span className="small fw-bold text-white">Chat en Tiempo Real</span>
                                    <span className="wp-pill-badge is-live" style={{ fontSize: '0.7rem' }}>
                                        {totalMembers} amigos en línea
                                    </span>
                                </div>

                                <span className="small text-secondary font-mono" style={{ fontSize: '0.75rem' }}>
                                    Libre de spoilers hasta Cap. {groupTarget}
                                </span>
                            </div>

                            {/* Stream de Mensajes */}
                            <div
                                ref={chatScrollRef}
                                className="d-flex flex-column gap-2 overflow-y-auto p-2"
                                style={{ maxHeight: '380px', minHeight: '260px' }}
                            >
                                {chatMessages.length === 0 ? (
                                    <div className="text-center my-auto small text-secondary">
                                        <Smile size={30} className="text-secondary opacity-40 mb-2" />
                                        <p className="mb-0">¡Sé el primero en enviar un mensaje para coordinar la maratón!</p>
                                    </div>
                                ) : (
                                    chatMessages.map((msg) => {
                                        const cleanSender = cleanUserName(msg.sender)
                                        const isMine = cleanSender === userName

                                        return (
                                            <div
                                                key={msg.id}
                                                className={`p-2.5 rounded-3 d-flex flex-column ${
                                                    isMine ? 'align-self-end text-white' : 'align-self-start text-white'
                                                }`}
                                                style={{
                                                    maxWidth: '75%',
                                                    background: isMine ? 'var(--wp-surface-3)' : 'var(--wp-surface-2)',
                                                    border: '1px solid var(--wp-border)',
                                                    borderRadius: '14px',
                                                }}
                                            >
                                                <div className="d-flex align-items-center justify-content-between gap-2 mb-0.5">
                                                    <span className="small fw-bold text-secondary" style={{ fontSize: '0.72rem' }}>
                                                        {cleanSender}
                                                    </span>
                                                    {!isMine && (
                                                        <button
                                                            type="button"
                                                            onClick={() =>
                                                                setReportTarget({
                                                                    contentType: 'chat_message',
                                                                    reportedUsername: cleanSender,
                                                                    targetId: `chat_${room?.id || 'room'}_${msg.id}`,
                                                                    targetExcerpt: msg.text,
                                                                    contextLabel: `Chat de sala "${room?.name || 'Lista Grupal'}"`,
                                                                })
                                                            }
                                                            className="btn btn-link p-0 text-secondary text-decoration-none"
                                                            style={{ opacity: 0.65, lineHeight: 1 }}
                                                            title="Reportar actitud ofensiva en el chat"
                                                            aria-label="Reportar mensaje ofensivo"
                                                        >
                                                            <Flag size={11} />
                                                        </button>
                                                    )}
                                                </div>
                                                <div style={{ fontSize: '0.88rem' }}>{msg.text}</div>
                                            </div>
                                        )
                                    })
                                )}
                            </div>

                            {/* Reacciones Rápidas */}
                            <div className="d-flex align-items-center gap-1.5 pt-2 border-top" style={{ borderColor: 'var(--wp-border)' }}>
                                <span className="small text-secondary me-1" style={{ fontSize: '0.75rem' }}>Reacciones:</span>
                                {QUICK_EMOJIS.map((em) => (
                                    <button
                                        key={em}
                                        type="button"
                                        onClick={() => sendReaction(em)}
                                        className="ml-btn ml-btn-fantasma ml-btn-sm"
                                        style={{ padding: '0.2rem 0.5rem', fontSize: '1rem' }}
                                    >
                                        {em}
                                    </button>
                                ))}
                            </div>

                            {/* Input para Enviar */}
                            <form
                                onSubmit={(e) => {
                                    e.preventDefault()
                                    if (chatInput.trim()) {
                                        sendChat(chatInput)
                                        setChatInput('')
                                    }
                                }}
                                className="d-flex align-items-center gap-2 mt-1"
                            >
                                <input
                                    type="text"
                                    placeholder="Escribe un mensaje para el grupo..."
                                    value={chatInput}
                                    onChange={(e) => setChatInput(e.target.value)}
                                    className="form-control text-white"
                                    style={{
                                        background: 'var(--wp-surface-2)',
                                        border: '1px solid var(--wp-border)',
                                        borderRadius: 'var(--wp-radio-pill)',
                                    }}
                                />
                                <button type="submit" className="ml-btn ml-btn-acento rounded-circle p-2" title="Enviar">
                                    <Send size={15} />
                                </button>
                            </form>
                        </div>
                    )}
                </div>
            </div>

            {/* ==============================================================
                MODALES Y TARJETA POPOVER DE USUARIO
               ============================================================== */}
            {/* Modales interactivos de KPIs (Animigos, Fase, Quórum, Favorito) */}
            <WatchPartyKpiModals
                activeModal={activeKpiModal}
                onClose={() => setActiveKpiModal(null)}
                roomName={room?.name || 'Lista Grupal'}
                roomMembers={roomMembers}
                candidates={candidates}
                isDeciding={isDeciding}
                quorumPct={quorumPct}
                currentUserName={userName}
                currentUserToken={userToken}
                currentUsername={user?.username}
                isAuthenticated={Boolean(user)}
                activeWatchingAnimes={activeWatchingAnimes}
                isParticipatingCurrent={isParticipatingCurrent}
                myWatchedCurrent={myWatchedCurrent}
                onSelectAnime={(malId) => setInspectAnimeMalId(malId)}
                onGoToTab={(tab) => setRoomTab(tab)}
            />

            {/* Modal Tarjeta de Usuario (Al clickear un icono de usuario en la matriz) */}
            <Dialogo
                abierto={selectedMemberCard !== null}
                onCerrar={() => setSelectedMemberCard(null)}
                etiqueta="Perfil de Amigo en la Sala"
                ancho={420}
            >
                {selectedMemberCard && (
                    <div className="p-4 d-flex flex-column gap-3.5">
                        <div className="wp-user-popover-header">
                            <div className="wp-user-popover-avatar-lg">
                                {selectedMemberCard.avatar_url ? (
                                    <img
                                        src={resolveMediaUrl(selectedMemberCard.avatar_url)}
                                        alt={cleanUserName(selectedMemberCard.guest_name)}
                                        className="wp-mini-avatar-img"
                                    />
                                ) : (
                                    cleanUserName(selectedMemberCard.guest_name).slice(0, 2).toUpperCase()
                                )}
                            </div>
                            <div>
                                <h3 className="h6 fw-bold text-white mb-0.5">
                                    {cleanUserName(selectedMemberCard.guest_name)}
                                </h3>
                                <span className="wp-pill-badge" style={{ fontSize: '0.72rem' }}>
                                    {selectedMemberCard.role === 'owner' ? '👑 Anfitrión' : '👤 Integrante'}
                                </span>
                            </div>
                        </div>

                        <div className="p-3 rounded-3" style={{ background: 'var(--wp-surface-2)', border: '1px solid var(--wp-border)' }}>
                            <div className="d-flex justify-content-between align-items-center mb-2">
                                <span className="small text-secondary">Progreso en la maratón:</span>
                                <strong className="text-white font-mono">
                                    Capítulo {selectedMemberCard.episodes_watched} de {totalEpisodes}
                                </strong>
                            </div>
                            <div className="d-flex justify-content-between align-items-center">
                                <span className="small text-secondary">Estado de sincronización:</span>
                                <span
                                    className="wp-pill-badge"
                                    style={{
                                        fontSize: '0.72rem',
                                        background:
                                            selectedMemberCard.episodes_watched >= groupTarget
                                                ? 'rgba(52, 211, 153, 0.12)'
                                                : 'rgba(251, 191, 36, 0.12)',
                                        color: selectedMemberCard.episodes_watched >= groupTarget ? '#34d399' : '#fbbf24',
                                        borderColor: selectedMemberCard.episodes_watched >= groupTarget ? '#34d399' : '#fbbf24',
                                    }}
                                >
                                    {selectedMemberCard.episodes_watched >= groupTarget
                                        ? '✨ Al día con la sala'
                                        : `⏳ Atrasado (-${groupTarget - selectedMemberCard.episodes_watched} caps)`}
                                </span>
                            </div>
                        </div>

                        <div className="d-flex justify-content-end pt-2">
                            <button
                                type="button"
                                onClick={() => setSelectedMemberCard(null)}
                                className="ml-btn ml-btn-acento ml-btn-sm"
                            >
                                Entendido
                            </button>
                        </div>
                    </div>
                )}
            </Dialogo>

            {/* Modal Postular Anime con Filtros de Catálogo */}
            <Dialogo
                abierto={showNominateModal}
                onCerrar={() => setShowNominateModal(false)}
                etiqueta="Postular Anime a la Sala"
                ancho={820}
            >
                <div className="wp-nom-modal">
                    <div className="wp-nom-header">
                        <div>
                            <h3 className="h5 fw-bold text-white mb-0.5">Postular Anime a la Lista</h3>
                            <p className="small text-secondary mb-0">
                                Filtra con los mismos criterios del catálogo y suma candidatos a la votación grupal.
                            </p>
                        </div>
                        <div className="d-flex align-items-center gap-2">
                            <span className="wp-nom-count-pill">
                                {catalogTotalCount.toLocaleString('es-ES')} resultados
                            </span>
                            {hasActiveNominateFilters && (
                                <button
                                    type="button"
                                    className="wp-nom-clear-btn"
                                    onClick={resetNominateFilters}
                                >
                                    <X size={12} /> Limpiar filtros
                                </button>
                            )}
                        </div>
                    </div>

                    {/* Buscador + Orden */}
                    <div className="wp-nom-search-row">
                        <div className="wp-nom-search-wrap">
                            <Search size={15} className="wp-nom-search-icon" />
                            <input
                                type="text"
                                placeholder="Buscar anime por título (ej: Frieren, Vinland, Steins;Gate)..."
                                value={nominateSearch}
                                onChange={(e) => {
                                    setNominateSearch(e.target.value)
                                    setNominateError(null)
                                }}
                                className="wp-nom-search-input"
                            />
                            {nominateSearch && (
                                <button
                                    type="button"
                                    className="wp-nom-input-clear"
                                    onClick={() => setNominateSearch('')}
                                    aria-label="Limpiar búsqueda"
                                >
                                    <X size={14} />
                                </button>
                            )}
                        </div>

                        <select
                            className="wp-nom-select wp-nom-order-select"
                            value={nominateOrdering}
                            onChange={(e) => {
                                setNominateOrdering(e.target.value)
                                setNominatePage(1)
                            }}
                            aria-label="Ordenar por"
                        >
                            <option value="-popularity">Más populares</option>
                            <option value="-score">Mejor valorados</option>
                            <option value="-season_year">Más recientes</option>
                            <option value="title">Título (A–Z)</option>
                        </select>
                    </div>

                    {/* Filtros de Catálogo */}
                    <div className="wp-nom-filters-grid">
                        <select
                            className="wp-nom-select"
                            value={nominateGenre}
                            onChange={(e) => {
                                setNominateGenre(e.target.value)
                                setNominatePage(1)
                            }}
                            aria-label="Filtrar por género"
                        >
                            <option value="">Género: Todos</option>
                            {catalogGenres.map((g) => (
                                <option key={g} value={g}>
                                    {g}
                                </option>
                            ))}
                        </select>

                        <select
                            className="wp-nom-select"
                            value={nominateFormat}
                            onChange={(e) => {
                                setNominateFormat(e.target.value)
                                setNominatePage(1)
                            }}
                            aria-label="Filtrar por formato"
                        >
                            <option value="">Formato: Todos</option>
                            <option value="TV">TV (Serie)</option>
                            <option value="Movie">Película</option>
                            <option value="OVA">OVA</option>
                            <option value="ONA">ONA</option>
                            <option value="Special">Especial</option>
                        </select>

                        <select
                            className="wp-nom-select"
                            value={nominateYear}
                            onChange={(e) => {
                                setNominateYear(e.target.value)
                                setNominatePage(1)
                            }}
                            aria-label="Filtrar por año"
                        >
                            <option value="">Año: Todos</option>
                            {catalogYears.map((y) => (
                                <option key={y} value={String(y)}>
                                    {y}
                                </option>
                            ))}
                        </select>

                        <select
                            className="wp-nom-select"
                            value={nominateStatus}
                            onChange={(e) => {
                                setNominateStatus(e.target.value)
                                setNominatePage(1)
                            }}
                            aria-label="Filtrar por estado"
                        >
                            <option value="">Estado: Todos</option>
                            <option value="FINISHED">Finalizados</option>
                            <option value="RELEASING">En emisión</option>
                        </select>

                        <select
                            className="wp-nom-select"
                            value={nominateMinScore}
                            onChange={(e) => {
                                setNominateMinScore(e.target.value)
                                setNominatePage(1)
                            }}
                            aria-label="Filtrar por nota mínima"
                        >
                            <option value="">Nota: Cualquiera</option>
                            <option value="8.5">★ 8.5+</option>
                            <option value="8.0">★ 8.0+</option>
                            <option value="7.5">★ 7.5+</option>
                            <option value="7.0">★ 7.0+</option>
                        </select>
                    </div>

                    {/* Chips toggle rápidos de Catálogo */}
                    <div className="wp-nom-toggles-row">
                        <button
                            type="button"
                            className={`wp-nom-toggle-chip ${nominateNoSequels ? 'active' : ''}`}
                            onClick={() => {
                                setNominateNoSequels((v) => !v)
                                setNominatePage(1)
                            }}
                        >
                            {nominateNoSequels && <Check size={12} />} Sin secuelas
                        </button>
                        {Boolean(user) && (
                            <>
                                <button
                                    type="button"
                                    className={`wp-nom-toggle-chip ${nominateNotInMyList ? 'active' : ''}`}
                                    onClick={() => {
                                        setNominateNotInMyList((v) => !v)
                                        setNominatePage(1)
                                    }}
                                >
                                    {nominateNotInMyList && <Check size={12} />} No está en mi lista
                                </button>
                                <button
                                    type="button"
                                    className={`wp-nom-toggle-chip ${nominateFriendsRecs ? 'active' : ''}`}
                                    onClick={() => {
                                        setNominateFriendsRecs((v) => !v)
                                        setNominatePage(1)
                                    }}
                                >
                                    {nominateFriendsRecs && <Check size={12} />} Recomendados por amigos
                                </button>
                            </>
                        )}
                    </div>

                    {nominateError && (
                        <div className="small text-danger px-3 py-2 rounded-3" style={{ background: 'rgba(239, 68, 68, 0.12)', border: '1px solid rgba(239, 68, 68, 0.3)' }}>
                            {nominateError}
                        </div>
                    )}

                    {/* Grilla de resultados (2 columnas) */}
                    <div className="wp-nom-results-scroll">
                        {isSearchingCatalog && catalogResults.length === 0 ? (
                            <div className="py-5 text-center text-secondary small d-flex align-items-center justify-content-center gap-2">
                                <Loader2 size={16} style={{ animation: 'spin 1s linear infinite' }} />
                                Buscando animes en el catálogo...
                            </div>
                        ) : catalogResults.length === 0 ? (
                            <div className="py-5 text-center text-secondary small">
                                No encontramos animes con esa combinación de filtros.
                            </div>
                        ) : (
                            <div className="wp-nom-results-grid">
                                {catalogResults.map((anime: ApiAnimeData) => {
                                    const alreadyNominated = candidates.some((c) => c.anime_id === anime.mal_id)
                                    const isBusy = isNominatingId === anime.mal_id
                                    const animeGenres = Array.isArray(anime.genres) ? anime.genres.slice(0, 2) : []
                                    return (
                                        <div
                                            key={anime.mal_id}
                                            className={`wp-nom-card ${alreadyNominated ? 'is-nominated' : ''}`}
                                        >
                                            <img
                                                src={anime.image_url}
                                                alt={anime.title}
                                                className="wp-nom-poster"
                                            />
                                            <div className="wp-nom-card-info">
                                                <strong className="wp-nom-card-title" title={anime.title}>
                                                    {anime.title}
                                                </strong>
                                                <div className="wp-nom-card-meta">
                                                    <span className="wp-nom-score">★ {anime.score ? Number(anime.score).toFixed(2) : '—'}</span>
                                                    {anime.type && <span>· {anime.type}</span>}
                                                    {anime.season_year && <span>· {anime.season_year}</span>}
                                                    {anime.episodes && <span>· {anime.episodes} eps</span>}
                                                </div>
                                                {animeGenres.length > 0 && (
                                                    <div className="wp-nom-card-genres">
                                                        {animeGenres.map((g) => (
                                                            <span key={g} className="wp-nom-genre-tag">
                                                                {g}
                                                            </span>
                                                        ))}
                                                    </div>
                                                )}
                                            </div>

                                            <button
                                                type="button"
                                                disabled={alreadyNominated || isBusy}
                                                onClick={() => handleNominateAnime(anime.mal_id)}
                                                className={`wp-nom-action-btn ${alreadyNominated ? 'is-done' : ''}`}
                                            >
                                                {alreadyNominated ? (
                                                    <>
                                                        <Check size={13} /> En sala
                                                    </>
                                                ) : isBusy ? (
                                                    <Loader2 size={13} style={{ animation: 'spin 1s linear infinite' }} />
                                                ) : (
                                                    <>
                                                        <Plus size={13} /> Postular
                                                    </>
                                                )}
                                            </button>
                                        </div>
                                    )
                                })}
                            </div>
                        )}
                    </div>

                    {/* Paginación + Cerrar */}
                    <div className="wp-nom-footer">
                        <div className="d-flex align-items-center gap-2">
                            <button
                                type="button"
                                className="wp-nom-page-btn"
                                disabled={nominatePage <= 1 || isSearchingCatalog}
                                onClick={() => setNominatePage((p) => Math.max(1, p - 1))}
                            >
                                Anterior
                            </button>
                            <span className="small text-secondary font-mono">
                                Pág. {nominatePage} / {catalogTotalPages}
                            </span>
                            <button
                                type="button"
                                className="wp-nom-page-btn"
                                disabled={nominatePage >= catalogTotalPages || isSearchingCatalog}
                                onClick={() => setNominatePage((p) => Math.min(catalogTotalPages, p + 1))}
                            >
                                Siguiente
                            </button>
                        </div>

                        <button
                            type="button"
                            className="ml-btn ml-btn-sm"
                            onClick={() => setShowNominateModal(false)}
                        >
                            Listo
                        </button>
                    </div>
                </div>
            </Dialogo>

            {/* Modal de Ajustes de la Sala Grupal (Solo Creador/Anfitrión) */}
            <Dialogo
                abierto={showSettingsModal}
                onCerrar={() => {
                    setShowSettingsModal(false)
                    setMemberToKick(null)
                    setShowDissolveConfirm(false)
                    setSettingsFeedback(null)
                }}
                etiqueta="Ajustes de la Sala Grupal"
                ancho={520}
            >
                <div className="p-4 d-flex flex-column gap-3">
                    <div className="d-flex align-items-center justify-content-between">
                        <div>
                            <h3 className="h6 fw-bold text-white mb-0.5">Ajustes de la Lista Grupal</h3>
                            <p className="small text-secondary mb-0">
                                Gestiona los criterios de postulación y la administración de la sala.
                            </p>
                        </div>
                    </div>

                    {/* Selector de Subvistas de Ajustes */}
                    <div className="wp-settings-nav">
                        <button
                            type="button"
                            onClick={() => {
                                setSettingsTab('criterios')
                                setSettingsFeedback(null)
                            }}
                            className={`wp-settings-tab-btn ${settingsTab === 'criterios' ? 'active' : ''}`}
                        >
                            <SlidersHorizontal size={13} />
                            <span>Criterios</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => {
                                setSettingsTab('sala')
                                setSettingsFeedback(null)
                            }}
                            className={`wp-settings-tab-btn ${settingsTab === 'sala' ? 'active' : ''}`}
                        >
                            <Users size={13} />
                            <span>Sala y Miembros ({roomMembers.length})</span>
                        </button>
                    </div>

                    {settingsFeedback && (
                        <div
                            className={`small p-2.5 rounded-3 d-flex align-items-center gap-2 ${
                                settingsFeedback.startsWith('✓')
                                    ? 'text-success bg-success-subtle border border-success'
                                    : 'text-danger bg-danger-subtle border border-danger'
                            }`}
                            style={{ fontSize: '0.8rem' }}
                        >
                            {settingsFeedback.startsWith('✓') ? <CheckCircle2 size={14} /> : <AlertTriangle size={14} />}
                            <span>{settingsFeedback}</span>
                        </div>
                    )}

                    {/* SUBVISTA 1: CRITERIOS */}
                    {settingsTab === 'criterios' && (
                        <div className="d-flex flex-column gap-3">
                            <p className="small text-secondary mb-0" style={{ fontSize: '0.82rem' }}>
                                Configura qué tipos de animes se deben postular para que los miembros sigan esta guía al nominar.
                            </p>

                            <div>
                                <label className="form-label small text-white fw-semibold mb-1">
                                    Duración de Capítulos
                                </label>
                                <input
                                    type="text"
                                    value={criteriaDuration}
                                    onChange={(e) => setCriteriaDuration(e.target.value)}
                                    placeholder="Ej: 1-13 caps, 1-28 caps, Series cortas"
                                    className="form-control text-white wp-input"
                                />
                            </div>

                            <div>
                                <label className="form-label small text-white fw-semibold mb-1">
                                    Géneros Preferidos / Permitidos
                                </label>
                                <input
                                    type="text"
                                    value={criteriaGenres}
                                    onChange={(e) => setCriteriaGenres(e.target.value)}
                                    placeholder="Ej: Sci-Fi, Fantasía, Romance, Misterio"
                                    className="form-control text-white wp-input"
                                />
                            </div>

                            <div className="row g-2">
                                <div className="col-6">
                                    <label className="form-label small text-white fw-semibold mb-1">
                                        Rango de Años
                                    </label>
                                    <input
                                        type="text"
                                        value={criteriaYears}
                                        onChange={(e) => setCriteriaYears(e.target.value)}
                                        placeholder="Ej: 2010-2026 o Clásicos"
                                        className="form-control text-white wp-input"
                                    />
                                </div>
                                <div className="col-6">
                                    <label className="form-label small text-white fw-semibold mb-1">
                                        Formato Permitido
                                    </label>
                                    <select
                                        value={criteriaFormat}
                                        onChange={(e) => setCriteriaFormat(e.target.value)}
                                        className="form-select text-white wp-input"
                                    >
                                        <option value="Cualquiera">Cualquier formato</option>
                                        <option value="TV">Series TV</option>
                                        <option value="Movie">Películas</option>
                                        <option value="OVA">OVAs / Especiales</option>
                                    </select>
                                </div>
                            </div>

                            <div>
                                <label className="form-label small text-white fw-semibold mb-1">
                                    Nota Mínima Sugerida (MyAnimeList)
                                </label>
                                <select
                                    value={criteriaMinScore}
                                    onChange={(e) => setCriteriaMinScore(e.target.value)}
                                    className="form-select text-white wp-input"
                                >
                                    <option value="0">Cualquier puntuación</option>
                                    <option value="7.0">7.0 o superior</option>
                                    <option value="7.5">7.5 o superior (Recomendado)</option>
                                    <option value="8.0">8.0 o superior (Obras maestras)</option>
                                </select>
                            </div>

                            <div className="d-flex justify-content-end gap-2 pt-2 border-top" style={{ borderColor: 'var(--wp-border)' }}>
                                <button
                                    type="button"
                                    onClick={() => setShowSettingsModal(false)}
                                    className="ml-btn ml-btn-fantasma ml-btn-sm"
                                >
                                    Cerrar
                                </button>
                                <button
                                    type="button"
                                    onClick={handleSaveCriteria}
                                    disabled={isSavingSettings}
                                    className="ml-btn ml-btn-acento ml-btn-sm d-flex align-items-center gap-1.5"
                                >
                                    {isSavingSettings ? <Loader2 size={13} className="wp-spinner" /> : <Check size={13} />}
                                    <span>Guardar Criterios</span>
                                </button>
                            </div>
                        </div>
                    )}

                    {/* SUBVISTA 2: SALA */}
                    {settingsTab === 'sala' && (
                        <div className="d-flex flex-column gap-3">
                            {/* Límite Máximo de Miembros */}
                            <div className="wp-settings-section">
                                <label className="form-label small text-white fw-semibold mb-1">
                                    Límite de Miembros Máximo
                                </label>
                                <p className="small text-secondary mb-2" style={{ fontSize: '0.78rem' }}>
                                    Define la cantidad máxima de integrantes permitidos en la sala grupal.
                                </p>
                                <div className="d-flex align-items-center gap-2">
                                    <input
                                        type="number"
                                        min={2}
                                        max={100}
                                        value={roomMaxMembers}
                                        onChange={(e) => setRoomMaxMembers(Math.max(2, Math.min(100, parseInt(e.target.value, 10) || 2)))}
                                        className="form-control text-white wp-input"
                                        style={{ width: '90px' }}
                                    />
                                    <span className="small text-secondary">
                                        ({roomMembers.length} de {roomMaxMembers} cupos ocupados)
                                    </span>
                                    <button
                                        type="button"
                                        onClick={handleSaveMaxMembers}
                                        disabled={isSavingSettings}
                                        className="ml-btn ml-btn-acento ml-btn-sm ms-auto d-flex align-items-center gap-1.5"
                                    >
                                        {isSavingSettings ? <Loader2 size={13} className="wp-spinner" /> : <Check size={13} />}
                                        <span>Guardar Cupo</span>
                                    </button>
                                </div>
                            </div>

                            {/* Gestión de Integrantes & Expulsiones */}
                            <div className="wp-settings-section">
                                <div className="d-flex align-items-center justify-content-between mb-2">
                                    <label className="form-label small text-white fw-semibold mb-0">
                                        Integrantes de la Sala ({roomMembers.length})
                                    </label>
                                    {user && (
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setShowSettingsModal(false)
                                                handleOpenInviteFriendsModal()
                                            }}
                                            className="ml-btn ml-btn-acento ml-btn-sm d-inline-flex align-items-center gap-1 py-1 px-2.5"
                                            style={{ fontSize: '0.73rem' }}
                                        >
                                            <UserPlus size={12} />
                                            <span>Invitar Amigos</span>
                                        </button>
                                    )}
                                </div>

                                <div className="wp-members-manage-list">
                                    {roomMembers.map((m) => {
                                        const isMemberOwner = m.role === 'owner'
                                        return (
                                            <div key={m.id} className="wp-member-manage-row">
                                                <div className="d-flex align-items-center gap-2.5 min-w-0">
                                                    <div className="wp-member-avatar-badge">
                                                        {cleanUserName(m.guest_name).charAt(0).toUpperCase()}
                                                    </div>
                                                    <div className="min-w-0">
                                                        <div className="d-flex align-items-center gap-1.5">
                                                            <span className="small text-white fw-semibold text-truncate">
                                                                {cleanUserName(m.guest_name)}
                                                            </span>
                                                            {isMemberOwner && (
                                                                <span className="wp-badge-owner">
                                                                    <Crown size={10} /> Creador
                                                                </span>
                                                            )}
                                                        </div>
                                                        <span className="small text-secondary d-block" style={{ fontSize: '0.72rem' }}>
                                                            Cap. {m.episodes_watched} • {m.sync_status === 'al_dia' ? 'Al día' : `${m.episodes_behind} atrasado`}
                                                        </span>
                                                    </div>
                                                </div>

                                                {!isMemberOwner && (
                                                    <div>
                                                        {memberToKick?.id === m.id ? (
                                                            <div className="d-flex align-items-center gap-1">
                                                                <button
                                                                    type="button"
                                                                    onClick={() => handleKickMember(m)}
                                                                    disabled={isKickingMember}
                                                                    className="ml-btn ml-btn-sm text-danger"
                                                                    style={{ fontSize: '0.72rem', padding: '0.2rem 0.5rem', borderColor: 'rgba(239, 68, 68, 0.4)' }}
                                                                    title="Confirmar expulsión"
                                                                >
                                                                    {isKickingMember ? <Loader2 size={11} className="wp-spinner" /> : 'Confirmar'}
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => setMemberToKick(null)}
                                                                    className="ml-btn ml-btn-fantasma ml-btn-sm"
                                                                    style={{ fontSize: '0.72rem', padding: '0.2rem 0.4rem' }}
                                                                >
                                                                    Cancelar
                                                                </button>
                                                            </div>
                                                        ) : (
                                                            <button
                                                                type="button"
                                                                onClick={() => setMemberToKick(m)}
                                                                className="ml-btn ml-btn-fantasma ml-btn-sm text-danger d-flex align-items-center gap-1"
                                                                style={{ fontSize: '0.74rem', padding: '0.25rem 0.55rem' }}
                                                                title={`Expulsar a ${cleanUserName(m.guest_name)}`}
                                                            >
                                                                <UserMinus size={12} />
                                                                <span>Expulsar</span>
                                                            </button>
                                                        )}
                                                    </div>
                                                )}
                                            </div>
                                        )
                                    })}
                                </div>
                            </div>

                            {/* Zona de Peligro: Disolver Sala */}
                            <div className="wp-danger-zone">
                                <div className="d-flex align-items-start gap-2.5">
                                    <ShieldAlert size={18} className="text-danger flex-shrink-0 mt-0.5" />
                                    <div className="flex-1">
                                        <h4 className="small fw-bold text-white mb-1">Zona de Peligro</h4>
                                        <p className="small text-secondary mb-2" style={{ fontSize: '0.78rem' }}>
                                            Disolver esta lista grupal borrará definitivamente las votaciones, historial de chat y expulsará a todos los integrantes.
                                        </p>
                                        <button
                                            type="button"
                                            onClick={() => setShowDissolveConfirm(true)}
                                            className="ml-btn ml-btn-sm text-danger d-flex align-items-center gap-1.5"
                                            style={{ borderColor: 'rgba(239, 68, 68, 0.4)', background: 'rgba(239, 68, 68, 0.1)' }}
                                        >
                                            <Trash2 size={13} />
                                            <span>Disolver Lista Grupal</span>
                                        </button>
                                    </div>
                                </div>
                            </div>
                        </div>
                    )}
                </div>
            </Dialogo>

            {/* Modal de Confirmación para Disolver la Sala */}
            <Dialogo
                abierto={showDissolveConfirm}
                onCerrar={() => setShowDissolveConfirm(false)}
                etiqueta="Confirmar Disolución de Sala"
                ancho={420}
            >
                <div className="p-4 d-flex flex-column gap-3">
                    <div className="d-flex align-items-center gap-3">
                        <div
                            className="d-flex align-items-center justify-content-center flex-shrink-0 rounded-circle"
                            style={{ width: '42px', height: '42px', background: 'rgba(239, 68, 68, 0.15)', color: '#f87171' }}
                        >
                            <Trash2 size={20} />
                        </div>
                        <div>
                            <h3 className="h6 fw-bold text-white mb-1">¿Disolver esta Lista Grupal?</h3>
                            <p className="small text-secondary mb-0">
                                Esta acción es <strong className="text-white">irreversible</strong>. Se eliminará permanentemente la sala <span className="text-white fw-bold">"{room?.name}"</span> y todos sus datos.
                            </p>
                        </div>
                    </div>

                    <div className="d-flex justify-content-end gap-2 pt-2 border-top" style={{ borderColor: 'var(--wp-border)' }}>
                        <button
                            type="button"
                            onClick={() => setShowDissolveConfirm(false)}
                            className="ml-btn ml-btn-fantasma ml-btn-sm"
                            disabled={isDissolving}
                        >
                            Cancelar
                        </button>
                        <button
                            type="button"
                            onClick={handleDissolveRoom}
                            disabled={isDissolving}
                            className="ml-btn ml-btn-sm text-white d-flex align-items-center gap-1.5"
                            style={{ background: '#dc2626', borderColor: '#dc2626' }}
                        >
                            {isDissolving ? <Loader2 size={13} className="wp-spinner" /> : <Trash2 size={13} />}
                            <span>Sí, Disolver Sala</span>
                        </button>
                    </div>
                </div>
            </Dialogo>

            {/* Modal Agendar Sesión */}
            <Dialogo
                abierto={showScheduleModal}
                onCerrar={() => setShowScheduleModal(false)}
                etiqueta="Agendar Próxima Sesión"
                ancho={440}
            >
                <form
                    onSubmit={(e) => {
                        e.preventDefault()
                        scheduleSession(scheduleDate || null, scheduleNotes)
                        setShowScheduleModal(false)
                    }}
                    className="p-4 d-flex flex-column gap-3"
                >
                    <div>
                        <h3 className="h6 fw-bold text-white mb-1">Agendar Próxima Sesión</h3>
                        <p className="small text-secondary mb-0">
                            Coordina día, hora y notas para ver los siguientes capítulos juntos.
                        </p>
                    </div>

                    <div>
                        <label className="form-label small text-white fw-semibold mb-1">Fecha y Hora</label>
                        <input
                            type="datetime-local"
                            value={scheduleDate}
                            onChange={(e) => setScheduleDate(e.target.value)}
                            className="form-control text-white"
                            style={{ background: 'var(--wp-surface-2)', border: '1px solid var(--wp-border)', borderRadius: '12px' }}
                        />
                    </div>

                    <div>
                        <label className="form-label small text-white fw-semibold mb-1">Notas / Plataforma</label>
                        <textarea
                            rows={3}
                            value={scheduleNotes}
                            onChange={(e) => setScheduleNotes(e.target.value)}
                            placeholder="Ej: Nos conectamos por Discord a las 21:00 hs para ver capítulos 4 y 5."
                            className="form-control text-white"
                            style={{ background: 'var(--wp-surface-2)', border: '1px solid var(--wp-border)', borderRadius: '12px' }}
                        />
                    </div>

                    <div className="d-flex justify-content-end gap-2 pt-2 border-top" style={{ borderColor: 'var(--wp-border)' }}>
                        <button
                            type="button"
                            onClick={() => setShowScheduleModal(false)}
                            className="ml-btn ml-btn-fantasma ml-btn-sm"
                        >
                            Cancelar
                        </button>
                        <button type="submit" className="ml-btn ml-btn-acento ml-btn-sm">
                            Guardar Sesión
                        </button>
                    </div>
                </form>
            </Dialogo>

            {/* Modal para Invitar Amigos de Animigos a la Lista Grupal (Solo Creador) */}
            <Dialogo
                abierto={showInviteFriendsModal}
                onCerrar={() => setShowInviteFriendsModal(false)}
                etiqueta="Invitar Amigos a la Sala"
                ancho={520}
            >
                <div className="p-4 d-flex flex-column gap-3">
                    <div>
                        <span className="ml-eyebrow">ANFITRIÓN DE LISTA GRUPAL</span>
                        <h3 className="h6 fw-bold text-white mb-1 d-flex align-items-center gap-2">
                            <UserPlus size={16} style={{ color: 'var(--wp-accent, #a78bfa)' }} />
                            <span>Invitar Amigos a "{room?.name}"</span>
                        </h3>
                        <p className="small text-secondary mb-0" style={{ fontSize: '0.78rem' }}>
                            Selecciona a tus amigos para sumarlos directamente a esta sala y enviarles una notificación con acceso directo.
                        </p>
                    </div>

                    {/* Código rápido por si también quiere copiarlo */}
                    {room?.invite_code && (
                        <div
                            className="d-flex align-items-center justify-content-between gap-2 p-2.5 rounded-3"
                            style={{
                                background: 'rgba(255, 255, 255, 0.03)',
                                border: '1px solid rgba(255, 255, 255, 0.08)',
                            }}
                        >
                            <div className="small">
                                <span className="text-secondary">Código de invitación: </span>
                                <strong className="text-white font-mono">{room.invite_code}</strong>
                            </div>
                            <button
                                type="button"
                                onClick={() => handleCopy(room.invite_code)}
                                className="ml-btn ml-btn-fantasma ml-btn-sm d-inline-flex align-items-center gap-1.5 py-1 px-2.5"
                                style={{ fontSize: '0.74rem' }}
                            >
                                {copiedCode === room.invite_code ? <Check size={12} /> : <Share2 size={12} />}
                                <span>{copiedCode === room.invite_code ? 'Enlace copiado' : 'Copiar enlace'}</span>
                            </button>
                        </div>
                    )}

                    {/* Buscador local entre amigos */}
                    {myFriends.length > 0 && (
                        <div className="position-relative">
                            <Search
                                size={14}
                                className="position-absolute text-secondary"
                                style={{ left: 12, top: '50%', transform: 'translateY(-50%)' }}
                            />
                            <input
                                type="text"
                                placeholder="Filtrar mis amigos..."
                                value={inviteFriendQuery}
                                onChange={(e) => setInviteFriendQuery(e.target.value)}
                                className="form-control text-white wp-input"
                                style={{ paddingLeft: 34, paddingRight: inviteFriendQuery ? 32 : 12, fontSize: '0.82rem' }}
                            />
                            {inviteFriendQuery && (
                                <button
                                    type="button"
                                    onClick={() => setInviteFriendQuery('')}
                                    className="btn btn-sm p-0 text-secondary border-0 position-absolute"
                                    style={{ right: 12, top: '50%', transform: 'translateY(-50%)' }}
                                >
                                    <X size={13} />
                                </button>
                            )}
                        </div>
                    )}

                    {inviteFeedback && (
                        <div
                            className={`small p-2.5 rounded-3 d-flex align-items-center gap-2 ${
                                inviteFeedback.isError
                                    ? 'text-danger bg-danger-subtle border border-danger'
                                    : 'text-success bg-success-subtle border border-success'
                            }`}
                            style={{ fontSize: '0.78rem' }}
                        >
                            {inviteFeedback.isError ? <AlertTriangle size={14} /> : <CheckCircle2 size={14} />}
                            <span>{inviteFeedback.text}</span>
                        </div>
                    )}

                    {/* Lista de amigos del creador */}
                    <div
                        className="d-flex flex-column gap-2"
                        style={{ maxHeight: '320px', overflowY: 'auto' }}
                    >
                        {loadingMyFriends ? (
                            <div className="text-center py-4 text-secondary small">
                                <Loader2 size={18} className="wp-spinner me-2" />
                                <span>Cargando tu lista de amigos...</span>
                            </div>
                        ) : myFriends.length === 0 ? (
                            <div
                                className="p-3 rounded-3 text-center text-secondary small"
                                style={{
                                    background: 'rgba(255, 255, 255, 0.02)',
                                    border: '1px dashed rgba(255, 255, 255, 0.1)',
                                }}
                            >
                                Aún no tienes amigos confirmados en tu perfil. Puedes agregarlos desde{' '}
                                <a
                                    href="/perfil"
                                    onClick={(e) => {
                                        e.preventDefault()
                                        setShowInviteFriendsModal(false)
                                        navigate('/perfil')
                                    }}
                                    className="text-white fw-semibold"
                                >
                                    Mi Perfil → Amigos
                                </a>{' '}
                                o compartir el código <strong className="text-white">{room?.invite_code}</strong>.
                            </div>
                        ) : (
                            myFriends
                                .filter((f) => {
                                    const q = inviteFriendQuery.trim().toLowerCase()
                                    if (!q) return true
                                    return (
                                        f.display_name.toLowerCase().includes(q) ||
                                        f.username.toLowerCase().includes(q)
                                    )
                                })
                                .map((friend) => {
                                    const isAlreadyMember = roomMembers.some(
                                        (m) =>
                                            m.guest_token === `user_${friend.id}` ||
                                            m.cleanName.toLowerCase() === friend.display_name.toLowerCase() ||
                                            m.cleanName.toLowerCase() === friend.username.toLowerCase()
                                    )
                                    const isInvitingThis = invitingFriendId === friend.id

                                    return (
                                        <div
                                            key={friend.id}
                                            className="d-flex align-items-center justify-content-between gap-2 p-2.5 rounded-3"
                                            style={{
                                                background: 'rgba(255, 255, 255, 0.03)',
                                                border: '1px solid rgba(255, 255, 255, 0.07)',
                                            }}
                                        >
                                            <div className="d-flex align-items-center gap-2.5 min-w-0">
                                                <img
                                                    src={
                                                        resolveMediaUrl(friend.avatar_url) ||
                                                        resolveMediaUrl(
                                                            '/media/avatars/crunchyroll_classic_collection/classic-hime-avatar-1.webp'
                                                        )
                                                    }
                                                    crossOrigin="anonymous"
                                                    alt={friend.display_name}
                                                    className="rounded-circle flex-shrink-0"
                                                    style={{ width: 38, height: 38, objectFit: 'cover' }}
                                                />
                                                <div className="min-w-0">
                                                    <div className="small fw-bold text-white text-truncate">
                                                        {friend.display_name}
                                                    </div>
                                                    <div
                                                        className="small text-secondary font-mono text-truncate"
                                                        style={{ fontSize: '0.72rem' }}
                                                    >
                                                        @{friend.username}
                                                    </div>
                                                </div>
                                            </div>

                                            <button
                                                type="button"
                                                disabled={isInvitingThis}
                                                onClick={() => handleInviteFriendToRoom(friend)}
                                                className={`ml-btn ml-btn-sm d-inline-flex align-items-center gap-1.5 flex-shrink-0 ${
                                                    isAlreadyMember ? 'ml-btn-fantasma' : 'ml-btn-acento'
                                                }`}
                                                style={{ fontSize: '0.75rem', padding: '0.3rem 0.75rem' }}
                                                title={
                                                    isAlreadyMember
                                                        ? 'Ya está en la sala · Clic para reenviar notificación'
                                                        : `Invitar a ${friend.display_name} a la sala`
                                                }
                                            >
                                                {isInvitingThis ? (
                                                    <Loader2 size={13} className="wp-spinner" />
                                                ) : isAlreadyMember ? (
                                                    <Check size={13} />
                                                ) : (
                                                    <UserPlus size={13} />
                                                )}
                                                <span>{isAlreadyMember ? 'En la sala' : 'Invitar'}</span>
                                            </button>
                                        </div>
                                    )
                                })
                        )}
                    </div>

                    <div
                        className="d-flex justify-content-end pt-2 border-top"
                        style={{ borderColor: 'var(--wp-border)' }}
                    >
                        <button
                            type="button"
                            onClick={() => setShowInviteFriendsModal(false)}
                            className="ml-btn ml-btn-fantasma ml-btn-sm"
                        >
                            Cerrar
                        </button>
                    </div>
                </div>
            </Dialogo>

            <ReportDialog target={reportTarget} onClose={() => setReportTarget(null)} />

            {inspectAnimeMalId && (
                <div
                    className="position-fixed top-0 start-0 w-100 h-100 overflow-auto"
                    style={{ zIndex: 1080, background: 'var(--bg-body, #0b0b10)' }}
                >
                    <AnimeProfileView
                        malId={inspectAnimeMalId}
                        onBack={() => setInspectAnimeMalId(null)}
                        backLabel="Volver a la Lista Grupal"
                        onSelectAnime={(nextMalId) => setInspectAnimeMalId(nextMalId)}
                    />
                </div>
            )}
        </div>
    )
}

export default WatchPartyRoom
