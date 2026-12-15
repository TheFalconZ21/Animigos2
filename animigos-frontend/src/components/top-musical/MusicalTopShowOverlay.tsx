import React, { useEffect, useRef, useState, useCallback } from 'react'
import { Pause, Play, SkipBack, SkipForward, X } from 'lucide-react'
import type { MusicalTopEntryItem } from '../../services/musicalTopApi'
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

    const [showPaused, setShowPaused] = useState(false)
    const [showFinished, setShowFinished] = useState(false)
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
        tickId: null,
        rampId: null,
        finTimeoutId: null,
    })

    const clearShowTimers = useCallback(() => {
        const st = showStateRef.current
        if (st.tickId) window.clearInterval(st.tickId)
        if (st.rampId) window.clearInterval(st.rampId)
        if (st.finTimeoutId) window.clearTimeout(st.finTimeoutId)
        st.tickId = null
        st.rampId = null
        st.finTimeoutId = null
    }, [])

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

    const preloadShowIndex = useCallback((idx: number) => {
        const st = showStateRef.current
        if (idx < 0 || idx >= st.order.length) return
        st.preIdx = idx
        st.preDone = false
        const standby: 0 | 1 = st.act === 0 ? 1 : 0
        const vid = showVideoRefs.current[standby]
        if (!vid) return
        const { it } = st.order[idx]
        vid.muted = true
        vid.volume = 0
        vid.src = it.video_url
        vid.load()

        const onCanPlay = () => {
            try {
                vid.currentTime = it.start_sec
            } catch {
                // noop
            }
            vid.pause()
            st.preDone = true
            vid.removeEventListener('canplay', onCanPlay)
        }
        vid.addEventListener('canplay', onCanPlay)
    }, [])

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
                nextVid.muted = false
                nextVid.volume = 0
                try {
                    if (Math.abs(nextVid.currentTime - nextEntry.it.start_sec) > 0.6) {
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
                    }
                }, 40)
            }

            if (st.preIdx === st.pos + 1 && st.preDone) {
                runBlend()
            } else {
                nextVid.muted = true
                nextVid.volume = 0
                nextVid.src = nextEntry.it.video_url
                nextVid.load()
                const onReady = () => {
                    nextVid.removeEventListener('canplay', onReady)
                    try {
                        nextVid.currentTime = nextEntry.it.start_sec
                    } catch {
                        // noop
                    }
                    runBlend()
                }
                nextVid.addEventListener('canplay', onReady)
            }
        },
        [finishShow]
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
            v0.muted = false
            v0.volume = 1
            v0.src = entry.it.video_url
            v0.load()

            const onReady = () => {
                v0.removeEventListener('canplay', onReady)
                try {
                    v0.currentTime = entry.it.start_sec
                } catch {
                    // noop
                }
                v0.play().catch(() => {})
                setLayerStyle(0, true, 1.0)
                updateShowOverlay(entry)

                st.tickId = window.setInterval(() => {
                    if (st.paused || st.fading) return
                    const activeVid = showVideoRefs.current[st.act]
                    if (!activeVid) return
                    const curEntry = st.order[st.pos]
                    if (!curEntry) return
                    const fadeVal = Math.min(st.fadeSecBase, curEntry.it.length_sec / 2)
                    const rem = curEntry.it.start_sec + curEntry.it.length_sec - activeVid.currentTime
                    if (st.pos + 1 < st.order.length && st.preIdx !== st.pos + 1 && rem <= fadeVal + 5) {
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
            }
            v0.addEventListener('canplay', onReady)
        },
        [clearShowTimers, crossfadeToNext, finishShow, preloadShowIndex]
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
