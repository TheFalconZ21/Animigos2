/**
 * Caché y precargador compartido de videos para "Mi Top Musical" y "Modo Show" (Tablón Social).
 *
 * Estrategia dual automática:
 * 1. Primaria (Blob URL en RAM): descarga el WebM por `fetch(..., { mode: 'cors' })` con
 *    progreso en tiempo real y crea un `URL.createObjectURL(blob)`. Cuando el `<video>`
 *    usa un `blob:` en memoria, el seek a cualquier segundo y el crossfade son instantáneos (<10ms).
 * 2. Fallback automático (sin CORS): si el CDN bloquea `fetch` por CORS, usa un pool oculto
 *    de `<video preload="auto" muted>` haciendo seek real al `start_sec` para calentar el buffer
 *    del navegador.
 */

import { useEffect, useState } from 'react'

export type VideoPreloadStatus = 'idle' | 'queued' | 'loading' | 'ready' | 'error'

export interface VideoPreloadEntry {
    url: string
    status: VideoPreloadStatus
    progress: number // 0..100
    blobUrl: string | null
    viaBlob: boolean
    lastUsedAt: number
}

interface QueueItem {
    url: string
    startSec: number
}

const MAX_CONCURRENT = 2
const MAX_CACHED_BLOBS = 25

const cacheMap = new Map<string, VideoPreloadEntry>()
const warmVideoElements = new Map<string, HTMLVideoElement>()
const queue: QueueItem[] = []
const listeners = new Set<() => void>()

let activeDownloads = 0
let corsBlockedDetected = false
let hiddenPoolEl: HTMLDivElement | null = null

function notify() {
    listeners.forEach((fn) => {
        try {
            fn()
        } catch {
            // noop
        }
    })
}

function getHiddenPool(): HTMLDivElement | null {
    if (typeof document === 'undefined') return null
    if (hiddenPoolEl && document.body.contains(hiddenPoolEl)) return hiddenPoolEl
    const el = document.createElement('div')
    el.setAttribute('aria-hidden', 'true')
    el.style.cssText =
        'position:fixed;left:-9999px;top:-9999px;width:1px;height:1px;opacity:0;pointer-events:none;overflow:hidden;'
    document.body.appendChild(el)
    hiddenPoolEl = el
    return el
}

function evictOldestIfNeeded() {
    const blobEntries = Array.from(cacheMap.values()).filter((e) => e.blobUrl)
    if (blobEntries.length <= MAX_CACHED_BLOBS) return
    blobEntries.sort((a, b) => a.lastUsedAt - b.lastUsedAt)
    const toRemove = blobEntries.length - MAX_CACHED_BLOBS
    for (let i = 0; i < toRemove; i++) {
        const victim = blobEntries[i]
        if (victim.blobUrl) {
            URL.revokeObjectURL(victim.blobUrl)
        }
        cacheMap.delete(victim.url)
    }
}

async function preloadViaDomVideo(url: string, startSec: number): Promise<void> {
    const entry = cacheMap.get(url)
    if (!entry) return

    const pool = getHiddenPool()
    if (!pool) {
        entry.status = 'error'
        notify()
        return
    }

    return new Promise<void>((resolve) => {
        const existing = warmVideoElements.get(url)
        if (existing) {
            existing.remove()
            warmVideoElements.delete(url)
        }

        const vid = document.createElement('video')
        vid.muted = true
        vid.playsInline = true
        vid.preload = 'auto'
        pool.appendChild(vid)
        warmVideoElements.set(url, vid)

        let settled = false
        const done = (ok: boolean) => {
            if (settled) return
            settled = true
            window.clearTimeout(timeoutId)
            vid.removeEventListener('loadedmetadata', onMeta)
            vid.removeEventListener('progress', onProgress)
            vid.removeEventListener('canplaythrough', onReady)
            vid.removeEventListener('canplay', onCanPlay)
            vid.removeEventListener('error', onErr)
            entry.status = ok ? 'ready' : 'error'
            entry.progress = ok ? 100 : entry.progress
            entry.viaBlob = false
            entry.lastUsedAt = Date.now()
            notify()
            resolve()
        }

        const onProgress = () => {
            if (vid.duration && Number.isFinite(vid.duration) && vid.buffered.length > 0) {
                try {
                    const end = vid.buffered.end(vid.buffered.length - 1)
                    const pct = Math.min(99, Math.round((end / vid.duration) * 100))
                    if (pct > entry.progress) {
                        entry.progress = pct
                        notify()
                    }
                } catch {
                    // noop
                }
            }
        }

        const onCanPlay = () => {
            if (vid.readyState >= 3) {
                done(true)
            }
        }

        const onReady = () => done(true)
        const onErr = () => done(false)

        const onMeta = () => {
            const target =
                vid.duration && Number.isFinite(vid.duration)
                    ? Math.max(0, Math.min(startSec, Math.max(0, vid.duration - 0.5)))
                    : Math.max(0, startSec)
            if (target > 0.15) {
                try {
                    vid.currentTime = target
                } catch {
                    // noop
                }
            }
            onProgress()
        }

        const timeoutId = window.setTimeout(() => {
            done(vid.readyState >= 2)
        }, 18000)

        vid.addEventListener('loadedmetadata', onMeta)
        vid.addEventListener('progress', onProgress)
        vid.addEventListener('canplay', onCanPlay)
        vid.addEventListener('canplaythrough', onReady)
        vid.addEventListener('error', onErr)
        vid.src = url
        vid.load()
    })
}

async function preloadViaBlobFetch(url: string, startSec: number): Promise<void> {
    const entry = cacheMap.get(url)
    if (!entry) return

    if (corsBlockedDetected) {
        await preloadViaDomVideo(url, startSec)
        return
    }

    try {
        const resp = await fetch(url, { mode: 'cors', credentials: 'omit' })
        if (!resp.ok) {
            throw new Error(`HTTP ${resp.status}`)
        }

        const contentLength = Number(resp.headers.get('content-length') || 0)
        const contentType = resp.headers.get('content-type') || 'video/webm'

        let blob: Blob
        if (resp.body && contentLength > 0) {
            const reader = resp.body.getReader()
            const chunks: Uint8Array[] = []
            let loaded = 0
            let lastNotifiedPct = -1

            while (true) {
                const { done, value } = await reader.read()
                if (done) break
                if (value) {
                    chunks.push(value)
                    loaded += value.byteLength
                    const pct = Math.min(99, Math.round((loaded / contentLength) * 100))
                    if (pct - lastNotifiedPct >= 5) {
                        lastNotifiedPct = pct
                        entry.progress = pct
                        notify()
                    }
                }
            }
            blob = new Blob(chunks as BlobPart[], { type: contentType })
        } else {
            blob = await resp.blob()
        }

        const blobUrl = URL.createObjectURL(blob)
        entry.blobUrl = blobUrl
        entry.status = 'ready'
        entry.progress = 100
        entry.viaBlob = true
        entry.lastUsedAt = Date.now()
        evictOldestIfNeeded()
        notify()
    } catch (err) {
        // Si es error CORS / TypeError de red al hacer fetch, hacemos fallback transparente al pool de <video>
        if (err instanceof TypeError) {
            corsBlockedDetected = true
        }
        await preloadViaDomVideo(url, startSec)
    }
}

function pumpQueue() {
    while (activeDownloads < MAX_CONCURRENT && queue.length > 0) {
        const next = queue.shift()!
        const entry = cacheMap.get(next.url)
        if (!entry || entry.status === 'ready' || entry.status === 'loading') {
            continue
        }
        entry.status = 'loading'
        entry.progress = Math.max(entry.progress, 2)
        entry.lastUsedAt = Date.now()
        activeDownloads += 1
        notify()

        void preloadViaBlobFetch(next.url, next.startSec).finally(() => {
            activeDownloads = Math.max(0, activeDownloads - 1)
            pumpQueue()
        })
    }
}

/**
 * Encola todos los videos de un Top Musical para precargarlos automáticamente en segundo plano.
 */
export function preloadTopVideos(items: Array<{ video_url?: string; start_sec?: number }>) {
    let added = false
    for (const item of items) {
        const url = (item.video_url || '').trim()
        if (!url) continue
        const existing = cacheMap.get(url)
        if (existing) {
            existing.lastUsedAt = Date.now()
            if (existing.status === 'ready' || existing.status === 'loading' || existing.status === 'queued') {
                continue
            }
            existing.status = 'queued'
            existing.progress = 0
        } else {
            cacheMap.set(url, {
                url,
                status: 'queued',
                progress: 0,
                blobUrl: null,
                viaBlob: false,
                lastUsedAt: Date.now(),
            })
        }
        queue.push({ url, startSec: Number(item.start_sec || 0) })
        added = true
    }
    if (added) {
        notify()
        pumpQueue()
    }
}

/**
 * Sube un video al inicio de la cola (por ejemplo cuando el usuario lo selecciona en el editor).
 */
export function prioritizeVideoUrl(url: string, startSec = 0) {
    const clean = (url || '').trim()
    if (!clean) return
    const existing = cacheMap.get(clean)
    if (existing?.status === 'ready' || existing?.status === 'loading') {
        existing.lastUsedAt = Date.now()
        return
    }
    const idx = queue.findIndex((q) => q.url === clean)
    if (idx > 0) {
        const [item] = queue.splice(idx, 1)
        item.startSec = startSec
        queue.unshift(item)
    } else if (idx === -1) {
        cacheMap.set(clean, {
            url: clean,
            status: 'queued',
            progress: 0,
            blobUrl: null,
            viaBlob: false,
            lastUsedAt: Date.now(),
        })
        queue.unshift({ url: clean, startSec })
        notify()
    }
    pumpQueue()
}

/**
 * Devuelve el `blob:` URL si ya está precargado en RAM, o la URL original en caso contrario.
 */
export function getCachedVideoSrc(url: string): string {
    const clean = (url || '').trim()
    if (!clean) return ''
    const entry = cacheMap.get(clean)
    if (entry?.blobUrl) {
        entry.lastUsedAt = Date.now()
        return entry.blobUrl
    }
    return clean
}

export function getVideoPreloadState(url: string): VideoPreloadEntry | null {
    return cacheMap.get((url || '').trim()) || null
}

export function subscribeVideoPreload(listener: () => void): () => void {
    listeners.add(listener)
    return () => {
        listeners.delete(listener)
    }
}

/**
 * Hook reactivo que precarga todos los videos del Top y entrega el estado agregado + mapa por URL.
 */
export function useTopVideosPreload(items: Array<{ video_url?: string; start_sec?: number }>) {
    const [, setTick] = useState(0)

    useEffect(() => {
        return subscribeVideoPreload(() => setTick((t) => t + 1))
    }, [])

    const urlsKey = items.map((i) => `${i.video_url || ''}@${i.start_sec || 0}`).join('|')
    useEffect(() => {
        if (items.length > 0) {
            preloadTopVideos(items)
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [urlsKey])

    let readyCount = 0
    let loadingCount = 0
    let totalProgress = 0
    const uniqueUrls = Array.from(new Set(items.map((i) => (i.video_url || '').trim()).filter(Boolean)))

    for (const u of uniqueUrls) {
        const st = cacheMap.get(u)
        if (st?.status === 'ready') {
            readyCount += 1
            totalProgress += 100
        } else if (st?.status === 'loading') {
            loadingCount += 1
            totalProgress += st.progress
        }
    }

    const total = uniqueUrls.length
    const overallPct = total > 0 ? Math.round(totalProgress / total) : 100

    return {
        total,
        readyCount,
        loadingCount,
        overallPct,
        allReady: total > 0 && readyCount >= total,
        getState: getVideoPreloadState,
        getSrc: getCachedVideoSrc,
    }
}
