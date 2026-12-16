import React, { useEffect, useRef, useState, useCallback } from 'react'
import { Loader2, Pause, Play, SkipBack, SkipForward, X } from 'lucide-react'
import type { MusicalTopEntryItem } from '../../services/musicalTopApi'
import { getCachedVideoSrc, preloadTopVideos } from './musicalTopVideoCache'
import './top-musical.css'

export interface MusicalTopShowPayload {
    title?: string
    items: MusicalTopEntryItem[]
    fadeSeconds?: number
}

interface MusicalTopShowOverlayProps {
    show: MusicalTopShowPayload | null
    onClose: () => void
}

export const MusicalTopShowOverlay: React.FC<MusicalTopShowOverlayProps> = ({ show, onClose }) => {
    const showContainerRef = useRef<HTMLDivElement | null>(null)
    const showVideoRefs = useRef<[HTMLVideoElement | null, HTMLVideoElement | null]>([null, null])
    const showLayerRefs = useRef<[HTMLDivElement | null, HTMLDivElement | null]>([null, null])
    const videoCleanupRefs = useRef<[(() => void) | null, (() => void) | null]>([null, null])

    const [showPaused, setShowPaused] = useState(false)
    const [showFinished, setShowFinished] = useState(false)
    const [bufferingLabel, setBufferingLabel] = useState<string | null>(null)
    const [showOverlayVisible, setShowOverlayVisible] = useState(false)
    const [showOverlayData, setShowOverlayData] = useState<{
        rank: number
        song: string
        artist: string
        meta: string
    } | null>(null)

    const showStateRef = useRef<{
        order: Array<{ it: MusicalTopEntryItem; rank: number }>
        pos: number
        act: 0 | 1
        fadeSecBase: number
        paused: boolean
        fading: boolean
        preIdx: number
        preDone: boolean
        onPreloadReady: (() => void) | null
        tickId: number | null
        rampId: number | null
        finTimeoutId: number | null
    }>({
        order: [],
        pos: 0,
        act: 0,
        fadeSecBase: 3,
        paused: false,
        fading: false,
        preIdx: -1,
        preDone: false,
        onPreloadReady: null,
        tickId: null,
        rampId: null,
        finTimeoutId: null,
    })

    const cleanupVideoSlot = useCallback((slot: 0 | 1) => {
        const fn = videoCleanupRefs.current[slot]
        if (fn) {
            fn()
            videoCleanupRefs.current[slot] = null
        }
    }, [])

    const clearShowTimers = useCallback(() => {
        const st = showStateRef.current
        if (st.tickId) window.clearInterval(st.tickId)
        if (st.rampId) window.clearInterval(st.rampId)
        if (st.finTimeoutId) window.clearTimeout(st.finTimeoutId)
        st.tickId = null
        st.rampId = null
        st.finTimeoutId = null
        st.onPreloadReady = null
        cleanupVideoSlot(0)
        cleanupVideoSlot(1)
    }, [cleanupVideoSlot])

    /**
     * Carga un video en el slot dado, hace seek REAL a startSec y espera a que el navegador
     * tenga buffer disponible en esa posición (seeked + HAVE_FUTURE_DATA / canplay),
     * con timeout de seguridad para evitar congelamientos.
     */
    const prepareVideoSlot = useCallback(
        (
            slot: 0 | 1,
            url: string,
            startSec: number,
            opts: { muted: boolean; volume: number },
            onReady: () => void,
            onFail?: () => void
        ) => {
            cleanupVideoSlot(slot)
            const vid = showVideoRefs.current[slot]
            if (!vid) {
                onFail?.()
                return
            }

            let settled = false
            const finish = (ok: boolean) => {
                if (settled) return
                settled = true
                cleanup()
                if (ok) onReady()
                else onFail?.()
            }

            const onCanPlayAfterSeek = () => {
                if (vid.readyState >= 3) {
                    finish(true)
                }
            }

            const onSeeked = () => {
                if (vid.readyState >= 3) {
                    finish(true)
                } else {
                    vid.addEventListener('canplay', onCanPlayAfterSeek)
                    vid.addEventListener('canplaythrough', onCanPlayAfterSeek)
                }
            }

            const onLoadedMetadata = () => {
                const targetTime =
                    vid.duration && Number.isFinite(vid.duration)
                        ? Math.max(0, Math.min(startSec, Math.max(0, vid.duration - 0.5)))
                        : Math.max(0, startSec)

                if (targetTime > 0.15) {
                    vid.addEventListener('seeked', onSeeked, { once: true })
                    try {
                        vid.currentTime = targetTime
                    } catch {
                        finish(true)
                    }
                } else if (vid.readyState >= 3) {
                    finish(true)
                } else {
                    vid.addEventListener('canplay', onCanPlayAfterSeek)
                    vid.addEventListener('canplaythrough', onCanPlayAfterSeek)
                }
            }

            const onError = () => finish(false)

            // Timeout de seguridad (14s): si ya hay al menos metadatos/frames, reproduce igual; si no, falla limpio
            const timeoutId = window.setTimeout(() => {
                if (vid.readyState >= 2) finish(true)
                else finish(false)
            }, 14000)

            const cleanup = () => {
                window.clearTimeout(timeoutId)
                vid.removeEventListener('loadedmetadata', onLoadedMetadata)
                vid.removeEventListener('seeked', onSeeked)
                vid.removeEventListener('canplay', onCanPlayAfterSeek)
                vid.removeEventListener('canplaythrough', onCanPlayAfterSeek)
                vid.removeEventListener('error', onError)
            }
            videoCleanupRefs.current[slot] = cleanup

            vid.pause()
            vid.muted = opts.muted
            vid.volume = opts.volume
            vid.preload = 'auto'
            vid.addEventListener('loadedmetadata', onLoadedMetadata, { once: true })
            vid.addEventListener('error', onError, { once: true })
            vid.src = getCachedVideoSrc(url)
            vid.load()
        },
        [cleanupVideoSlot]
    )

    const setLayerStyle = (k: 0 | 1, on: boolean, secs: number) => {
        const el = showLayerRefs.current[k]
        if (!el) return
        el.style.transitionDuration = `${secs}s`
        el.classList.toggle('on', on)
    }

    const updateShowOverlay = (entry: { it: MusicalTopEntryItem; rank: number }) => {
        setShowOverlayVisible(false)
        window.setTimeout(() => {
            const { it, rank } = entry
            setShowOverlayData({
                rank,
                song: it.song_title || it.anime_title,
                artist: it.artists_display || '',
                meta: [it.anime_title, it.slug || `${it.theme_type}${it.sequence}`, it.studio]
                    .filter(Boolean)
                    .join('  ·  '),
            })
            setShowOverlayVisible(true)
        }, 320)
    }

    const exitShow = useCallback(() => {
        clearShowTimers()
        showVideoRefs.current.forEach((v) => {
            if (v) {
                v.pause()
                v.removeAttribute('src')
                v.load()
            }
        })
        setShowPaused(false)
        setShowFinished(false)
        setBufferingLabel(null)
        setShowOverlayVisible(false)
        if (document.fullscreenElement) {
            document.exitFullscreen().catch(() => {})
        }
        onClose()
    }, [clearShowTimers, onClose])

    const finishShow = useCallback(
        (secs = 1.4) => {
            const st = showStateRef.current
            st.fading = true
            st.onPreloadReady = null
            setBufferingLabel(null)
            if (st.tickId) window.clearInterval(st.tickId)
            st.tickId = null

            const activeVid = showVideoRefs.current[st.act]
            const durMs = Math.max(0.3, secs) * 1000
            const t0 = performance.now()
            setLayerStyle(st.act, false, secs)
            setShowOverlayVisible(false)

            if (st.rampId) window.clearInterval(st.rampId)
            st.rampId = window.setInterval(() => {
                const p = Math.min(1, (performance.now() - t0) / durMs)
                if (activeVid) activeVid.volume = Math.max(0, 1 - p)
                if (p >= 1) {
                    if (st.rampId) window.clearInterval(st.rampId)
                    st.rampId = null
                    if (activeVid) activeVid.pause()
                    setShowFinished(true)
                    st.finTimeoutId = window.setTimeout(() => exitShow(), 2400)
                }
            }, 40)
        },
        [exitShow]
    )

    /**
     * Precarga el siguiente clip en el <video> inactivo desde el segundo 0 del clip actual.
     * Si el crossfade ya estaba esperando a que termine, dispara el callback de inmediato.
     */
    const preloadShowIndex = useCallback(
        (idx: number) => {
            const st = showStateRef.current
            if (idx < 0 || idx >= st.order.length) return
            if (st.preIdx === idx) return // Ya está precargando o precargado

            st.preIdx = idx
            st.preDone = false
            const standby: 0 | 1 = st.act === 0 ? 1 : 0
            const { it } = st.order[idx]

            prepareVideoSlot(
                standby,
                it.video_url,
                it.start_sec,
                { muted: true, volume: 0 },
                () => {
                    if (st.preIdx !== idx) return
                    const vid = showVideoRefs.current[standby]
                    if (vid) vid.pause()
                    st.preDone = true
                    const pendingCb = st.onPreloadReady
                    if (pendingCb) {
                        st.onPreloadReady = null
                        pendingCb()
                    }
                },
                () => {
                    // Si falló la precarga, marcamos done para que el crossfade no se trabe y pueda avanzar
                    if (st.preIdx !== idx) return
                    st.preDone = true
                    const pendingCb = st.onPreloadReady
                    if (pendingCb) {
                        st.onPreloadReady = null
                        pendingCb()
                    }
                }
            )
        },
        [prepareVideoSlot]
    )

    const crossfadeToNext = useCallback(
        (secs: number) => {
            const st = showStateRef.current
            if (st.pos + 1 >= st.order.length) {
                finishShow(secs)
                return
            }
            st.fading = true
            const oldIdx = st.act
            const nextIdx: 0 | 1 = oldIdx === 0 ? 1 : 0
            const nextEntry = st.order[st.pos + 1]
            const oldVid = showVideoRefs.current[oldIdx]
            const nextVid = showVideoRefs.current[nextIdx]
            if (!nextVid) {
                finishShow(0.5)
                return
            }

            const runBlend = () => {
                setBufferingLabel(null)
                nextVid.muted = false
                nextVid.volume = 0
                try {
                    if (Math.abs(nextVid.currentTime - nextEntry.it.start_sec) > 0.8) {
                        nextVid.currentTime = nextEntry.it.start_sec
                    }
                } catch {
                    // noop
                }
                nextVid.play().catch(() => {})

                const durMs = Math.max(0.06, secs) * 1000
                const t0 = performance.now()
                setLayerStyle(nextIdx, true, secs)
                setLayerStyle(oldIdx, false, secs)
                window.setTimeout(() => updateShowOverlay(nextEntry), durMs * 0.35)

                if (st.rampId) window.clearInterval(st.rampId)
                st.rampId = window.setInterval(() => {
                    const p = Math.min(1, (performance.now() - t0) / durMs)
                    if (oldVid) oldVid.volume = Math.max(0, Math.min(1, Math.cos((p * Math.PI) / 2)))
                    nextVid.volume = Math.max(0, Math.min(1, Math.sin((p * Math.PI) / 2)))
                    if (p >= 1) {
                        if (st.rampId) window.clearInterval(st.rampId)
                        st.rampId = null
                        if (oldVid) oldVid.pause()
                        st.act = nextIdx
                        st.pos += 1
                        st.preIdx = -1
                        st.preDone = false
                        st.fading = false
                        // Precarga inmediata del siguiente clip (aprovechando toda la duración del clip actual)
                        if (st.pos + 1 < st.order.length) {
                            preloadShowIndex(st.pos + 1)
                        }
                    }
                }, 40)
            }

            if (st.preIdx === st.pos + 1 && st.preDone) {
                // Ya estaba 100% precargado y posicionado en start_sec -> cambio instantáneo sin pausa
                runBlend()
            } else if (st.preIdx === st.pos + 1 && !st.preDone) {
                // Ya estaba descargando en segundo plano: NO reiniciar la descarga, solo esperar que termine
                setBufferingLabel(`Cargando #${nextEntry.rank}...`)
                st.onPreloadReady = runBlend
            } else {
                // Caso borde: no había empezado la precarga todavía
                setBufferingLabel(`Cargando #${nextEntry.rank}...`)
                st.onPreloadReady = runBlend
                preloadShowIndex(st.pos + 1)
            }
        },
        [finishShow, preloadShowIndex]
    )

    const startShowAt = useCallback(
        (index: number) => {
            clearShowTimers()
            const st = showStateRef.current
            st.pos = index
            st.fading = false
            st.paused = false
            st.preIdx = -1
            st.preDone = false
            st.onPreloadReady = null
            setShowPaused(false)
            setShowFinished(false)

            if (index >= st.order.length) {
                finishShow(1)
                return
            }

            st.act = 0
            setLayerStyle(0, false, 0)
            setLayerStyle(1, false, 0)
            const v0 = showVideoRefs.current[0]
            const v1 = showVideoRefs.current[1]
            if (v1) v1.pause()
            if (!v0) return

            const entry = st.order[index]
            setBufferingLabel(`Cargando #${entry.rank}...`)

            prepareVideoSlot(
                0,
                entry.it.video_url,
                entry.it.start_sec,
                { muted: false, volume: 1 },
                () => {
                    setBufferingLabel(null)
                    v0.play().catch(() => {})
                    setLayerStyle(0, true, 1.0)
                    updateShowOverlay(entry)

                    // Precargar INMEDIATAMENTE el siguiente clip mientras se reproduce este
                    if (index + 1 < st.order.length) {
                        preloadShowIndex(index + 1)
                    }

                    st.tickId = window.setInterval(() => {
                        if (st.paused || st.fading) return
                        const activeVid = showVideoRefs.current[st.act]
                        if (!activeVid) return
                        const curEntry = st.order[st.pos]
                        if (!curEntry) return

                        // Si el video activo está esperando buffer, no avanzar el corte antes de tiempo
                        if (activeVid.readyState < 3 && !activeVid.ended) return

                        const fadeVal = Math.min(st.fadeSecBase, curEntry.it.length_sec / 2)
                        const rem = curEntry.it.start_sec + curEntry.it.length_sec - activeVid.currentTime

                        // Respaldo por si aún no se disparó la precarga del siguiente
                        if (st.pos + 1 < st.order.length && st.preIdx !== st.pos + 1) {
                            preloadShowIndex(st.pos + 1)
                        }

                        if (rem <= fadeVal || activeVid.ended) {
                            if (st.pos + 1 < st.order.length) {
                                crossfadeToNext(fadeVal)
                            } else {
                                finishShow(fadeVal)
                            }
                        }
                    }, 140)
                },
                () => {
                    // Si el video actual falló al cargar, pasar automáticamente al siguiente para no congelar el Top
                    setBufferingLabel(null)
                    if (index + 1 < st.order.length) {
                        startShowAt(index + 1)
                    } else {
                        finishShow(0.6)
                    }
                }
            )
        },
        [clearShowTimers, crossfadeToNext, finishShow, preloadShowIndex, prepareVideoSlot]
    )

    const toggleShowPause = useCallback(() => {
        const st = showStateRef.current
        st.paused = !st.paused
        setShowPaused(st.paused)
        const v = showVideoRefs.current[st.act]
        if (!v) return
        if (st.paused) v.pause()
        else v.play().catch(() => {})
    }, [])

    const skipShowDelta = useCallback(
        (delta: number) => {
            const st = showStateRef.current
            const nextPos = st.pos + delta
            if (nextPos < 0) startShowAt(0)
            else if (nextPos >= st.order.length) finishShow(0.8)
            else startShowAt(nextPos)
        },
        [finishShow, startShowAt]
    )

    useEffect(() => {
        if (!show || !show.items || show.items.length === 0) return
        const order = show.items.map((it, idx) => ({ it, rank: idx + 1 })).reverse()
        const st = showStateRef.current
        st.order = order
        st.fadeSecBase = show.fadeSeconds ?? 3
        st.pos = 0

        // Precargar en segundo plano TODOS los clips del Top en orden de reproducción (#N -> #1)
        // (aprovecha Blob URLs ya precargados desde Mi Top Musical, o precarga desde el Tablón Social)
        preloadTopVideos(order.map((e) => ({ video_url: e.it.video_url, start_sec: e.it.start_sec })))

        const timer = window.setTimeout(() => {
            showContainerRef.current?.requestFullscreen?.().catch(() => {})
            startShowAt(0)
        }, 60)

        return () => {
            window.clearTimeout(timer)
            clearShowTimers()
            showVideoRefs.current.forEach((v) => {
                if (v) {
                    v.pause()
                    v.removeAttribute('src')
                    v.load()
                }
            })
        }
    }, [show, startShowAt, clearShowTimers])

    useEffect(() => {
        if (!show) return
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                e.preventDefault()
                exitShow()
            } else if (e.key === 'ArrowRight') {
                e.preventDefault()
                skipShowDelta(1)
            } else if (e.key === 'ArrowLeft') {
                e.preventDefault()
                skipShowDelta(-1)
            } else if (e.key === ' ') {
                e.preventDefault()
                toggleShowPause()
            }
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
    }, [show, exitShow, skipShowDelta, toggleShowPause])

    if (!show) return null

    return (
        <div ref={showContainerRef} className="tm-show-overlay">
            <div
                ref={(el) => {
                    showLayerRefs.current[0] = el
                }}
                className="tm-show-layer"
            >
                <video
                    ref={(el) => {
                        showVideoRefs.current[0] = el
                    }}
                    playsInline
                    preload="auto"
                />
            </div>
            <div
                ref={(el) => {
                    showLayerRefs.current[1] = el
                }}
                className="tm-show-layer"
            >
                <video
                    ref={(el) => {
                        showVideoRefs.current[1] = el
                    }}
                    playsInline
                    preload="auto"
                />
            </div>

            {bufferingLabel && !showFinished && (
                <div
                    style={{
                        position: 'absolute',
                        top: 20,
                        left: '50%',
                        transform: 'translateX(-50%)',
                        zIndex: 8,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 8,
                        padding: '0.45rem 0.95rem',
                        borderRadius: 999,
                        background: 'rgba(12, 12, 22, 0.85)',
                        border: '1px solid rgba(255, 77, 125, 0.45)',
                        color: '#f2f2f7',
                        fontSize: '0.84rem',
                        fontWeight: 700,
                        backdropFilter: 'blur(6px)',
                    }}
                >
                    <Loader2 size={15} className="spin" style={{ color: 'var(--theme-acento, #ff4d7d)' }} />
                    {bufferingLabel}
                </div>
            )}

            {showOverlayData && !showFinished && (
                <div className={`tm-show-info ${showOverlayVisible ? 'in' : 'out'}`}>
                    <div className="tm-show-rank">#{showOverlayData.rank}</div>
                    <div>
                        <div className="tm-show-song">{showOverlayData.song}</div>
                        {showOverlayData.artist && (
                            <div className="tm-show-meta" style={{ fontWeight: 600, color: '#fff' }}>
                                {showOverlayData.artist}
                            </div>
                        )}
                        <div className="tm-show-meta">{showOverlayData.meta}</div>
                    </div>
                </div>
            )}

            {showFinished && (
                <div
                    style={{
                        position: 'absolute',
                        inset: 0,
                        display: 'grid',
                        placeItems: 'center',
                        fontWeight: 900,
                        fontSize: 'clamp(2rem, 5vw, 3.8rem)',
                        letterSpacing: '0.14em',
                        color: '#fff',
                        background: 'rgba(0,0,0,0.65)',
                    }}
                >
                    FIN DEL TOP
                </div>
            )}

            <div className="tm-show-controls">
                <button type="button" className="tm-btn" onClick={() => skipShowDelta(-1)} title="Anterior (←)">
                    <SkipBack size={16} />
                </button>
                <button type="button" className="tm-btn" onClick={toggleShowPause} title="Pausar/Reanudar (Espacio)">
                    {showPaused ? <Play size={16} /> : <Pause size={16} />}
                </button>
                <button type="button" className="tm-btn" onClick={() => skipShowDelta(1)} title="Siguiente (→)">
                    <SkipForward size={16} />
                </button>
                <button type="button" className="tm-btn tm-btn-danger" onClick={exitShow} title="Salir (Esc)">
                    <X size={16} /> Salir
                </button>
            </div>
        </div>
    )
}
