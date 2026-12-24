import React, { useEffect, useRef, useState, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { Download, Film, Loader2, Music2, Pause, Play, SkipBack, SkipForward, X } from 'lucide-react'
import {
    fetchMusicalTopRenderStatus,
    resolveThemeAudioUrl,
    resolveTopRenderedVideoUrl,
    triggerMusicalTopRender,
    type MusicalTopEntryItem,
} from '../../services/musicalTopApi'
import './top-musical.css'

export interface MusicalTopShowPayload {
    topId?: string
    title?: string
    items: MusicalTopEntryItem[]
    fadeSeconds?: number
    renderStatus?: 'none' | 'queued' | 'rendering' | 'ready' | 'error'
    renderedVideoUrl?: string | null
}

interface MusicalTopShowOverlayProps {
    show: MusicalTopShowPayload | null
    onClose: () => void
}

/**
 * Reproductor Modo Show híbrido (Opción 1):
 * - Si el Top ya tiene su video MP4 720p renderizado en el servidor -> lo reproduce al instante (<1s, sin cortes).
 * - Mientras el MP4 se renderiza en segundo plano (o en vista previa del editor) -> reproduce inmediatamente
 *   en Modo Audio + Póster HD usando los archivos ligeros .ogg (~3.5 MB) con crossfade real, y ofrece
 *   cambiar al MP4 en 1 clic apenas termina el renderizado.
 */
export const MusicalTopShowOverlay: React.FC<MusicalTopShowOverlayProps> = ({ show, onClose }) => {
    const showContainerRef = useRef<HTMLDivElement | null>(null)
    const audioRefs = useRef<[HTMLAudioElement | null, HTMLAudioElement | null]>([null, null])
    const audioCleanupRefs = useRef<[(() => void) | null, (() => void) | null]>([null, null])

    const [playbackMode, setPlaybackMode] = useState<'mp4' | 'audio'>('audio')
    const [mp4Url, setMp4Url] = useState<string | null>(null)
    const [renderProgress, setRenderProgress] = useState<number>(0)
    const [renderStage, setRenderStage] = useState<string>('')
    const [renderState, setRenderState] = useState<'none' | 'queued' | 'rendering' | 'ready' | 'error'>('none')

    const [showPaused, setShowPaused] = useState(false)
    const [showFinished, setShowFinished] = useState(false)
    const [bufferingLabel, setBufferingLabel] = useState<string | null>(null)
    const [showOverlayVisible, setShowOverlayVisible] = useState(false)
    const [activeEntry, setActiveEntry] = useState<{
        it: MusicalTopEntryItem
        rank: number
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

    const cleanupAudioSlot = useCallback((slot: 0 | 1) => {
        const fn = audioCleanupRefs.current[slot]
        if (fn) {
            fn()
            audioCleanupRefs.current[slot] = null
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
        cleanupAudioSlot(0)
        cleanupAudioSlot(1)
    }, [cleanupAudioSlot])

    const stopAllAudio = useCallback(() => {
        clearShowTimers()
        audioRefs.current.forEach((a) => {
            if (a) {
                a.pause()
                a.removeAttribute('src')
                a.load()
            }
        })
    }, [clearShowTimers])

    const exitShow = useCallback(() => {
        stopAllAudio()
        setShowPaused(false)
        setShowFinished(false)
        setBufferingLabel(null)
        setShowOverlayVisible(false)
        setActiveEntry(null)
        if (document.fullscreenElement) {
            document.exitFullscreen().catch(() => {})
        }
        onClose()
    }, [stopAllAudio, onClose])

    // Consultar / disparar renderizado MP4 en segundo plano cuando el Top tiene topId
    useEffect(() => {
        if (!show) {
            setMp4Url(null)
            setRenderState('none')
            setRenderProgress(0)
            setRenderStage('')
            return
        }

        const initialUrl = resolveTopRenderedVideoUrl(show.renderedVideoUrl)
        if (initialUrl && show.renderStatus === 'ready') {
            setMp4Url(initialUrl)
            setRenderState('ready')
            setRenderProgress(100)
            setPlaybackMode('mp4')
            return
        }

        // Arrancar inmediatamente en Modo Audio (.ogg) sin hacer esperar al usuario
        setPlaybackMode('audio')
        setMp4Url(null)
        setRenderState(show.renderStatus || 'none')

        if (!show.topId) return

        let cancelled = false
        let pollTimer: number | null = null

        const poll = async () => {
            if (cancelled || !show.topId) return
            const st = await fetchMusicalTopRenderStatus(show.topId)
            if (cancelled) return
            setRenderState(st.render_status)
            setRenderProgress(st.render_progress || 0)
            setRenderStage(st.render_stage || '')
            if (st.render_status === 'ready' && st.render_video_url) {
                setMp4Url(resolveTopRenderedVideoUrl(st.render_video_url))
                return
            }
            if (st.render_status === 'queued' || st.render_status === 'rendering') {
                pollTimer = window.setTimeout(poll, 2800)
            }
        }

        // Si el Top aún no estaba renderizado, iniciar el render en segundo plano automáticamente
        if (!show.renderStatus || show.renderStatus === 'none' || show.renderStatus === 'error') {
            triggerMusicalTopRender(show.topId).then((st) => {
                if (cancelled) return
                setRenderState(st.render_status)
                setRenderProgress(st.render_progress || 0)
                setRenderStage(st.render_stage || '')
                if (st.render_status === 'ready' && st.render_video_url) {
                    setMp4Url(resolveTopRenderedVideoUrl(st.render_video_url))
                } else if (st.render_status === 'queued' || st.render_status === 'rendering') {
                    pollTimer = window.setTimeout(poll, 2800)
                }
            })
        } else {
            pollTimer = window.setTimeout(poll, 2200)
        }

        return () => {
            cancelled = true
            if (pollTimer) window.clearTimeout(pollTimer)
        }
    }, [show])

    const prepareAudioSlot = useCallback(
        (
            slot: 0 | 1,
            url: string,
            startSec: number,
            opts: { muted: boolean; volume: number },
            onReady: () => void,
            onFail?: () => void
        ) => {
            cleanupAudioSlot(slot)
            const aud = audioRefs.current[slot]
            if (!aud || !url) {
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

            const onCanPlay = () => {
                if (aud.readyState >= 2) finish(true)
            }
            const onSeeked = () => finish(true)
            const onLoadedMetadata = () => {
                const target =
                    aud.duration && Number.isFinite(aud.duration)
                        ? Math.max(0, Math.min(startSec, Math.max(0, aud.duration - 0.5)))
                        : Math.max(0, startSec)
                if (target > 0.15) {
                    aud.addEventListener('seeked', onSeeked, { once: true })
                    try {
                        aud.currentTime = target
                    } catch {
                        finish(true)
                    }
                } else if (aud.readyState >= 2) {
                    finish(true)
                } else {
                    aud.addEventListener('canplay', onCanPlay)
                }
            }
            const onError = () => finish(false)
            const timeoutId = window.setTimeout(() => {
                if (aud.readyState >= 1) finish(true)
                else finish(false)
            }, 10000)

            const cleanup = () => {
                window.clearTimeout(timeoutId)
                aud.removeEventListener('loadedmetadata', onLoadedMetadata)
                aud.removeEventListener('seeked', onSeeked)
                aud.removeEventListener('canplay', onCanPlay)
                aud.removeEventListener('error', onError)
            }
            audioCleanupRefs.current[slot] = cleanup

            aud.pause()
            aud.muted = opts.muted
            aud.volume = opts.volume
            aud.preload = 'auto'
            aud.addEventListener('loadedmetadata', onLoadedMetadata, { once: true })
            aud.addEventListener('error', onError, { once: true })
            aud.src = url
            aud.load()
        },
        [cleanupAudioSlot]
    )

    const finishAudioShow = useCallback(
        (secs = 1.2) => {
            const st = showStateRef.current
            st.fading = true
            st.onPreloadReady = null
            setBufferingLabel(null)
            if (st.tickId) window.clearInterval(st.tickId)
            st.tickId = null

            const activeAud = audioRefs.current[st.act]
            const durMs = Math.max(0.3, secs) * 1000
            const t0 = performance.now()
            setShowOverlayVisible(false)

            if (st.rampId) window.clearInterval(st.rampId)
            st.rampId = window.setInterval(() => {
                const p = Math.min(1, (performance.now() - t0) / durMs)
                if (activeAud) activeAud.volume = Math.max(0, 1 - p)
                if (p >= 1) {
                    if (st.rampId) window.clearInterval(st.rampId)
                    st.rampId = null
                    if (activeAud) activeAud.pause()
                    setShowFinished(true)
                    st.finTimeoutId = window.setTimeout(() => exitShow(), 2400)
                }
            }, 40)
        },
        [exitShow]
    )

    const preloadShowIndex = useCallback(
        (idx: number) => {
            const st = showStateRef.current
            if (idx < 0 || idx >= st.order.length) return
            if (st.preIdx === idx) return

            st.preIdx = idx
            st.preDone = false
            const nxt = (1 - st.act) as 0 | 1
            const { it } = st.order[idx]
            const audioUrl = resolveThemeAudioUrl(it)

            prepareAudioSlot(
                nxt,
                audioUrl,
                it.start_sec || 0,
                { muted: true, volume: 0 },
                () => {
                    if (st.preIdx !== idx) return
                    st.preDone = true
                    const cb = st.onPreloadReady
                    st.onPreloadReady = null
                    if (cb) cb()
                },
                () => {
                    if (st.preIdx !== idx) return
                    st.preDone = true
                    const cb = st.onPreloadReady
                    st.onPreloadReady = null
                    if (cb) cb()
                }
            )
        },
        [prepareAudioSlot]
    )

    const playShowIndex = useCallback(
        (idx: number) => {
            const st = showStateRef.current
            if (idx < 0 || idx >= st.order.length) return
            clearShowTimers()
            st.pos = idx
            st.fading = false
            st.preIdx = -1
            st.preDone = false

            const entry = st.order[idx]
            const { it, rank } = entry
            const audioUrl = resolveThemeAudioUrl(it)
            const a = st.act
            const aud = audioRefs.current[a]
            if (!aud) return

            setActiveEntry(entry)
            setShowOverlayVisible(true)
            setBufferingLabel(`Cargando #${rank} · ${it.song_title || it.anime_title}...`)

            prepareAudioSlot(
                a,
                audioUrl,
                it.start_sec || 0,
                { muted: false, volume: 1 },
                () => {
                    setBufferingLabel(null)
                    if (!st.paused) {
                        aud.play().catch(() => {})
                    }
                    if (idx + 1 < st.order.length) {
                        preloadShowIndex(idx + 1)
                    }
                    startAudioShowTicker()
                },
                () => {
                    setBufferingLabel(null)
                    if (idx + 1 < st.order.length) {
                        playShowIndex(idx + 1)
                    } else {
                        finishAudioShow(0.8)
                    }
                }
            )
        },
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [clearShowTimers, prepareAudioSlot, preloadShowIndex, finishAudioShow]
    )

    const startAudioShowTicker = useCallback(() => {
        const st = showStateRef.current
        if (st.tickId) window.clearInterval(st.tickId)
        const entry = st.order[st.pos]
        if (!entry) return
        const { it } = entry
        const fade = Math.min(st.fadeSecBase, it.length_sec * 0.45)
        const end = it.start_sec + it.length_sec
        const hasNext = st.pos + 1 < st.order.length

        st.tickId = window.setInterval(() => {
            if (st.paused || st.fading) return
            const activeAud = audioRefs.current[st.act]
            if (!activeAud) return
            const remaining = end - activeAud.currentTime

            if (hasNext && st.preIdx !== st.pos + 1) {
                preloadShowIndex(st.pos + 1)
            }
            if (hasNext && remaining <= fade) {
                doCrossfade(fade)
            } else if (!hasNext && remaining <= Math.min(1.5, Math.max(0.5, fade))) {
                finishAudioShow(Math.min(1.5, Math.max(0.5, fade)))
            }
        }, 120)
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [preloadShowIndex, finishAudioShow])

    const doCrossfade = useCallback(
        (fadeSecs: number) => {
            const st = showStateRef.current
            if (st.fading) return
            st.fading = true
            if (st.tickId) window.clearInterval(st.tickId)
            st.tickId = null

            const nextIdx = st.pos + 1
            const nextEntry = st.order[nextIdx]
            if (!nextEntry) {
                finishAudioShow()
                return
            }

            const runTransition = () => {
                const a = st.act
                const b = (1 - a) as 0 | 1
                const activeAud = audioRefs.current[a]
                const nextAud = audioRefs.current[b]

                setBufferingLabel(null)
                setActiveEntry(nextEntry)
                setShowOverlayVisible(true)

                if (nextAud) {
                    nextAud.muted = false
                    nextAud.volume = 0
                    nextAud.play().catch(() => {})
                }

                const durMs = Math.max(0.15, fadeSecs) * 1000
                const t0 = performance.now()
                if (st.rampId) window.clearInterval(st.rampId)
                st.rampId = window.setInterval(() => {
                    const p = Math.min(1, (performance.now() - t0) / durMs)
                    if (activeAud) activeAud.volume = Math.cos((p * Math.PI) / 2)
                    if (nextAud) nextAud.volume = Math.sin((p * Math.PI) / 2)
                    if (p >= 1) {
                        if (st.rampId) window.clearInterval(st.rampId)
                        st.rampId = null
                        if (activeAud) {
                            activeAud.pause()
                            activeAud.volume = 1
                        }
                        if (nextAud) nextAud.volume = 1
                        st.act = b
                        st.pos = nextIdx
                        st.fading = false
                        st.preIdx = -1
                        st.preDone = false
                        if (nextIdx + 1 < st.order.length) {
                            preloadShowIndex(nextIdx + 1)
                        }
                        startAudioShowTicker()
                    }
                }, 40)
            }

            if (st.preIdx === nextIdx && st.preDone) {
                runTransition()
            } else {
                setBufferingLabel(`Preparando #${nextEntry.rank} · ${nextEntry.it.song_title || nextEntry.it.anime_title}...`)
                st.onPreloadReady = runTransition
                if (st.preIdx !== nextIdx) {
                    preloadShowIndex(nextIdx)
                }
            }
        },
        [finishAudioShow, preloadShowIndex, startAudioShowTicker]
    )

    const toggleShowPause = useCallback(() => {
        const st = showStateRef.current
        st.paused = !st.paused
        setShowPaused(st.paused)
        const aud = audioRefs.current[st.act]
        if (aud) {
            if (st.paused) aud.pause()
            else aud.play().catch(() => {})
        }
    }, [])

    // Iniciar Modo Audio cuando playbackMode === 'audio'
    useEffect(() => {
        if (!show || !show.items.length || playbackMode !== 'audio') {
            stopAllAudio()
            return
        }
        const st = showStateRef.current
        st.order = show.items.map((it, idx) => ({ it, rank: idx + 1 })).reverse()
        st.pos = 0
        st.act = 0
        st.fadeSecBase = show.fadeSeconds ?? 3
        st.paused = false
        st.fading = false
        st.preIdx = -1
        st.preDone = false
        setShowPaused(false)
        setShowFinished(false)

        const t = window.setTimeout(() => {
            playShowIndex(0)
        }, 60)

        return () => {
            window.clearTimeout(t)
            stopAllAudio()
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [show, playbackMode])

    // Atajos de teclado
    useEffect(() => {
        if (!show) return
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') exitShow()
            if (playbackMode !== 'audio') return
            if (e.key === ' ') {
                e.preventDefault()
                toggleShowPause()
            } else if (e.key === 'ArrowRight') {
                const st = showStateRef.current
                if (st.pos + 1 < st.order.length) playShowIndex(st.pos + 1)
            } else if (e.key === 'ArrowLeft') {
                const st = showStateRef.current
                if (st.pos > 0) playShowIndex(st.pos - 1)
            }
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
    }, [show, playbackMode, exitShow, toggleShowPause, playShowIndex])

    if (!show) return null

    const downloadHref = mp4Url ? `${mp4Url}${mp4Url.includes('?') ? '&' : '?'}download=1` : null

    return createPortal(
        <div className="tm-show" ref={showContainerRef}>
            {/* Barra superior de estado / cambio de modo */}
            <div className="tm-show-topbar">
                <div className="d-flex align-items-center gap-2 flex-wrap">
                    <span className="tm-show-title-pill">
                        {playbackMode === 'mp4' ? <Film size={13} /> : <Music2 size={13} />}
                        <span>{show.title || 'Top Musical'}</span>
                    </span>

                    {playbackMode === 'audio' && (renderState === 'queued' || renderState === 'rendering') && (
                        <span className="tm-show-render-pill" title={renderStage || undefined}>
                            <Loader2 size={12} style={{ animation: 'spin 1s linear infinite' }} />
                            <span>Renderizando video MP4 ({renderProgress}%)...</span>
                        </span>
                    )}

                    {playbackMode === 'audio' && mp4Url && (
                        <button
                            type="button"
                            className="tm-show-switch-btn"
                            onClick={() => {
                                stopAllAudio()
                                setPlaybackMode('mp4')
                            }}
                        >
                            <Film size={13} /> Ver Video MP4 listo
                        </button>
                    )}

                    {playbackMode === 'mp4' && (
                        <button
                            type="button"
                            className="tm-show-ctrl-btn"
                            onClick={() => setPlaybackMode('audio')}
                        >
                            <Music2 size={13} /> Modo Audio
                        </button>
                    )}

                    {downloadHref && (
                        <a href={downloadHref} download className="tm-show-ctrl-btn text-decoration-none">
                            <Download size={13} /> Descargar MP4
                        </a>
                    )}
                </div>

                <button type="button" className="tm-show-ctrl-btn" onClick={exitShow}>
                    <X size={14} /> Salir
                </button>
            </div>

            {playbackMode === 'mp4' && mp4Url ? (
                <div className="tm-show-mp4-wrap">
                    <video
                        key={mp4Url}
                        src={mp4Url}
                        controls
                        autoPlay
                        playsInline
                        className="tm-show-mp4-video"
                    />
                </div>
            ) : (
                <>
                    <audio
                        ref={(el) => {
                            audioRefs.current[0] = el
                        }}
                        preload="auto"
                    />
                    <audio
                        ref={(el) => {
                            audioRefs.current[1] = el
                        }}
                        preload="auto"
                    />

                    {/* Lienzo visual HD con póster del anime y ecualizador animado */}
                    <div className="tm-show-audio-stage">
                        {activeEntry?.it.anime_image && (
                            <div
                                className="tm-show-audio-bg"
                                style={{ backgroundImage: `url(${activeEntry.it.anime_image})` }}
                            />
                        )}
                        <div className="tm-show-audio-scrim" />

                        {activeEntry && (
                            <div className={`tm-show-audio-card ${showPaused ? 'is-paused' : ''}`}>
                                <div className="tm-show-audio-poster-wrap">
                                    <img
                                        src={activeEntry.it.anime_image}
                                        alt={activeEntry.it.anime_title}
                                        className="tm-show-audio-poster"
                                    />
                                    <span className="tm-show-audio-rank">#{activeEntry.rank}</span>
                                </div>
                                <div className="tm-show-audio-eq" aria-hidden="true">
                                    <span />
                                    <span />
                                    <span />
                                    <span />
                                    <span />
                                </div>
                            </div>
                        )}
                    </div>

                    {bufferingLabel && !showFinished && (
                        <div
                            style={{
                                position: 'absolute',
                                top: 64,
                                left: '50%',
                                transform: 'translateX(-50%)',
                                zIndex: 9,
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 8,
                                padding: '0.45rem 0.9rem',
                                borderRadius: 999,
                                background: 'rgba(10, 10, 18, 0.85)',
                                border: '1px solid rgba(255, 255, 255, 0.14)',
                                color: '#f4f4fa',
                                fontSize: '0.78rem',
                                fontWeight: 600,
                                backdropFilter: 'blur(8px)',
                            }}
                        >
                            <Loader2 size={14} style={{ animation: 'spin 1s linear infinite' }} />
                            <span>{bufferingLabel}</span>
                        </div>
                    )}

                    <div className={`tm-show-overlay ${showOverlayVisible && activeEntry ? 'visible' : ''}`}>
                        {activeEntry && (
                            <>
                                <div className="tm-show-rank">#{activeEntry.rank}</div>
                                <div>
                                    <div className="tm-show-song">{activeEntry.it.song_title || activeEntry.it.anime_title}</div>
                                    {activeEntry.it.artists_display && (
                                        <div className="tm-show-artist">{activeEntry.it.artists_display}</div>
                                    )}
                                    <div className="tm-show-meta">
                                        {[
                                            activeEntry.it.anime_title,
                                            activeEntry.it.slug || `${activeEntry.it.theme_type}${activeEntry.it.sequence}`,
                                            activeEntry.it.studio,
                                        ]
                                            .filter(Boolean)
                                            .join('  ·  ')}
                                    </div>
                                </div>
                            </>
                        )}
                    </div>

                    <div className="tm-show-controls">
                        <button
                            type="button"
                            className="tm-show-ctrl-btn"
                            onClick={() => {
                                const st = showStateRef.current
                                if (st.pos > 0) playShowIndex(st.pos - 1)
                            }}
                        >
                            <SkipBack size={14} /> Anterior
                        </button>
                        <button type="button" className="tm-show-ctrl-btn" onClick={toggleShowPause}>
                            {showPaused ? <Play size={14} /> : <Pause size={14} />}
                            {showPaused ? 'Reanudar' : 'Pausar'}
                        </button>
                        <button
                            type="button"
                            className="tm-show-ctrl-btn"
                            onClick={() => {
                                const st = showStateRef.current
                                if (st.pos + 1 < st.order.length) playShowIndex(st.pos + 1)
                            }}
                        >
                            Siguiente <SkipForward size={14} />
                        </button>
                    </div>

                    {showFinished && (
                        <div className="tm-show-fin">
                            <span>FIN DEL TOP</span>
                        </div>
                    )}
                </>
            )}
        </div>,
        document.body
    )
}
