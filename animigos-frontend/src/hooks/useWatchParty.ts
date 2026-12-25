/**
 * Custom Hook Reactivo para Watch Parties y Conteo Grupal de Capítulos
 * Pilar 1.2 (Capa de Lógica / Hooks) y Pilar 3 (Coordinación Grupal en Tiempo Real) de AGENTS.md.
 * 
 * Implementa:
 * - Sincronización en tiempo real del progreso de cada miembro y la meta del grupo.
 * - Heartbeat (ping/pong) periódico para medición de latencia de red en tiempo real.
 * - Reconexión automática con exponential backoff y resincronización delta.
 * - Buffer de chat y reacciones animadas en vivo.
 */

import { useEffect, useRef, useState, useCallback } from 'react'
import { getWsBaseUrl } from '../services/apiConfig'
import type {
    RoomSummary,
    ChatMessage,
    FloatingReaction,
    ConnectionStatus,
} from '../services/watchPartyApi'
import {
    updateMyProgressApi,
    setGroupEpisodeApi,
    scheduleGroupSessionApi,
    voteCandidateApi,
    nominateCandidateApi,
    removeCandidateApi,
    fetchRoomById,
} from '../services/watchPartyApi'

interface UseWatchPartyOptions {
    roomId: string
    userName?: string
    userToken?: string
    enabled?: boolean
}

export function useWatchParty({
    roomId,
    userName = 'Invitado',
    userToken = '',
    enabled = true,
}: UseWatchPartyOptions) {
    const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('connecting')
    const [latencyMs, setLatencyMs] = useState<number | null>(null)
    const [room, setRoom] = useState<RoomSummary | null>(null)
    const [chatMessages, setChatMessages] = useState<ChatMessage[]>([])
    const [floatingReactions, setFloatingReactions] = useState<FloatingReaction[]>([])

    const wsRef = useRef<WebSocket | null>(null)
    const connectionIdRef = useRef<number>(0)
    const reconnectAttemptsRef = useRef<number>(0)
    const reconnectTimeoutRef = useRef<number | null>(null)
    const pingIntervalRef = useRef<number | null>(null)
    const isMountedRef = useRef<boolean>(true)

    const closeCurrentSocket = useCallback(() => {
        if (pingIntervalRef.current) {
            clearInterval(pingIntervalRef.current)
            pingIntervalRef.current = null
        }
        if (reconnectTimeoutRef.current) {
            clearTimeout(reconnectTimeoutRef.current)
            reconnectTimeoutRef.current = null
        }
        if (wsRef.current) {
            const old = wsRef.current
            wsRef.current = null
            old.onopen = null
            old.onmessage = null
            old.onerror = null
            old.onclose = null
            try {
                old.close()
            } catch {
                // noop
            }
        }
    }, [])

    // Función segura para enviar payloads JSON
    const sendJson = useCallback((payload: Record<string, any>) => {
        if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
            wsRef.current.send(JSON.stringify(payload))
            return true
        }
        return false
    }, [])

    // Conexión principal con WebSocket (protegida por generation ID para evitar reconexiones fantasma de salas previas)
    const connect = useCallback(
        (expectedConnId: number) => {
            if (!enabled || !roomId || connectionIdRef.current !== expectedConnId) return

            closeCurrentSocket()

            const wsBase = getWsBaseUrl()
            const params = new URLSearchParams({
                name: userName,
                token: userToken,
            })
            const wsUrl = `${wsBase}/ws/rooms/${roomId}/?${params.toString()}`

            try {
                const socket = new WebSocket(wsUrl)
                wsRef.current = socket

                socket.onopen = () => {
                    if (!isMountedRef.current || connectionIdRef.current !== expectedConnId || wsRef.current !== socket) {
                        socket.close()
                        return
                    }
                    setConnectionStatus('connected')
                    reconnectAttemptsRef.current = 0

                    // Iniciar Heartbeat cada 15 segundos
                    if (pingIntervalRef.current) clearInterval(pingIntervalRef.current)
                    pingIntervalRef.current = window.setInterval(() => {
                        if (
                            connectionIdRef.current === expectedConnId &&
                            wsRef.current === socket &&
                            socket.readyState === WebSocket.OPEN
                        ) {
                            socket.send(JSON.stringify({ action: 'ping', client_time: Date.now() }))
                        }
                    }, 15000)
                }

                socket.onmessage = (event) => {
                    if (!isMountedRef.current || connectionIdRef.current !== expectedConnId || wsRef.current !== socket) {
                        return
                    }
                    try {
                        const data = JSON.parse(event.data)
                        // Descartar cualquier mensaje cuya sala no coincida con el roomId activo
                        if (data.room && data.room.id && String(data.room.id) !== String(roomId)) {
                            return
                        }

                        // 1. Inicialización
                        if (data.type === 'room_init') {
                            if (data.room) setRoom(data.room)
                            setChatMessages((prev) => [
                                ...prev,
                                {
                                    id: `sys-init-${Date.now()}`,
                                    sender: 'Sistema',
                                    text: data.message || `Conectado a la sala en tiempo real.`,
                                    timestamp: Date.now() / 1000,
                                },
                            ])
                        }

                        // 2. Respuesta de Sincronización Delta
                        if (data.type === 'sync_response' || data.type === 'room_state_updated') {
                            if (data.room) setRoom(data.room)
                        }

                        // 3. Progreso de un Miembro Actualizado
                        if (data.type === 'member_progress_updated') {
                            if (data.room) setRoom(data.room)
                        }

                        // 4. Meta Grupal Actualizada
                        if (data.type === 'group_target_updated') {
                            if (data.room) setRoom(data.room)
                        }

                        // 5. Sesión Agendada
                        if (data.type === 'session_scheduled') {
                            if (data.room) setRoom(data.room)
                        }

                        // 6. Miembro se unió / salió / sala disuelta
                        if (data.type === 'room_dissolved') {
                            setRoom(null)
                            setChatMessages((prev) => [
                                ...prev,
                                {
                                    id: `dissolve-${Date.now()}`,
                                    sender: 'Sistema',
                                    text: data.message || 'Esta sala grupal ha sido disuelta por su creador.',
                                    timestamp: Date.now() / 1000,
                                },
                            ])
                        }

                        if (data.type === 'member_joined') {
                            if (data.room) setRoom(data.room)
                            setChatMessages((prev) => [
                                ...prev,
                                {
                                    id: `join-${Date.now()}`,
                                    sender: 'Sistema',
                                    text: `${data.member_name} se unió a la sala.`,
                                    timestamp: data.timestamp || Date.now() / 1000,
                                },
                            ])
                        }

                        if (data.type === 'member_left') {
                            setChatMessages((prev) => [
                                ...prev,
                                {
                                    id: `left-${Date.now()}`,
                                    sender: 'Sistema',
                                    text: `${data.member_name} salió de la sala.`,
                                    timestamp: data.timestamp || Date.now() / 1000,
                                },
                            ])
                        }

                        // 7. Chat en Vivo
                        if (data.type === 'chat_message') {
                            setChatMessages((prev) => [
                                ...prev.slice(-100), // Buffer máximo de 100 mensajes
                                {
                                    id: `chat-${Date.now()}-${Math.random()}`,
                                    sender: data.sender || 'Invitado',
                                    text: data.text || '',
                                    timestamp: data.timestamp || Date.now() / 1000,
                                },
                            ])
                        }

                        // 8. Reacción Flotante en Pantalla
                        if (data.type === 'reaction') {
                            const newReaction: FloatingReaction = {
                                id: `react-${Date.now()}-${Math.random()}`,
                                sender: data.sender || 'Invitado',
                                emoji: data.emoji || '❤️',
                                timestamp: Date.now(),
                                xPos: Math.floor(Math.random() * 80) + 10,
                            }
                            setFloatingReactions((prev) => [...prev.slice(-15), newReaction])

                            // Remover después de 2.8s
                            setTimeout(() => {
                                if (!isMountedRef.current) return
                                setFloatingReactions((prev) => prev.filter((r) => r.id !== newReaction.id))
                            }, 2800)
                        }

                        // 9. Pong / Medición de Latencia
                        if (data.type === 'pong' && data.client_time) {
                            const rtt = Date.now() - data.client_time
                            setLatencyMs(rtt)
                        }

                        // 10. Rate Limit Warning
                        if (data.type === 'rate_limit_exceeded') {
                            setChatMessages((prev) => [
                                ...prev,
                                {
                                    id: `warn-${Date.now()}`,
                                    sender: 'Sistema',
                                    text: `⚠️ ${data.message}`,
                                    timestamp: Date.now() / 1000,
                                },
                            ])
                        }
                    } catch (err) {
                        console.error('Error parseando mensaje WebSocket:', err)
                    }
                }

                socket.onerror = () => {
                    if (!isMountedRef.current || connectionIdRef.current !== expectedConnId || wsRef.current !== socket) {
                        return
                    }
                    setConnectionStatus('reconnecting')
                }

                socket.onclose = () => {
                    if (!isMountedRef.current || connectionIdRef.current !== expectedConnId || wsRef.current !== socket) {
                        return
                    }
                    setConnectionStatus('reconnecting')
                    if (pingIntervalRef.current) {
                        clearInterval(pingIntervalRef.current)
                        pingIntervalRef.current = null
                    }

                    // Reconexión con Exponential Backoff (1s, 2s, 4s, hasta máx 10s)
                    const delay = Math.min(1000 * Math.pow(2, reconnectAttemptsRef.current), 10000)
                    reconnectAttemptsRef.current += 1

                    reconnectTimeoutRef.current = window.setTimeout(() => {
                        if (isMountedRef.current && connectionIdRef.current === expectedConnId) {
                            connect(expectedConnId)
                        }
                    }, delay)
                }
            } catch (e) {
                console.error('Error instanciando WebSocket:', e)
                setConnectionStatus('disconnected')
            }
        },
        [roomId, userName, userToken, enabled, closeCurrentSocket]
    )

    useEffect(() => {
        isMountedRef.current = true
        const connId = ++connectionIdRef.current
        reconnectAttemptsRef.current = 0
        closeCurrentSocket()
        setRoom(null)
        setChatMessages([])
        setFloatingReactions([])
        setLatencyMs(null)

        if (!enabled || !roomId) {
            setConnectionStatus('disconnected')
            return () => {
                connectionIdRef.current += 1
                closeCurrentSocket()
            }
        }

        setConnectionStatus('connecting')
        // Carga inicial HTTP inmediata (con guarda de connId) + conexión WebSocket en paralelo
        fetchRoomById(roomId)
            .then((fresh) => {
                if (isMountedRef.current && connectionIdRef.current === connId && fresh && String(fresh.id) === String(roomId)) {
                    setRoom(fresh)
                }
            })
            .catch(() => {})

        connect(connId)

        return () => {
            connectionIdRef.current += 1
            closeCurrentSocket()
        }
    }, [roomId, enabled, connect, closeCurrentSocket])

    useEffect(() => {
        return () => {
            isMountedRef.current = false
        }
    }, [])

    // ==============================================================
    // Despacho de Acciones de Coordinación Grupal
    // ==============================================================

    const updateMyProgress = useCallback(
        async (episodesWatched: number) => {
            const sent = sendJson({
                action: 'update_progress',
                episodes_watched: episodesWatched,
            })
            if (!sent && roomId) {
                // Fallback HTTP si el socket se encuentra desconectado
                try {
                    const updated = await updateMyProgressApi(roomId, {
                        guest_token: userToken,
                        guest_name: userName,
                        episodes_watched: episodesWatched,
                    })
                    setRoom(updated)
                } catch (e) {
                    console.error('Error actualizando progreso por HTTP:', e)
                }
            }
        },
        [sendJson, roomId, userToken, userName]
    )

    const setGroupTarget = useCallback(
        async (episode: number) => {
            const sent = sendJson({
                action: 'set_group_target',
                episode: episode,
            })
            if (!sent && roomId) {
                try {
                    const updated = await setGroupEpisodeApi(roomId, episode)
                    setRoom(updated)
                } catch (e) {
                    console.error('Error actualizando meta grupal por HTTP:', e)
                }
            }
        },
        [sendJson, roomId]
    )

    const scheduleSession = useCallback(
        async (nextSessionDate: string | null, sessionNotes: string) => {
            const sent = sendJson({
                action: 'schedule_session',
                next_session_date: nextSessionDate,
                session_notes: sessionNotes,
            })
            if (!sent && roomId) {
                try {
                    const updated = await scheduleGroupSessionApi(roomId, {
                        next_session_date: nextSessionDate,
                        session_notes: sessionNotes,
                    })
                    setRoom(updated)
                } catch (e) {
                    console.error('Error agendando sesión por HTTP:', e)
                }
            }
        },
        [sendJson, roomId]
    )

    const sendChat = useCallback(
        (text: string) => {
            if (!text.trim()) return
            sendJson({
                action: 'chat_message',
                text: text.trim(),
            })
        },
        [sendJson]
    )

    const sendReaction = useCallback(
        (emoji: string) => {
            sendJson({
                action: 'reaction',
                emoji,
            })
        },
        [sendJson]
    )

    const voteCandidate = useCallback(
        async (candidateId: string, score: number) => {
            if (!roomId) return
            const cleanScore = Math.max(0, Math.min(10, Math.round(score)))
            try {
                const updated = await voteCandidateApi(roomId, candidateId, cleanScore, userToken, userName)
                if (updated && updated.id) {
                    setRoom(updated)
                } else {
                    const fresh = await fetchRoomById(roomId)
                    setRoom(fresh)
                }
            } catch (e) {
                console.error('Error emitiendo voto vía HTTP:', e)
                // Fallback a WebSocket si HTTP fallara por sesión temporal
                sendJson({
                    action: 'vote_anime',
                    candidate_id: candidateId,
                    interest_score: cleanScore,
                    voter_id: userToken,
                    voter_name: userName,
                })
                throw e
            }
        },
        [sendJson, roomId, userToken, userName]
    )

    const nominateCandidate = useCallback(
        async (animeId: number) => {
            if (!roomId) return
            const updated = await nominateCandidateApi(roomId, animeId, userName)
            if (updated && updated.id) {
                setRoom(updated)
            } else {
                const fresh = await fetchRoomById(roomId)
                setRoom(fresh)
            }
        },
        [roomId, userName]
    )

    const removeCandidate = useCallback(
        async (candidateId: string) => {
            if (!roomId) return
            const updated = await removeCandidateApi(roomId, candidateId, userToken, userName)
            if (updated && updated.id) {
                setRoom(updated)
            } else {
                const fresh = await fetchRoomById(roomId)
                setRoom(fresh)
            }
        },
        [roomId, userToken, userName]
    )

    const refreshRoom = useCallback(() => {
        sendJson({ action: 'sync_request' })
    }, [sendJson])

    return {
        connectionStatus,
        latencyMs,
        room,
        setRoom,
        chatMessages,
        floatingReactions,
        updateMyProgress,
        setGroupTarget,
        scheduleSession,
        voteCandidate,
        nominateCandidate,
        removeCandidate,
        sendChat,
        sendReaction,
        refreshRoom,
    }
}
