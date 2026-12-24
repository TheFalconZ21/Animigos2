import React, { useState, useEffect, useRef, useCallback } from 'react'
import {
    Music2,
    Play,
    Plus,
    Trash2,
    Search,
    Share2,
    Heart,
    Globe,
    Lock,
    Save,
    Copy,
    Check,
    ChevronUp,
    ChevronDown,
    ChevronLeft,
    ChevronRight,
    ArrowLeft,
    ExternalLink,
    Upload,
    Download,
    Sparkles,
    Send,
    Star,
    Trophy,
    ListMusic,
    Library,
    Clock,
    Edit3,
    Loader2,
    Film,
    X,
} from 'lucide-react'
import {
    searchMusicalThemes,
    fetchMusicalTops,
    createMusicalTop,
    updateMusicalTop,
    deleteMusicalTop,
    fetchSharedMusicalTop,
    toggleMusicalTopLike,
    shareMusicalTop,
    startMusicalTopVideoExport,
    fetchMusicalTopVideoExportStatus,
    fetchMusicalTopRenderStatus,
    triggerMusicalTopRender,
    getMusicalTopVideoDownloadUrl,
    resolveThemeAudioUrl,
    hasWatchedMusicalTop,
    markMusicalTopWatched,
    type AnimeThemeItem,
    type MusicalTopCategory,
    type MusicalTopEntryItem,
    type UserMusicalTopItem,
    type VideoExportJobStatus,
} from '../../services/musicalTopApi'
import { useAuth } from '../../context/AuthContext'
import { navigate } from '../../utils/navigation'
import { MusicalTopShowOverlay, type MusicalTopShowPayload } from './MusicalTopShowOverlay'
import './top-musical.css'

interface MiTopMusicalViewProps {
    sharedSlug?: string | null
    onBackToMyTops?: () => void
}

const CLIP_DURATIONS = [5, 8, 10, 12, 15, 20, 25, 30, 45, 60, 90]

function formatSec(t: number): string {
    const safe = Math.max(0, Math.round(t || 0))
    const m = Math.floor(safe / 60)
    const s = safe % 60
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

export const MiTopMusicalView: React.FC<MiTopMusicalViewProps> = ({
    sharedSlug,
    onBackToMyTops,
}) => {
    const { isAuthenticated } = useAuth()

    // Pantalla actual: lista de mis Tops (por defecto), editor de un Top, o vista compartida por enlace
    const [screen, setScreen] = useState<'list' | 'editor' | 'shared'>(
        sharedSlug ? 'shared' : 'list'
    )

    // Lista de Tops del usuario y Top compartido
    const [myTops, setMyTops] = useState<UserMusicalTopItem[]>([])
    const [sharedTop, setSharedTop] = useState<UserMusicalTopItem | null>(null)
    const [activeTopId, setActiveTopId] = useState<string | null>(null)
    const [isLoadingTops, setIsLoadingTops] = useState(true)
    const [isSaving, setIsSaving] = useState(false)
    const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false)

    // Estado editable del Top abierto en el editor
    const [topTitle, setTopTitle] = useState('Mi Top Openings')
    const [topDescription, setTopDescription] = useState('')
    const [topCategory, setTopCategory] = useState<MusicalTopCategory>('OP')
    const [fadeSeconds, setFadeSeconds] = useState<number>(3)
    const [isPublic, setIsPublic] = useState<boolean>(true)
    const [items, setItems] = useState<MusicalTopEntryItem[]>([])
    const [selectedIdx, setSelectedIdx] = useState<number>(-1)
    const [dragFromIdx, setDragFromIdx] = useState<number>(-1)
    const [dragOverIdx, setDragOverIdx] = useState<number>(-1)

    // Dos fuentes de openings/endings dentro del editor: "De mi lista" y "Del catálogo"
    const [themeSource, setThemeSource] = useState<'my_list' | 'catalog'>('my_list')
    const [themeQuery, setThemeQuery] = useState('')
    const [themeTypeFilter, setThemeTypeFilter] = useState<'ALL' | 'OP' | 'ED'>('ALL')
    const [themePage, setThemePage] = useState(1)
    const [themeTotal, setThemeTotal] = useState(0)
    const [themeTotalPages, setThemeTotalPages] = useState(1)
    const [searchResults, setSearchResults] = useState<AnimeThemeItem[]>([])
    const [themeStats, setThemeStats] = useState<{ total_ops: number; total_eds: number }>({
        total_ops: 0,
        total_eds: 0,
    })
    const [isSearchingThemes, setIsSearchingThemes] = useState(false)
    const searchGridRef = useRef<HTMLDivElement | null>(null)

    // Reproductor de vista previa (Audio .ogg instantáneo) + Timeline del momento exacto
    const editorVideoRef = useRef<HTMLAudioElement | null>(null)
    const timelineBarRef = useRef<HTMLDivElement | null>(null)
    const [editorPlayheadPct, setEditorPlayheadPct] = useState(0)
    const segmentStopRef = useRef<number | null>(null)
    const dragOffsetRef = useRef<number | null>(null)

    // Reproductor Modo Show (reutilizable)
    const [activeShow, setActiveShow] = useState<MusicalTopShowPayload | null>(null)
    const [watchedVersion, setWatchedVersion] = useState(0)

    const openTopInShow = useCallback((top: UserMusicalTopItem) => {
        markMusicalTopWatched(top.id, top.updated_at)
        setWatchedVersion((v) => v + 1)
        setActiveShow({
            topId: top.id,
            title: top.title,
            items: top.items,
            fadeSeconds: top.fade_seconds,
            renderStatus: top.render_status,
            renderedVideoUrl: top.render_video_url,
        })
    }, [])

    // Modales: Nuevo Top & Compartir
    const [showNewTopModal, setShowNewTopModal] = useState(false)
    const [newTopTitle, setNewTopTitle] = useState('')
    const [newTopCategory, setNewTopCategory] = useState<MusicalTopCategory>('OP')
    const [shareTargetTop, setShareTargetTop] = useState<UserMusicalTopItem | null>(null)
    const [shareNote, setShareNote] = useState('')
    const [shareFriendUsername, setShareFriendUsername] = useState('')
    const [copiedLink, setCopiedLink] = useState(false)
    const [isSharing, setIsSharing] = useState(false)
    const importInputRef = useRef<HTMLInputElement | null>(null)

    // Modal de exportación de video MP4 (FFmpeg)
    const [exportTarget, setExportTarget] = useState<{
        topId: string
        title: string
        fadeSeconds: number
        items: MusicalTopEntryItem[]
    } | null>(null)
    const [exportIncludeOverlay, setExportIncludeOverlay] = useState(true)
    const [exportJob, setExportJob] = useState<VideoExportJobStatus | null>(null)
    const [isStartingExport, setIsStartingExport] = useState(false)
    const exportPollRef = useRef<number | null>(null)

    // Toast
    const [toastMsg, setToastMsg] = useState<string | null>(null)
    const triggerToast = useCallback((msg: string) => {
        setToastMsg(msg)
        setTimeout(() => setToastMsg(null), 3200)
    }, [])

    const closeExportModal = useCallback(() => {
        if (exportPollRef.current) {
            window.clearInterval(exportPollRef.current)
            exportPollRef.current = null
        }
        setExportTarget(null)
        setExportJob(null)
        setIsStartingExport(false)
    }, [])

    useEffect(() => {
        return () => {
            if (exportPollRef.current) window.clearInterval(exportPollRef.current)
        }
    }, [])

    const handleStartVideoExport = async () => {
        if (!exportTarget) return
        setIsStartingExport(true)
        setExportJob(null)
        try {
            const initial = await startMusicalTopVideoExport(exportTarget.topId, {
                title: exportTarget.title,
                fade_seconds: exportTarget.fadeSeconds,
                include_overlay: exportIncludeOverlay,
                items: exportTarget.items,
            })
            setExportJob(initial)
            if (exportPollRef.current) window.clearInterval(exportPollRef.current)
            exportPollRef.current = window.setInterval(async () => {
                try {
                    const st = await fetchMusicalTopVideoExportStatus(initial.job_id)
                    setExportJob(st)
                    if (st.status === 'ready' || st.status === 'error') {
                        if (exportPollRef.current) {
                            window.clearInterval(exportPollRef.current)
                            exportPollRef.current = null
                        }
                        if (st.status === 'ready') {
                            triggerToast('¡Tu video MP4 está listo! Iniciando descarga...')
                            const a = document.createElement('a')
                            a.href = getMusicalTopVideoDownloadUrl(st.job_id)
                            a.download = st.filename
                            document.body.appendChild(a)
                            a.click()
                            document.body.removeChild(a)
                        }
                    }
                } catch {
                    if (exportPollRef.current) {
                        window.clearInterval(exportPollRef.current)
                        exportPollRef.current = null
                    }
                }
            }, 1200)
        } catch (err: any) {
            triggerToast(err?.message || 'No se pudo iniciar la exportación a MP4')
        } finally {
            setIsStartingExport(false)
        }
    }

    const hydrateEditorFromTop = useCallback((top: UserMusicalTopItem) => {
        setActiveTopId(top.id)
        setTopTitle(top.title)
        setTopDescription(top.description || '')
        setTopCategory(top.category)
        setFadeSeconds(top.fade_seconds ?? 3)
        setIsPublic(top.is_public)
        setItems(top.items || [])
        setSelectedIdx((top.items || []).length > 0 ? 0 : -1)
        setHasUnsavedChanges(false)
        setScreen('editor')
    }, [])

    // Cargar Tops del usuario o vista compartida
    const loadTopsData = useCallback(async () => {
        setIsLoadingTops(true)
        try {
            if (sharedSlug) {
                setScreen('shared')
                const st = await fetchSharedMusicalTop(sharedSlug)
                setSharedTop(st)
            } else if (isAuthenticated) {
                const data = await fetchMusicalTops('all')
                setMyTops(data.my_tops)
            }
        } catch (err: any) {
            triggerToast(err?.message || 'Error al cargar Tops Musicales')
        } finally {
            setIsLoadingTops(false)
        }
    }, [sharedSlug, isAuthenticated, triggerToast])

    useEffect(() => {
        loadTopsData()
    }, [loadTopsData])

    // Polling automático de estado de renderizado MP4 para los Tops activos en cola / renderizando
    const pendingRenderIds = myTops
        .filter((t) => t.render_status === 'queued' || t.render_status === 'rendering')
        .map((t) => t.id)
        .join(',')

    useEffect(() => {
        if (!pendingRenderIds) return
        const ids = pendingRenderIds.split(',').filter(Boolean)
        let cancelled = false

        const pollAll = async () => {
            const updates = await Promise.all(
                ids.map(async (id) => {
                    try {
                        const st = await fetchMusicalTopRenderStatus(id)
                        return { id, st }
                    } catch {
                        return null
                    }
                })
            )
            if (cancelled) return
            setMyTops((prev) =>
                prev.map((t) => {
                    const hit = updates.find((u) => u && u.id === t.id)
                    if (!hit) return t
                    return {
                        ...t,
                        render_status: hit.st.render_status,
                        render_progress: hit.st.render_progress,
                        render_stage: hit.st.render_stage,
                        render_video_url: hit.st.render_video_url,
                        render_file_size: hit.st.render_file_size,
                        render_error: hit.st.render_error,
                    }
                })
            )
        }

        const timer = window.setInterval(pollAll, 3500)
        return () => {
            cancelled = true
            window.clearInterval(timer)
        }
    }, [pendingRenderIds])

    // Al cambiar fuente, búsqueda o tipo, volver a página 1
    useEffect(() => {
        setThemePage(1)
    }, [themeSource, themeQuery, themeTypeFilter])

    // Buscar temas según la fuente activa ("De mi lista" o "Del catálogo"), 50 por página
    useEffect(() => {
        if (screen !== 'editor') return
        const timer = setTimeout(async () => {
            setIsSearchingThemes(true)
            try {
                const res = await searchMusicalThemes({
                    q: themeQuery,
                    type: themeTypeFilter,
                    source: themeSource,
                    page: themePage,
                    pageSize: 50,
                })
                setSearchResults(res.results)
                setThemeTotal(res.total ?? res.results.length)
                setThemeTotalPages(res.total_pages ?? 1)
                if (res.page && res.page !== themePage) {
                    setThemePage(res.page)
                }
                setThemeStats(res.stats)
                if (searchGridRef.current) {
                    searchGridRef.current.scrollTop = 0
                }
            } catch {
                // silencioso
            } finally {
                setIsSearchingThemes(false)
            }
        }, 180)
        return () => clearTimeout(timer)
    }, [themeQuery, themeTypeFilter, themeSource, themePage, screen])

    const currentItem = selectedIdx >= 0 && selectedIdx < items.length ? items[selectedIdx] : null
    const [editorVideoState, setEditorVideoState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
    const [editorReloadNonce, setEditorReloadNonce] = useState(0)

    // Al seleccionar un opening/ending en el Top, darle 100% prioridad de red al <video> activo
    useEffect(() => {
        if (segmentStopRef.current) {
            window.clearInterval(segmentStopRef.current)
            segmentStopRef.current = null
        }
        const vid = editorVideoRef.current
        if (!vid || !currentItem) {
            setEditorVideoState('idle')
            return
        }

        setEditorVideoState('loading')
        vid.pause()
        vid.src = resolveThemeAudioUrl(currentItem)
        vid.load()

        const onMeta = () => {
            if (
                vid.duration &&
                Number.isFinite(vid.duration) &&
                Math.abs(vid.duration - (currentItem.duration_sec || 0)) > 1
            ) {
                const realDur = Math.round(vid.duration * 10) / 10
                setItems((prev) =>
                    prev.map((it, idx) => (idx === selectedIdx ? { ...it, duration_sec: realDur } : it))
                )
            }
            try {
                vid.currentTime = currentItem.start_sec
            } catch {
                // noop
            }
        }
        const onCanPlay = () => setEditorVideoState('ready')
        const onWaiting = () => setEditorVideoState('loading')
        const onError = () => setEditorVideoState('error')

        vid.addEventListener('loadedmetadata', onMeta)
        vid.addEventListener('canplay', onCanPlay)
        vid.addEventListener('playing', onCanPlay)
        vid.addEventListener('waiting', onWaiting)
        vid.addEventListener('error', onError)
        return () => {
            vid.removeEventListener('loadedmetadata', onMeta)
            vid.removeEventListener('canplay', onCanPlay)
            vid.removeEventListener('playing', onCanPlay)
            vid.removeEventListener('waiting', onWaiting)
            vid.removeEventListener('error', onError)
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedIdx, currentItem?.video_url, editorReloadNonce])

    // Actualizar cabezal del timeline
    useEffect(() => {
        if (screen !== 'editor') return
        const id = window.setInterval(() => {
            const vid = editorVideoRef.current
            if (!vid || !currentItem) return
            const dur = vid.duration && Number.isFinite(vid.duration) ? vid.duration : currentItem.duration_sec || 90
            if (dur > 0) {
                setEditorPlayheadPct(Math.min(100, Math.max(0, (vid.currentTime / dur) * 100)))
            }
        }, 180)
        return () => window.clearInterval(id)
    }, [currentItem, screen])

    const updateCurrentItem = (patch: Partial<MusicalTopEntryItem>) => {
        if (selectedIdx < 0) return
        setItems((prev) =>
            prev.map((it, idx) => {
                if (idx !== selectedIdx) return it
                const merged = { ...it, ...patch }
                const maxStart =
                    merged.duration_sec > 0 ? Math.max(0, merged.duration_sec - merged.length_sec) : merged.start_sec
                merged.start_sec = Math.round(Math.max(0, Math.min(merged.start_sec, maxStart)) * 10) / 10
                return merged
            })
        )
        setHasUnsavedChanges(true)
    }

    const handleAddThemeToTop = (theme: AnimeThemeItem) => {
        const newEntry: MusicalTopEntryItem = {
            theme_id: theme.id,
            animethemes_id: theme.animethemes_id,
            mal_id: theme.mal_id,
            anime_title: theme.anime_title,
            anime_image: theme.anime_image,
            studio: theme.studio,
            theme_type: theme.theme_type,
            sequence: theme.sequence,
            slug: theme.slug,
            song_title: theme.song_title,
            artists: theme.artists,
            artists_display: theme.artists_display,
            video_url: theme.video_url,
            audio_url: theme.audio_url,
            animethemes_url: theme.animethemes_url,
            start_sec: 0,
            length_sec: 15,
            duration_sec: 90,
            note: '',
        }
        setItems((prev) => {
            const next = [...prev, newEntry]
            setSelectedIdx(next.length - 1)
            return next
        })
        setHasUnsavedChanges(true)
        triggerToast(`+${theme.slug} "${theme.song_title}" agregado al puesto #${items.length + 1}`)
    }

    const handleSaveActiveTop = async () => {
        if (!activeTopId) return
        setIsSaving(true)
        try {
            const updated = await updateMusicalTop(activeTopId, {
                title: topTitle.trim() || 'Mi Top Musical',
                description: topDescription.trim(),
                category: topCategory,
                fade_seconds: fadeSeconds,
                is_public: isPublic,
                items,
            })
            setMyTops((prev) => prev.map((t) => (t.id === updated.id ? updated : t)))
            setHasUnsavedChanges(false)
            triggerToast('Cambios guardados correctamente')
        } catch (err: any) {
            triggerToast(err?.message || 'No se pudo guardar el Top')
        } finally {
            setIsSaving(false)
        }
    }

    const handleCreateNewTop = async (e: React.FormEvent) => {
        e.preventDefault()
        const titleClean =
            newTopTitle.trim() ||
            (newTopCategory === 'ED'
                ? 'Mi Top Endings'
                : newTopCategory === 'MIX'
                ? 'Mi Top Musical Mixto'
                : 'Mi Top Openings')
        try {
            const created = await createMusicalTop({
                title: titleClean,
                category: newTopCategory,
                fade_seconds: 3,
                is_public: true,
                items: [],
            })
            setMyTops((prev) => [created, ...prev])
            setShowNewTopModal(false)
            setNewTopTitle('')
            hydrateEditorFromTop(created)
            triggerToast(`Nuevo Top "${created.title}" creado`)
        } catch (err: any) {
            triggerToast(err?.message || 'Error al crear nuevo Top')
        }
    }

    const handleDeleteTop = async (top: UserMusicalTopItem) => {
        if (!window.confirm(`¿Eliminar permanentemente "${top.title}"?`)) return
        try {
            await deleteMusicalTop(top.id)
            setMyTops((prev) => prev.filter((t) => t.id !== top.id))
            if (activeTopId === top.id) {
                setActiveTopId(null)
                setScreen('list')
            }
            triggerToast('Top Musical eliminado')
        } catch (err: any) {
            triggerToast(err?.message || 'Error al eliminar')
        }
    }

    const handleBackToList = () => {
        if (hasUnsavedChanges) {
            if (!window.confirm('Tienes cambios sin guardar. ¿Quieres volver a la lista de tus Tops sin guardar?')) {
                return
            }
        }
        setScreen('list')
    }

    const handleMoveItem = (fromIdx: number, toIdx: number) => {
        if (fromIdx < 0 || toIdx < 0 || fromIdx >= items.length || toIdx >= items.length || fromIdx === toIdx) return
        const selectedObj = items[selectedIdx]
        const copy = [...items]
        const [moved] = copy.splice(fromIdx, 1)
        copy.splice(toIdx, 0, moved)
        setItems(copy)
        setSelectedIdx(copy.indexOf(selectedObj))
        setHasUnsavedChanges(true)
    }

    const handleRemoveItemAt = (idxToRemove: number) => {
        const next = items.filter((_, i) => i !== idxToRemove)
        setItems(next)
        if (selectedIdx === idxToRemove) {
            setSelectedIdx(next.length > 0 ? Math.min(idxToRemove, next.length - 1) : -1)
        } else if (selectedIdx > idxToRemove) {
            setSelectedIdx(selectedIdx - 1)
        }
        setHasUnsavedChanges(true)
    }

    // Interacción del Timeline arrastrable
    const timeAtPointer = (clientX: number): number => {
        const bar = timelineBarRef.current
        if (!bar || !currentItem) return 0
        const rect = bar.getBoundingClientRect()
        const dur = currentItem.duration_sec || 90
        return Math.max(0, Math.min(dur, ((clientX - rect.left) / rect.width) * dur))
    }

    const handleTimelinePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
        if (!currentItem) return
        e.currentTarget.setPointerCapture(e.pointerId)
        const t = timeAtPointer(e.clientX)
        const isWin = (e.target as HTMLElement).dataset.role === 'win'
        dragOffsetRef.current = isWin ? t - currentItem.start_sec : currentItem.length_sec / 2
        if (!isWin) {
            updateCurrentItem({ start_sec: t - dragOffsetRef.current })
        }
    }

    const handleTimelinePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
        if (dragOffsetRef.current === null || !currentItem) return
        const t = timeAtPointer(e.clientX)
        updateCurrentItem({ start_sec: t - dragOffsetRef.current })
    }

    const handleTimelinePointerUp = () => {
        if (dragOffsetRef.current === null || !currentItem) return
        dragOffsetRef.current = null
        const vid = editorVideoRef.current
        if (vid) {
            try {
                vid.currentTime = currentItem.start_sec
            } catch {
                // noop
            }
        }
    }

    const handlePreviewSegment = () => {
        const vid = editorVideoRef.current
        if (!vid || !currentItem) return
        if (segmentStopRef.current) {
            window.clearInterval(segmentStopRef.current)
            segmentStopRef.current = null
        }
        try {
            vid.currentTime = currentItem.start_sec
        } catch {
            // noop
        }
        vid.play().catch(() => {})
        const endAt = currentItem.start_sec + currentItem.length_sec
        segmentStopRef.current = window.setInterval(() => {
            if (!editorVideoRef.current) return
            if (editorVideoRef.current.currentTime >= endAt || editorVideoRef.current.ended) {
                editorVideoRef.current.pause()
                if (segmentStopRef.current) {
                    window.clearInterval(segmentStopRef.current)
                    segmentStopRef.current = null
                }
            }
        }, 120)
    }

    const handleExportJson = () => {
        const payload = {
            title: topTitle,
            category: topCategory,
            fade_seconds: fadeSeconds,
            items,
        }
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
        const a = document.createElement('a')
        a.href = URL.createObjectURL(blob)
        a.download = `${(topTitle || 'mi_top_musical').toLowerCase().replace(/[^a-z0-9]+/g, '_')}.json`
        a.click()
    }

    const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0]
        if (!file) return
        try {
            const parsed = JSON.parse(await file.text())
            if (!Array.isArray(parsed.items)) throw new Error('invalid')
            setTopTitle(String(parsed.title || topTitle))
            if (parsed.category && ['OP', 'ED', 'MIX'].includes(parsed.category)) setTopCategory(parsed.category)
            if (typeof parsed.fade_seconds === 'number') setFadeSeconds(parsed.fade_seconds)
            setItems(parsed.items)
            setSelectedIdx(parsed.items.length > 0 ? 0 : -1)
            setHasUnsavedChanges(true)
            triggerToast('JSON importado. Presiona "Guardar" para sincronizar.')
        } catch {
            triggerToast('Archivo JSON no válido')
        }
        e.target.value = ''
    }

    const handleCopyShareLink = (slug: string) => {
        const url = `${window.location.origin}/top-musical/ver/${slug}`
        navigator.clipboard?.writeText(url).catch(() => {})
        setCopiedLink(true)
        triggerToast('Enlace del Top copiado al portapapeles')
        setTimeout(() => setCopiedLink(false), 2000)
    }

    const handleShareSubmit = async (toFriend: boolean) => {
        if (!shareTargetTop) return
        if (toFriend && !shareFriendUsername.trim()) {
            triggerToast('Escribe el @usuario del amigo')
            return
        }
        setIsSharing(true)
        try {
            const res = await shareMusicalTop(shareTargetTop.id, {
                note: shareNote.trim(),
                recipient_username: toFriend ? shareFriendUsername.trim() : undefined,
            })
            triggerToast(res.message)
            setShareNote('')
            setShareFriendUsername('')
            setShareTargetTop(null)
        } catch (err: any) {
            triggerToast(err?.message || 'Error al compartir')
        } finally {
            setIsSharing(false)
        }
    }

    const handleToggleLikeShared = async (top: UserMusicalTopItem) => {
        if (!isAuthenticated) {
            triggerToast('Inicia sesión para dar me gusta')
            return
        }
        try {
            const updated = await toggleMusicalTopLike(top.id)
            setSharedTop(updated)
        } catch (err: any) {
            triggerToast(err?.message || 'Error al dar me gusta')
        }
    }

    const handleCloneSharedTop = async (sourceTop: UserMusicalTopItem) => {
        if (!isAuthenticated) {
            triggerToast('Inicia sesión para clonar este Top en tu cuenta')
            return
        }
        try {
            const cloned = await createMusicalTop({
                title: `${sourceTop.title} (Copia)`,
                description: sourceTop.description,
                category: sourceTop.category,
                fade_seconds: sourceTop.fade_seconds,
                is_public: false,
                items: sourceTop.items,
            })
            setMyTops((prev) => [cloned, ...prev])
            if (onBackToMyTops) onBackToMyTops()
            hydrateEditorFromTop(cloned)
            triggerToast(`Clonado "${sourceTop.title}" en tus Tops Musicales`)
        } catch (err: any) {
            triggerToast(err?.message || 'Error al clonar el Top')
        }
    }

    const activeTopObj = myTops.find((t) => t.id === activeTopId) || null
    const addedThemeIds = new Set(items.map((it) => it.theme_id).filter(Boolean))

    // =========================================================================
    // RENDER: VISTA COMPARTIDA POR ENLACE (/top-musical/ver/<slug>)
    // =========================================================================
    if (screen === 'shared') {
        return (
            <div className="tm-shell">
                <div className="tm-header">
                    <div>
                        <h1 className="tm-title">
                            <Music2 size={24} /> {sharedTop?.title || 'Top Musical Compartido'}
                        </h1>
                        {sharedTop && (
                            <p className="tm-subtitle">
                                Por @{sharedTop.author.username} · {sharedTop.items_count} temas ·{' '}
                                {sharedTop.views_count} vistas · Videos vía AnimeThemes.moe
                            </p>
                        )}
                    </div>
                    <div className="d-flex flex-wrap gap-2">
                        {sharedTop && sharedTop.items.length > 0 && (
                            <>
                                <button
                                    type="button"
                                    className="tm-btn tm-btn-accent"
                                    onClick={() =>
                                        setActiveShow({
                                            topId: sharedTop.id,
                                            title: sharedTop.title,
                                            items: sharedTop.items,
                                            fadeSeconds: sharedTop.fade_seconds,
                                            renderStatus: sharedTop.render_status,
                                            renderedVideoUrl: sharedTop.render_video_url,
                                        })
                                    }
                                >
                                    <Play size={16} /> Reproducir Show ({sharedTop.items.length})
                                </button>
                                <button
                                    type="button"
                                    className="tm-btn"
                                    onClick={() =>
                                        setExportTarget({
                                            topId: sharedTop.id,
                                            title: sharedTop.title,
                                            fadeSeconds: sharedTop.fade_seconds,
                                            items: sharedTop.items,
                                        })
                                    }
                                >
                                    <Film size={15} /> Descargar MP4
                                </button>
                            </>
                        )}
                        {sharedTop && (
                            <button
                                type="button"
                                className="tm-btn"
                                onClick={() => handleToggleLikeShared(sharedTop)}
                            >
                                <Heart
                                    size={15}
                                    fill={sharedTop.liked_by_me ? '#ff4d7d' : 'none'}
                                    color={sharedTop.liked_by_me ? '#ff4d7d' : 'currentColor'}
                                />{' '}
                                {sharedTop.likes_count}
                            </button>
                        )}
                        {sharedTop && isAuthenticated && (
                            <button
                                type="button"
                                className="tm-btn"
                                onClick={() => handleCloneSharedTop(sharedTop)}
                            >
                                <Copy size={15} /> Clonar a Mis Tops
                            </button>
                        )}
                        <button
                            type="button"
                            className="tm-btn"
                            onClick={() => {
                                if (onBackToMyTops) onBackToMyTops()
                                else navigate('/top-musical')
                            }}
                        >
                            <ArrowLeft size={15} /> Ir a Mi Top Musical
                        </button>
                    </div>
                </div>

                {isLoadingTops ? (
                    <div className="tm-card text-center py-5 text-secondary">Cargando Top Musical...</div>
                ) : !sharedTop ? (
                    <div className="tm-card text-center py-5 text-secondary">
                        No se encontró este Top Musical o fue marcado como privado.
                    </div>
                ) : (
                    <div className="tm-card">
                        {sharedTop.description && (
                            <p style={{ color: '#c8c8dc', marginBottom: '1rem' }}>{sharedTop.description}</p>
                        )}
                        <div className="d-flex flex-column gap-2">
                            {sharedTop.items.map((it, idx) => (
                                <div key={`${it.animethemes_id}-${idx}`} className="tm-rank-item">
                                    <span className="tm-rank-num">#{idx + 1}</span>
                                    {it.anime_image && (
                                        <img src={it.anime_image} alt={it.anime_title} className="tm-rank-thumb" />
                                    )}
                                    <div style={{ flex: 1, minWidth: 0 }}>
                                        <div style={{ fontWeight: 700, fontSize: '0.95rem' }}>{it.song_title}</div>
                                        <div style={{ fontSize: '0.8rem', color: '#a5a5bc' }}>
                                            {it.anime_title} ·{' '}
                                            <span className={`tm-badge ${it.theme_type === 'ED' ? 'tm-badge-ed' : 'tm-badge-op'}`}>
                                                {it.slug}
                                            </span>{' '}
                                            {it.artists_display ? `· ${it.artists_display}` : ''}
                                        </div>
                                        {it.note && (
                                            <div style={{ fontSize: '0.78rem', color: '#d8b4fe', marginTop: '0.2rem' }}>
                                                “{it.note}”
                                            </div>
                                        )}
                                    </div>
                                    <div style={{ fontSize: '0.78rem', color: '#9a9ab0', textAlign: 'right' }}>
                                        {formatSec(it.start_sec)} → {formatSec(it.start_sec + it.length_sec)}
                                        <br />
                                        ({it.length_sec}s)
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                )}

                <MusicalTopShowOverlay show={activeShow} onClose={() => setActiveShow(null)} />
                {exportTarget && (
                    <div className="tm-modal-backdrop">
                        <div className="tm-modal" onClick={(e) => e.stopPropagation()}>
                            <div className="d-flex justify-content-between align-items-start gap-2" style={{ marginBottom: '0.45rem' }}>
                                <h3 style={{ margin: 0, fontWeight: 800, fontSize: '1.15rem', display: 'flex', alignItems: 'center', gap: 8 }}>
                                    <Film size={20} style={{ color: 'var(--theme-acento, #ff4d7d)' }} /> Exportar video MP4
                                </h3>
                                <button type="button" className="tm-btn" style={{ padding: '0.25rem 0.45rem' }} onClick={closeExportModal} aria-label="Cerrar">
                                    <X size={16} />
                                </button>
                            </div>
                            <p style={{ fontSize: '0.83rem', color: '#a5a5bc', marginBottom: '0.9rem' }}>
                                Genera un video <strong>720p (.mp4)</strong> con cuenta regresiva{' '}
                                <strong>#{exportTarget.items.length} → #1</strong> y crossfade de {exportTarget.fadeSeconds}s.
                            </p>
                            {!exportJob ? (
                                <>
                                    <label className="d-flex align-items-center gap-2 mb-3" style={{ fontSize: '0.84rem', color: '#e4e4f4', cursor: 'pointer' }}>
                                        <input type="checkbox" checked={exportIncludeOverlay} onChange={(e) => setExportIncludeOverlay(e.target.checked)} />
                                        Incluir rótulo del puesto (#10, canción y anime) en el video
                                    </label>
                                    <div className="d-flex justify-content-end gap-2">
                                        <button type="button" className="tm-btn" onClick={closeExportModal}>Cancelar</button>
                                        <button type="button" className="tm-btn tm-btn-accent" disabled={isStartingExport} onClick={handleStartVideoExport}>
                                            <Film size={15} /> {isStartingExport ? 'Iniciando...' : 'Generar video MP4'}
                                        </button>
                                    </div>
                                </>
                            ) : (
                                <div>
                                    <div className="d-flex justify-content-between align-items-center mb-1" style={{ fontSize: '0.82rem' }}>
                                        <span style={{ color: '#e4e4f4', fontWeight: 600 }}>{exportJob.stage}</span>
                                        <span style={{ color: 'var(--theme-acento, #ff4d7d)', fontWeight: 800 }}>{exportJob.progress}%</span>
                                    </div>
                                    <div style={{ height: 10, borderRadius: 99, background: 'rgba(255,255,255,0.09)', overflow: 'hidden', marginBottom: '0.9rem' }}>
                                        <div style={{ height: '100%', width: `${exportJob.progress}%`, background: exportJob.status === 'error' ? '#fb7185' : 'var(--theme-acento, #ff4d7d)', transition: 'width 0.35s ease' }} />
                                    </div>
                                    {exportJob.status === 'error' && (
                                        <div style={{ fontSize: '0.8rem', color: '#fda4af', marginBottom: '0.9rem' }}>{exportJob.error}</div>
                                    )}
                                    <div className="d-flex justify-content-end gap-2">
                                        <button type="button" className="tm-btn" onClick={closeExportModal}>Cerrar</button>
                                        {exportJob.status === 'ready' && (
                                            <a href={getMusicalTopVideoDownloadUrl(exportJob.job_id)} download={exportJob.filename} className="tm-btn tm-btn-accent" style={{ textDecoration: 'none' }}>
                                                <Download size={15} /> Descargar .mp4
                                            </a>
                                        )}
                                    </div>
                                </div>
                            )}
                        </div>
                    </div>
                )}
                {toastMsg && <div className="tm-toast">{toastMsg}</div>}
            </div>
        )
    }

    // =========================================================================
    // RENDER PRINCIPAL (SIN SELECTOR "MIS TOPS / TOPS DE LA COMUNIDAD")
    // =========================================================================
    return (
        <div className="tm-shell">
            {!isAuthenticated ? (
                <div className="tm-card text-center py-5">
                    <Music2 size={42} className="mb-3" style={{ color: 'var(--theme-acento, #ff4d7d)' }} />
                    <h2 style={{ fontSize: '1.25rem', fontWeight: 800 }}>Inicia sesión para crear tus Tops Musicales</h2>
                    <p style={{ color: '#9a9ab0', maxWidth: 480, margin: '0.5rem auto 1rem' }}>
                        Arma múltiples rankings de Openings y Endings desde Mi Lista o el Catálogo con fragmentos cronometrados, crossfade y compártelos en el Tablón Social.
                    </p>
                </div>
            ) : screen === 'list' ? (
                /* =============================================================
                   VISTA 1: LISTA DE TOPS DEL USUARIO (POR DEFECTO VACÍA)
                   ============================================================= */
                <>
                    <div className="tm-header">
                        <div>
                            <span className="tm-eyebrow">MI ESPACIO</span>
                            <h1 className="tm-title">Mi Top Musical</h1>
                            <p className="tm-subtitle">
                                Crea tus rankings personales de Openings y Endings con fragmentos cronometrados y compártelos en el Tablón Social.
                            </p>
                        </div>
                        <button
                            type="button"
                            className="tm-btn tm-btn-accent"
                            onClick={() => setShowNewTopModal(true)}
                        >
                            <Plus size={16} /> Nuevo Top Musical
                        </button>
                    </div>

                    {isLoadingTops ? (
                        <div className="tm-card text-center py-5 text-secondary">Cargando tus Tops Musicales...</div>
                    ) : myTops.length === 0 ? (
                        <div className="tm-card tm-empty-state">
                            <div className="tm-empty-icon">
                                <ListMusic size={40} />
                            </div>
                            <h2 style={{ fontSize: '1.3rem', fontWeight: 800, marginBottom: '0.45rem' }}>
                                Aún no tienes ningún Top Musical
                            </h2>
                            <p style={{ color: '#a5a5bc', maxWidth: 500, margin: '0 auto 1.35rem', fontSize: '0.9rem' }}>
                                Crea tu primer Top de Openings o Endings. Podrás elegir temas directamente{' '}
                                <strong>de tu lista</strong> (ordenados por tu nota) o <strong>del catálogo</strong>{' '}
                                (ordenados por ranking MAL), ajustar el momento exacto de cada video y reproducirlo en Modo Show.
                            </p>
                            <button
                                type="button"
                                className="tm-btn tm-btn-accent"
                                style={{ padding: '0.65rem 1.25rem', fontSize: '0.9rem' }}
                                onClick={() => setShowNewTopModal(true)}
                            >
                                <Plus size={18} /> Crear mi primer Top Musical
                            </button>
                        </div>
                    ) : (
                        <div className="tm-tops-grid" data-watched-v={watchedVersion}>
                            {myTops.map((top) => {
                                const totalSec = top.items.reduce((acc, it) => acc + (it.length_sec || 15), 0)
                                const isRevealed = hasWatchedMusicalTop(top.id, top.updated_at)
                                return (
                                    <div key={top.id} className="tm-card tm-top-card">
                                        <div>
                                            <div className="tm-top-card-header">
                                                <div className="d-flex align-items-center gap-2 flex-wrap">
                                                    <span
                                                        className={`tm-badge ${
                                                            top.category === 'ED'
                                                                ? 'tm-badge-ed'
                                                                : top.category === 'MIX'
                                                                ? 'tm-badge-mix'
                                                                : 'tm-badge-op'
                                                        }`}
                                                    >
                                                        {top.category}
                                                    </span>
                                                    <span className="tm-top-vis-pill">
                                                        {top.is_public ? (
                                                            <>
                                                                <Globe size={11} /> Público
                                                            </>
                                                        ) : (
                                                            <>
                                                                <Lock size={11} /> Privado
                                                            </>
                                                        )}
                                                    </span>
                                                    {totalSec > 0 && (
                                                        <span className="tm-top-vis-pill">
                                                            <Clock size={11} /> {formatSec(totalSec)}
                                                        </span>
                                                    )}
                                                </div>
                                                <button
                                                    type="button"
                                                    className="tm-icon-danger-btn"
                                                    title="Eliminar Top"
                                                    onClick={() => handleDeleteTop(top)}
                                                >
                                                    <Trash2 size={14} />
                                                </button>
                                            </div>

                                            <h3 className="tm-top-title" onClick={() => hydrateEditorFromTop(top)}>
                                                {top.title}
                                            </h3>
                                            {top.description && <p className="tm-top-desc">{top.description}</p>}

                                            {top.items.length === 0 ? (
                                                <div className="tm-top-empty-hint">
                                                    Top vacío — entra a editar para añadir Openings o Endings.
                                                </div>
                                            ) : !isRevealed ? (
                                                <button
                                                    type="button"
                                                    className="tm-spoiler-box"
                                                    onClick={() => openTopInShow(top)}
                                                >
                                                    <div className="tm-spoiler-rows" aria-hidden="true">
                                                        <div className="tm-spoiler-row">
                                                            <span className="tm-spoiler-rank">#1</span>
                                                            <span className="tm-spoiler-bar" style={{ width: '68%' }} />
                                                        </div>
                                                        <div className="tm-spoiler-row">
                                                            <span className="tm-spoiler-rank">#2</span>
                                                            <span className="tm-spoiler-bar" style={{ width: '54%' }} />
                                                        </div>
                                                        <div className="tm-spoiler-row">
                                                            <span className="tm-spoiler-rank">#3</span>
                                                            <span className="tm-spoiler-bar" style={{ width: '60%' }} />
                                                        </div>
                                                    </div>
                                                    <div className="tm-spoiler-overlay">
                                                        <span className="tm-spoiler-pill">
                                                            <Sparkles size={13} /> Contenido sorpresa
                                                        </span>
                                                        <span className="tm-spoiler-hint">
                                                            Reproduce el Show para descubrir los {top.items_count} temas
                                                        </span>
                                                    </div>
                                                </button>
                                            ) : (
                                                <div className="tm-podium-list">
                                                    {top.items.slice(0, 3).map((it, i) => (
                                                        <div key={i} className="tm-podium-row">
                                                            <span className={`tm-podium-rank rank-${i + 1}`}>#{i + 1}</span>
                                                            {it.anime_image && (
                                                                <img
                                                                    src={it.anime_image}
                                                                    alt=""
                                                                    className="tm-podium-thumb"
                                                                />
                                                            )}
                                                            <div className="tm-podium-text">
                                                                <div className="tm-podium-song">{it.song_title}</div>
                                                                <div className="tm-podium-anime">{it.anime_title}</div>
                                                            </div>
                                                        </div>
                                                    ))}
                                                    {top.items.length > 3 && (
                                                        <div className="tm-podium-more">
                                                            +{top.items.length - 3} temas más en el ranking
                                                        </div>
                                                    )}
                                                </div>
                                            )}

                                            {top.items.length > 0 &&
                                                (top.render_status === 'queued' || top.render_status === 'rendering') && (
                                                    <div className="tm-render-box">
                                                        <div className="d-flex justify-content-between align-items-center gap-2 mb-1">
                                                            <span className="tm-render-label">
                                                                <Loader2
                                                                    size={12}
                                                                    style={{ animation: 'spin 1s linear infinite', flexShrink: 0 }}
                                                                />
                                                                <span>{top.render_stage || 'Renderizando video MP4...'}</span>
                                                            </span>
                                                            <span className="tm-render-pct">{top.render_progress || 0}%</span>
                                                        </div>
                                                        <div className="tm-render-bar-track">
                                                            <div
                                                                className="tm-render-bar-fill"
                                                                style={{
                                                                    width: `${Math.max(4, Math.min(100, top.render_progress || 0))}%`,
                                                                }}
                                                            />
                                                        </div>
                                                    </div>
                                                )}

                                            {top.items.length > 0 && top.render_status === 'ready' && (
                                                <div className="tm-render-ready-pill">
                                                    <Film size={12} />
                                                    <span>
                                                        Video MP4 listo
                                                        {top.render_file_size
                                                            ? ` · ${(top.render_file_size / (1024 * 1024)).toFixed(1)} MB`
                                                            : ''}
                                                    </span>
                                                </div>
                                            )}

                                            {top.items.length > 0 && top.render_status === 'error' && (
                                                <div className="tm-render-err-pill">
                                                    <span>Error al generar MP4</span>
                                                    <button
                                                        type="button"
                                                        className="tm-render-retry-btn"
                                                        onClick={async () => {
                                                            const st = await triggerMusicalTopRender(top.id)
                                                            setMyTops((prev) =>
                                                                prev.map((x) =>
                                                                    x.id === top.id
                                                                        ? {
                                                                              ...x,
                                                                              render_status: st.render_status,
                                                                              render_progress: st.render_progress,
                                                                              render_stage: st.render_stage,
                                                                              render_error: st.render_error,
                                                                          }
                                                                        : x
                                                                )
                                                            )
                                                        }}
                                                    >
                                                        Reintentar
                                                    </button>
                                                </div>
                                            )}
                                        </div>

                                        <div className="tm-top-footer">
                                            <div className="tm-top-metrics">
                                                <span>
                                                    <Music2 size={12} /> {top.items_count} temas
                                                </span>
                                                <span>·</span>
                                                <span>
                                                    <Heart size={12} color="#ff4d7d" fill="#ff4d7d" /> {top.likes_count}
                                                </span>
                                                <span>·</span>
                                                <span>👁 {top.views_count}</span>
                                            </div>
                                            <div className="tm-top-actions">
                                                {top.items.length > 0 && (
                                                    <button
                                                        type="button"
                                                        className="tm-btn tm-btn-accent tm-top-play-btn"
                                                        title="Reproducir en Modo Show"
                                                        onClick={() => openTopInShow(top)}
                                                    >
                                                        <Play size={14} /> {isRevealed ? 'Ver Show' : 'Reproducir Show'}
                                                    </button>
                                                )}
                                                {top.items.length > 0 && (
                                                    <button
                                                        type="button"
                                                        className="tm-btn tm-top-icon-btn"
                                                        title="Descargar video MP4"
                                                        onClick={() =>
                                                            setExportTarget({
                                                                topId: top.id,
                                                                title: top.title,
                                                                fadeSeconds: top.fade_seconds,
                                                                items: top.items,
                                                            })
                                                        }
                                                    >
                                                        <Download size={14} />
                                                    </button>
                                                )}
                                                <button
                                                    type="button"
                                                    className="tm-btn tm-top-icon-btn"
                                                    title="Compartir Top"
                                                    onClick={() => setShareTargetTop(top)}
                                                >
                                                    <Share2 size={14} />
                                                </button>
                                                <button
                                                    type="button"
                                                    className="tm-btn tm-top-icon-btn"
                                                    title="Editar Top"
                                                    onClick={() => hydrateEditorFromTop(top)}
                                                >
                                                    <Edit3 size={14} />
                                                </button>
                                            </div>
                                        </div>
                                    </div>
                                )
                            })}
                        </div>
                    )}
                </>
            ) : (
                /* =============================================================
                   VISTA 2: EDITOR DEL TOP MUSICAL
                   ============================================================= */
                <>
                    {/* Barra superior del editor */}
                    <div className="tm-toolbar">
                        <button type="button" className="tm-btn" onClick={handleBackToList}>
                            <ArrowLeft size={15} /> Mis Tops
                        </button>
                        <input
                            className="tm-input"
                            style={{ flex: '1 1 200px', fontWeight: 700 }}
                            value={topTitle}
                            onChange={(e) => {
                                setTopTitle(e.target.value)
                                setHasUnsavedChanges(true)
                            }}
                            placeholder="Nombre de tu Top Musical..."
                        />
                        <select
                            className="tm-select"
                            value={topCategory}
                            onChange={(e) => {
                                setTopCategory(e.target.value as MusicalTopCategory)
                                setHasUnsavedChanges(true)
                            }}
                        >
                            <option value="OP">Solo Openings</option>
                            <option value="ED">Solo Endings</option>
                            <option value="MIX">Mixto (OP + ED)</option>
                        </select>
                        <select
                            className="tm-select"
                            value={fadeSeconds}
                            onChange={(e) => {
                                setFadeSeconds(Number(e.target.value))
                                setHasUnsavedChanges(true)
                            }}
                            title="Duración del crossfade entre clips en Modo Show"
                        >
                            <option value={0}>Sin fade</option>
                            <option value={1}>Fade 1s</option>
                            <option value={2}>Fade 2s</option>
                            <option value={3}>Fade 3s</option>
                            <option value={5}>Fade 5s</option>
                        </select>
                        <button
                            type="button"
                            className="tm-btn"
                            onClick={() => {
                                setIsPublic((v) => !v)
                                setHasUnsavedChanges(true)
                            }}
                            title={isPublic ? 'Visible en Tablón Social -> Rankings Musicales' : 'Solo visible para ti'}
                        >
                            {isPublic ? <Globe size={14} /> : <Lock size={14} />}
                            {isPublic ? 'Público' : 'Privado'}
                        </button>
                        <button
                            type="button"
                            className="tm-btn tm-btn-accent"
                            disabled={isSaving}
                            onClick={handleSaveActiveTop}
                        >
                            <Save size={14} /> {isSaving ? 'Guardando...' : hasUnsavedChanges ? 'Guardar*' : 'Guardado'}
                        </button>
                        <button
                            type="button"
                            className="tm-btn"
                            disabled={items.length === 0}
                            onClick={() =>
                                setActiveShow({
                                    topId: activeTopId || undefined,
                                    title: topTitle,
                                    items,
                                    fadeSeconds,
                                })
                            }
                        >
                            <Play size={14} /> Reproducir Top ({items.length})
                        </button>
                        {activeTopId && (
                            <button
                                type="button"
                                className="tm-btn"
                                disabled={items.length === 0}
                                onClick={() =>
                                    setExportTarget({
                                        topId: activeTopId,
                                        title: topTitle,
                                        fadeSeconds,
                                        items,
                                    })
                                }
                                title="Generar y descargar el video resultante en MP4 (720p)"
                            >
                                <Film size={14} /> Descargar MP4
                            </button>
                        )}
                        {activeTopObj && (
                            <button
                                type="button"
                                className="tm-btn"
                                onClick={() => setShareTargetTop(activeTopObj)}
                            >
                                <Share2 size={14} /> Compartir
                            </button>
                        )}
                        <button type="button" className="tm-btn" onClick={handleExportJson} title="Exportar JSON">
                            <Download size={14} />
                        </button>
                        <button
                            type="button"
                            className="tm-btn"
                            onClick={() => importInputRef.current?.click()}
                            title="Importar JSON"
                        >
                            <Upload size={14} />
                        </button>
                        <input
                            ref={importInputRef}
                            type="file"
                            accept="application/json"
                            hidden
                            onChange={handleImportJson}
                        />
                    </div>

                    {/* PANEL DE 2 FUENTES DE OPENINGS/ENDINGS: "De mi lista" y "Del catálogo" */}
                    <div className="tm-card mb-3">
                        <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
                            <div className="tm-source-switcher" role="tablist" aria-label="Fuente de openings y endings">
                                <button
                                    type="button"
                                    role="tab"
                                    aria-selected={themeSource === 'my_list'}
                                    className={`tm-source-btn ${themeSource === 'my_list' ? 'active' : ''}`}
                                    onClick={() => setThemeSource('my_list')}
                                >
                                    <Star size={15} /> De mi lista
                                    <span className="tm-source-hint">por tu nota</span>
                                </button>
                                <button
                                    type="button"
                                    role="tab"
                                    aria-selected={themeSource === 'catalog'}
                                    className={`tm-source-btn ${themeSource === 'catalog' ? 'active' : ''}`}
                                    onClick={() => setThemeSource('catalog')}
                                >
                                    <Library size={15} /> Del catálogo
                                    <span className="tm-source-hint">por ranking MAL</span>
                                </button>
                            </div>

                            <div className="d-flex align-items-center gap-2" style={{ fontSize: '0.78rem', color: '#9a9ab0' }}>
                                <span>
                                    {themeStats.total_ops} OPs · {themeStats.total_eds} EDs indexados vía{' '}
                                    <a
                                        href="https://animethemes.moe"
                                        target="_blank"
                                        rel="noreferrer"
                                        style={{ color: '#c4b5fd' }}
                                    >
                                        AnimeThemes.moe
                                    </a>
                                </span>
                            </div>
                        </div>

                        {/* Buscador inteligente + filtro OP/ED */}
                        <div className="d-flex flex-wrap gap-2">
                            <div style={{ position: 'relative', flex: '1 1 280px' }}>
                                <Search
                                    size={15}
                                    style={{
                                        position: 'absolute',
                                        left: 11,
                                        top: '50%',
                                        transform: 'translateY(-50%)',
                                        color: '#8f8fa8',
                                    }}
                                />
                                <input
                                    className="tm-input w-100"
                                    style={{ paddingLeft: '2.1rem' }}
                                    placeholder={
                                        themeSource === 'my_list'
                                            ? 'Buscar en Mi Lista: ej. "op 1", "frieren", "nanatsu", "ed 2"...'
                                            : 'Buscar en el Catálogo: ej. "op 1", "frieren", "nanatsu", "opening 2"...'
                                    }
                                    value={themeQuery}
                                    onChange={(e) => setThemeQuery(e.target.value)}
                                />
                            </div>
                            <div className="tm-tabs">
                                {(['ALL', 'OP', 'ED'] as const).map((t) => (
                                    <button
                                        key={t}
                                        type="button"
                                        className={`tm-tab-btn ${themeTypeFilter === t ? 'active' : ''}`}
                                        style={{ padding: '0.35rem 0.7rem', fontSize: '0.78rem' }}
                                        onClick={() => setThemeTypeFilter(t)}
                                    >
                                        {t === 'ALL' ? 'Todos' : t === 'OP' ? 'Openings' : 'Endings'}
                                    </button>
                                ))}
                            </div>
                        </div>

                        {isSearchingThemes ? (
                            <div style={{ padding: '1rem 0', fontSize: '0.84rem', color: '#9a9ab0' }}>
                                Buscando openings y endings...
                            </div>
                        ) : searchResults.length === 0 ? (
                            <div style={{ padding: '1rem 0', fontSize: '0.84rem', color: '#9a9ab0' }}>
                                {themeSource === 'my_list'
                                    ? 'No se encontraron openings/endings de animes en tu lista con ese filtro. Prueba cambiar a "Del catálogo" o limpiar la búsqueda.'
                                    : 'No se encontraron resultados para esa búsqueda. Prueba con otro nombre de anime o "op 1", "ed 1".'}
                            </div>
                        ) : (
                            <>
                                <div ref={searchGridRef} className="tm-search-results">
                                    {searchResults.map((th) => {
                                        const alreadyInTop = addedThemeIds.has(th.id)
                                        return (
                                            <div key={th.id} className="tm-search-item">
                                                {th.anime_image && <img src={th.anime_image} alt={th.anime_title} />}
                                                <div style={{ flex: 1, minWidth: 0 }}>
                                                    <div className="d-flex align-items-center flex-wrap gap-1 mb-1">
                                                        <span
                                                            className={`tm-badge ${
                                                                th.theme_type === 'ED' ? 'tm-badge-ed' : 'tm-badge-op'
                                                            }`}
                                                        >
                                                            {th.slug}
                                                        </span>
                                                        {themeSource === 'my_list' && th.user_score ? (
                                                            <span className="tm-meta-pill tm-meta-pill-user">
                                                                <Star size={10} fill="currentColor" /> {th.user_score}/10
                                                            </span>
                                                        ) : th.anime_rank ? (
                                                            <span className="tm-meta-pill">
                                                                <Trophy size={10} /> #{th.anime_rank} MAL
                                                            </span>
                                                        ) : null}
                                                    </div>
                                                    <div
                                                        style={{
                                                            fontWeight: 700,
                                                            fontSize: '0.83rem',
                                                            whiteSpace: 'nowrap',
                                                            overflow: 'hidden',
                                                            textOverflow: 'ellipsis',
                                                        }}
                                                        title={th.song_title}
                                                    >
                                                        {th.song_title}
                                                    </div>
                                                    <div
                                                        style={{
                                                            fontSize: '0.73rem',
                                                            color: '#9a9ab0',
                                                            whiteSpace: 'nowrap',
                                                            overflow: 'hidden',
                                                            textOverflow: 'ellipsis',
                                                        }}
                                                        title={`${th.anime_title}${th.artists_display ? ' · ' + th.artists_display : ''}`}
                                                    >
                                                        {th.anime_title}
                                                        {th.artists_display ? ` · ${th.artists_display}` : ''}
                                                    </div>
                                                </div>
                                                <button
                                                    type="button"
                                                    className={`tm-btn ${alreadyInTop ? '' : 'tm-btn-accent'}`}
                                                    style={{ padding: '0.35rem 0.6rem', fontSize: '0.76rem', flexShrink: 0 }}
                                                    onClick={() => handleAddThemeToTop(th)}
                                                    title={alreadyInTop ? 'Ya está en tu Top (clic para agregar otra vez)' : 'Incorporar al Top'}
                                                >
                                                    {alreadyInTop ? <Check size={14} /> : <Plus size={14} />}
                                                </button>
                                            </div>
                                        )
                                    })}
                                </div>

                                {/* Paginación de 50 en 50 */}
                                <div
                                    className="d-flex flex-wrap justify-content-between align-items-center gap-2 mt-2 pt-2"
                                    style={{ borderTop: '1px solid rgba(255,255,255,0.07)', fontSize: '0.78rem', color: '#a5a5bc' }}
                                >
                                    <span>
                                        Mostrando{' '}
                                        <strong>
                                            {(themePage - 1) * 50 + 1}–{Math.min(themePage * 50, themeTotal)}
                                        </strong>{' '}
                                        de <strong>{themeTotal.toLocaleString('es-CL')}</strong> temas
                                    </span>
                                    {themeTotalPages > 1 && (
                                        <div className="d-flex align-items-center gap-1">
                                            <button
                                                type="button"
                                                className="tm-btn"
                                                style={{ padding: '0.28rem 0.6rem', fontSize: '0.76rem' }}
                                                disabled={themePage <= 1 || isSearchingThemes}
                                                onClick={() => setThemePage((p) => Math.max(1, p - 1))}
                                            >
                                                <ChevronLeft size={14} /> Anterior
                                            </button>
                                            <span style={{ padding: '0 0.5rem', fontWeight: 700, color: '#f2f2f7' }}>
                                                Página {themePage} / {themeTotalPages}
                                            </span>
                                            <button
                                                type="button"
                                                className="tm-btn"
                                                style={{ padding: '0.28rem 0.6rem', fontSize: '0.76rem' }}
                                                disabled={themePage >= themeTotalPages || isSearchingThemes}
                                                onClick={() => setThemePage((p) => Math.min(themeTotalPages, p + 1))}
                                            >
                                                Siguiente <ChevronRight size={14} />
                                            </button>
                                        </div>
                                    )}
                                </div>
                            </>
                        )}
                    </div>

                    {/* WORKSPACE: IZQUIERDA (RANKING DEL TOP) + DERECHA (MOMENTO DEL VIDEO SELECCIONADO) */}
                    <div className="tm-workspace">
                        {/* Columna izquierda: Ranking del Top */}
                        <div className="tm-card">
                            <div className="d-flex justify-content-between align-items-center mb-1">
                                <span style={{ fontWeight: 800, fontSize: '0.94rem' }}>
                                    Ranking de tu Top ({items.length})
                                </span>
                                <span style={{ fontSize: '0.73rem', color: '#8f8fa8' }}>
                                    Orden #1 → #{Math.max(1, items.length)}
                                </span>
                            </div>
                            <p style={{ fontSize: '0.76rem', color: '#9a9ab0', marginBottom: '0.5rem' }}>
                                Selecciona un tema para ver y ajustar el momento exacto del video que se reproducirá.
                            </p>

                            {items.length === 0 ? (
                                <div className="text-center py-5" style={{ color: '#8f8fa8', fontSize: '0.84rem' }}>
                                    Tu Top está vacío. Usa las pestañas <strong>De mi lista</strong> o{' '}
                                    <strong>Del catálogo</strong> arriba para añadir openings y endings.
                                </div>
                            ) : (
                                <ul className="tm-rank-list">
                                    {items.map((it, idx) => (
                                        <li
                                            key={`${it.animethemes_id || it.slug}-${idx}`}
                                            className={`tm-rank-item ${idx === selectedIdx ? 'selected' : ''} ${
                                                dragOverIdx === idx ? 'drag-over' : ''
                                            }`}
                                            draggable
                                            onDragStart={() => setDragFromIdx(idx)}
                                            onDragOver={(e) => {
                                                e.preventDefault()
                                                setDragOverIdx(idx)
                                            }}
                                            onDragLeave={() => setDragOverIdx(-1)}
                                            onDrop={() => {
                                                if (dragFromIdx >= 0 && dragFromIdx !== idx) {
                                                    handleMoveItem(dragFromIdx, idx)
                                                }
                                                setDragFromIdx(-1)
                                                setDragOverIdx(-1)
                                            }}
                                            onDragEnd={() => {
                                                setDragFromIdx(-1)
                                                setDragOverIdx(-1)
                                            }}
                                            onClick={() => setSelectedIdx(idx)}
                                        >
                                            <span className="tm-rank-num">#{idx + 1}</span>
                                            {it.anime_image && (
                                                <img src={it.anime_image} alt={it.anime_title} className="tm-rank-thumb" />
                                            )}
                                            <div style={{ flex: 1, minWidth: 0 }}>
                                                <div
                                                    style={{
                                                        fontWeight: 700,
                                                        fontSize: '0.85rem',
                                                        whiteSpace: 'nowrap',
                                                        overflow: 'hidden',
                                                        textOverflow: 'ellipsis',
                                                    }}
                                                >
                                                    {it.song_title}
                                                </div>
                                                <div
                                                    style={{
                                                        fontSize: '0.73rem',
                                                        color: '#9a9ab0',
                                                        whiteSpace: 'nowrap',
                                                        overflow: 'hidden',
                                                        textOverflow: 'ellipsis',
                                                    }}
                                                >
                                                    {it.anime_title} · {it.slug}
                                                </div>
                                                <div
                                                    style={{
                                                        fontSize: '0.71rem',
                                                        color: '#c4b5fd',
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: 4,
                                                        marginTop: 2,
                                                    }}
                                                >
                                                    <Clock size={11} /> {formatSec(it.start_sec)} →{' '}
                                                    {formatSec(it.start_sec + it.length_sec)} ({it.length_sec}s)
                                                </div>
                                            </div>
                                            <div className="d-flex flex-column gap-1" onClick={(e) => e.stopPropagation()}>
                                                <button
                                                    type="button"
                                                    className="tm-btn"
                                                    style={{ padding: '2px 5px' }}
                                                    disabled={idx === 0}
                                                    onClick={() => handleMoveItem(idx, idx - 1)}
                                                    title="Subir puesto"
                                                >
                                                    <ChevronUp size={13} />
                                                </button>
                                                <button
                                                    type="button"
                                                    className="tm-btn"
                                                    style={{ padding: '2px 5px' }}
                                                    disabled={idx === items.length - 1}
                                                    onClick={() => handleMoveItem(idx, idx + 1)}
                                                    title="Bajar puesto"
                                                >
                                                    <ChevronDown size={13} />
                                                </button>
                                            </div>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </div>

                        {/* Columna derecha: Momento del video del tema seleccionado */}
                        <div className="tm-card">
                            {!currentItem ? (
                                <div className="text-center py-5" style={{ color: '#8f8fa8' }}>
                                    <Sparkles size={34} className="mb-2" />
                                    <div>
                                        Selecciona un opening o ending de tu ranking para visualizar y recortar el momento
                                        exacto del video que se reproducirá.
                                    </div>
                                </div>
                            ) : (
                                <>
                                    <div className="d-flex justify-content-between align-items-start gap-2 mb-2">
                                        <div>
                                            <div className="d-flex align-items-center gap-2">
                                                <span
                                                    style={{
                                                        fontWeight: 900,
                                                        fontSize: '1.25rem',
                                                        color: 'var(--theme-acento, #ff4d7d)',
                                                    }}
                                                >
                                                    #{selectedIdx + 1}
                                                </span>
                                                <span style={{ fontWeight: 800, fontSize: '1.05rem' }}>
                                                    {currentItem.song_title}
                                                </span>
                                                <span
                                                    className={`tm-badge ${
                                                        currentItem.theme_type === 'ED' ? 'tm-badge-ed' : 'tm-badge-op'
                                                    }`}
                                                >
                                                    {currentItem.slug}
                                                </span>
                                            </div>
                                            <div style={{ fontSize: '0.82rem', color: '#a5a5bc' }}>
                                                {currentItem.anime_title}
                                                {currentItem.artists_display ? ` · ${currentItem.artists_display}` : ''}
                                                {currentItem.studio ? ` · ${currentItem.studio}` : ''}
                                            </div>
                                        </div>
                                        <div className="d-flex gap-2">
                                            <a
                                                href={currentItem.animethemes_url}
                                                target="_blank"
                                                rel="noreferrer"
                                                className="tm-btn"
                                                style={{ textDecoration: 'none', padding: '0.35rem 0.6rem' }}
                                                title="Abrir en AnimeThemes.moe"
                                            >
                                                <ExternalLink size={14} />
                                            </a>
                                            <button
                                                type="button"
                                                className="tm-btn tm-btn-danger"
                                                style={{ padding: '0.35rem 0.6rem' }}
                                                onClick={() => handleRemoveItemAt(selectedIdx)}
                                                title="Quitar del Top"
                                            >
                                                <Trash2 size={14} />
                                            </button>
                                        </div>
                                    </div>

                                    <div className="tm-audio-stage mb-2">
                                        {currentItem.anime_image && (
                                            <div
                                                className="tm-audio-stage-bg"
                                                style={{ backgroundImage: `url(${currentItem.anime_image})` }}
                                            />
                                        )}
                                        <div className="tm-audio-stage-inner">
                                            <img
                                                src={currentItem.anime_image}
                                                alt={currentItem.anime_title}
                                                className="tm-audio-stage-poster"
                                            />
                                            <div className="tm-audio-stage-info">
                                                <div className="tm-audio-stage-badge">
                                                    Audio rápido (.ogg) · Video MP4 se renderiza al guardar
                                                </div>
                                                <div className="tm-audio-stage-song">
                                                    {currentItem.song_title || currentItem.anime_title}
                                                </div>
                                                <div className="tm-audio-stage-meta">
                                                    {[currentItem.artists_display, currentItem.anime_title, currentItem.slug]
                                                        .filter(Boolean)
                                                        .join(' · ')}
                                                </div>
                                                <audio
                                                    ref={editorVideoRef}
                                                    controls
                                                    preload="auto"
                                                    className="tm-audio-element"
                                                />
                                            </div>
                                        </div>
                                    </div>
                                    {editorVideoState !== 'idle' && (
                                        <div
                                            className="d-flex align-items-center justify-content-between flex-wrap gap-2 mb-3 px-2 py-1 rounded-2"
                                            style={{
                                                background:
                                                    editorVideoState === 'error'
                                                        ? 'rgba(239, 68, 68, 0.12)'
                                                        : editorVideoState === 'ready'
                                                          ? 'rgba(34, 197, 94, 0.08)'
                                                          : 'rgba(255, 255, 255, 0.04)',
                                                border:
                                                    editorVideoState === 'error'
                                                        ? '1px solid rgba(239, 68, 68, 0.35)'
                                                        : editorVideoState === 'ready'
                                                          ? '1px solid rgba(34, 197, 94, 0.25)'
                                                          : '1px solid rgba(255, 255, 255, 0.08)',
                                                fontSize: '0.75rem',
                                                color:
                                                    editorVideoState === 'error'
                                                        ? '#fca5a5'
                                                        : editorVideoState === 'ready'
                                                          ? '#86efac'
                                                          : '#c8c8dc',
                                            }}
                                        >
                                            <span className="d-inline-flex align-items-center gap-2">
                                                {editorVideoState === 'loading' && (
                                                    <Loader2
                                                        size={12}
                                                        style={{ animation: 'spin 1s linear infinite' }}
                                                    />
                                                )}
                                                {editorVideoState === 'loading'
                                                    ? 'Cargando audio ligero (.ogg)...'
                                                    : editorVideoState === 'ready'
                                                      ? 'Audio listo · elige el fragmento exacto en la línea de tiempo'
                                                      : 'No se pudo cargar el audio de este tema.'}
                                            </span>
                                            {editorVideoState === 'error' && (
                                                <button
                                                    type="button"
                                                    className="tm-btn"
                                                    style={{ padding: '0.18rem 0.55rem', fontSize: '0.72rem' }}
                                                    onClick={() => setEditorReloadNonce((n) => n + 1)}
                                                >
                                                    Reintentar
                                                </button>
                                            )}
                                        </div>
                                    )}

                                    {/* Timeline interactivo del momento que se reproducirá */}
                                    <div className="mb-3">
                                        <div className="d-flex justify-content-between align-items-center mb-1" style={{ fontSize: '0.8rem' }}>
                                            <span style={{ color: '#e2e2f0', fontWeight: 700 }}>
                                                Momento que se reproducirá:{' '}
                                                <strong style={{ color: 'var(--theme-acento, #ff4d7d)' }}>
                                                    {formatSec(currentItem.start_sec)} →{' '}
                                                    {formatSec(currentItem.start_sec + currentItem.length_sec)}
                                                </strong>{' '}
                                                ({currentItem.length_sec}s)
                                            </span>
                                            <span style={{ color: '#9a9ab0' }}>
                                                Duración total: {formatSec(currentItem.duration_sec || 90)}
                                            </span>
                                        </div>
                                        <div
                                            ref={timelineBarRef}
                                            className="tm-timeline-bar"
                                            onPointerDown={handleTimelinePointerDown}
                                            onPointerMove={handleTimelinePointerMove}
                                            onPointerUp={handleTimelinePointerUp}
                                            title="Haz clic o arrastra la ventana resaltada para elegir el fragmento exacto"
                                        >
                                            <div
                                                data-role="win"
                                                className="tm-timeline-win"
                                                style={{
                                                    left: `${Math.min(
                                                        100,
                                                        (currentItem.start_sec / (currentItem.duration_sec || 90)) * 100
                                                    )}%`,
                                                    width: `${Math.min(
                                                        100,
                                                        (currentItem.length_sec / (currentItem.duration_sec || 90)) * 100
                                                    )}%`,
                                                }}
                                            />
                                            <div
                                                className="tm-timeline-playhead"
                                                style={{ left: `${editorPlayheadPct}%` }}
                                            />
                                        </div>
                                    </div>

                                    {/* Controles del fragmento */}
                                    <div className="d-flex flex-wrap align-items-center gap-2 mb-3">
                                        <button
                                            type="button"
                                            className="tm-btn tm-btn-accent"
                                            onClick={handlePreviewSegment}
                                        >
                                            <Play size={14} /> Escuchar fragmento
                                        </button>
                                        <label
                                            className="d-inline-flex align-items-center gap-1"
                                            style={{ fontSize: '0.8rem', color: '#c8c8dc' }}
                                        >
                                            Inicio (s):
                                            <input
                                                type="number"
                                                min={0}
                                                max={Math.max(0, (currentItem.duration_sec || 90) - 5)}
                                                step={0.5}
                                                className="tm-input"
                                                style={{ width: 78 }}
                                                value={currentItem.start_sec}
                                                onChange={(e) => {
                                                    const val = parseFloat(e.target.value) || 0
                                                    updateCurrentItem({ start_sec: val })
                                                    if (editorVideoRef.current) {
                                                        try {
                                                            editorVideoRef.current.currentTime = val
                                                        } catch {
                                                            // noop
                                                        }
                                                    }
                                                }}
                                            />
                                        </label>
                                        <label
                                            className="d-inline-flex align-items-center gap-1"
                                            style={{ fontSize: '0.8rem', color: '#c8c8dc' }}
                                        >
                                            Duración:
                                            <select
                                                className="tm-select"
                                                value={currentItem.length_sec}
                                                onChange={(e) =>
                                                    updateCurrentItem({ length_sec: Number(e.target.value) })
                                                }
                                            >
                                                {CLIP_DURATIONS.map((s) => (
                                                    <option key={s} value={s}>
                                                        {s}s
                                                    </option>
                                                ))}
                                            </select>
                                        </label>
                                    </div>

                                    <div>
                                        <label style={{ fontSize: '0.78rem', color: '#9a9ab0', display: 'block', marginBottom: 4 }}>
                                            Comentario / nota personal para este puesto (opcional):
                                        </label>
                                        <input
                                            className="tm-input w-100"
                                            placeholder="Ej. El drop del coro en el segundo 0:42 es inolvidable..."
                                            value={currentItem.note || ''}
                                            onChange={(e) => updateCurrentItem({ note: e.target.value })}
                                        />
                                    </div>
                                </>
                            )}
                        </div>
                    </div>
                </>
            )}

            {/* MODAL: CREAR NUEVO TOP */}
            {showNewTopModal && (
                <div className="tm-modal-backdrop">
                    <div className="tm-modal" onClick={(e) => e.stopPropagation()}>
                        <div className="d-flex justify-content-between align-items-start gap-2" style={{ marginBottom: '0.75rem' }}>
                            <h3 style={{ margin: 0, fontWeight: 800, fontSize: '1.15rem' }}>
                                Crear nuevo Top Musical
                            </h3>
                            <button type="button" className="tm-btn" style={{ padding: '0.25rem 0.45rem' }} onClick={() => setShowNewTopModal(false)} aria-label="Cerrar">
                                <X size={16} />
                            </button>
                        </div>
                        <form onSubmit={handleCreateNewTop} className="d-flex flex-column gap-3">
                            <div>
                                <label style={{ fontSize: '0.8rem', color: '#a5a5bc', display: 'block', marginBottom: 4 }}>
                                    Nombre del Top
                                </label>
                                <input
                                    className="tm-input w-100"
                                    autoFocus
                                    placeholder="Ej. Top 10 Openings Shonen, Mejores Endings 2025..."
                                    value={newTopTitle}
                                    onChange={(e) => setNewTopTitle(e.target.value)}
                                />
                            </div>
                            <div>
                                <label style={{ fontSize: '0.8rem', color: '#a5a5bc', display: 'block', marginBottom: 4 }}>
                                    Categoría
                                </label>
                                <select
                                    className="tm-select w-100"
                                    value={newTopCategory}
                                    onChange={(e) => setNewTopCategory(e.target.value as MusicalTopCategory)}
                                >
                                    <option value="OP">Openings (OP)</option>
                                    <option value="ED">Endings (ED)</option>
                                    <option value="MIX">Mixto (Openings + Endings)</option>
                                </select>
                            </div>
                            <div className="d-flex justify-content-end gap-2 mt-1">
                                <button type="button" className="tm-btn" onClick={() => setShowNewTopModal(false)}>
                                    Cancelar
                                </button>
                                <button type="submit" className="tm-btn tm-btn-accent">
                                    <Plus size={15} /> Crear y editar
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* MODAL: COMPARTIR TOP */}
            {shareTargetTop && (
                <div className="tm-modal-backdrop">
                    <div className="tm-modal" onClick={(e) => e.stopPropagation()}>
                        <div className="d-flex justify-content-between align-items-start gap-2" style={{ marginBottom: '0.5rem' }}>
                            <h3 style={{ margin: 0, fontWeight: 800, fontSize: '1.15rem' }}>
                                Compartir “{shareTargetTop.title}”
                            </h3>
                            <button type="button" className="tm-btn" style={{ padding: '0.25rem 0.45rem' }} onClick={() => setShareTargetTop(null)} aria-label="Cerrar">
                                <X size={16} />
                            </button>
                        </div>
                        <p style={{ fontSize: '0.82rem', color: '#a5a5bc', marginBottom: '0.85rem' }}>
                            Si tu Top es público aparecerá automáticamente en{' '}
                            <strong>Tablón Social → Rankings Musicales</strong>. También puedes copiar el enlace o
                            enviarlo a un amigo:
                        </p>

                        <div className="d-flex gap-2 mb-3">
                            <input
                                className="tm-input w-100"
                                readOnly
                                value={`${window.location.origin}/top-musical/ver/${shareTargetTop.share_slug}`}
                            />
                            <button
                                type="button"
                                className="tm-btn tm-btn-accent"
                                onClick={() => handleCopyShareLink(shareTargetTop.share_slug)}
                            >
                                {copiedLink ? <Check size={15} /> : <Copy size={15} />}
                            </button>
                        </div>

                        <div className="mb-3">
                            <label style={{ fontSize: '0.78rem', color: '#a5a5bc', display: 'block', marginBottom: 4 }}>
                                Mensaje para El Tablón Social (opcional)
                            </label>
                            <input
                                className="tm-input w-100"
                                placeholder="¡Miren mi ranking de openings con crossfade!"
                                value={shareNote}
                                onChange={(e) => setShareNote(e.target.value)}
                            />
                        </div>

                        <div className="mb-3">
                            <label style={{ fontSize: '0.78rem', color: '#a5a5bc', display: 'block', marginBottom: 4 }}>
                                O enviar notificación directa a un amigo (@usuario)
                            </label>
                            <div className="d-flex gap-2">
                                <input
                                    className="tm-input w-100"
                                    placeholder="@usuario_amigo"
                                    value={shareFriendUsername}
                                    onChange={(e) => setShareFriendUsername(e.target.value)}
                                />
                                <button
                                    type="button"
                                    className="tm-btn"
                                    disabled={isSharing}
                                    onClick={() => handleShareSubmit(true)}
                                >
                                    <Send size={14} /> Enviar
                                </button>
                            </div>
                        </div>

                        <div className="d-flex justify-content-end gap-2">
                            <button type="button" className="tm-btn" onClick={() => setShareTargetTop(null)}>
                                Cerrar
                            </button>
                            <button
                                type="button"
                                className="tm-btn tm-btn-accent"
                                disabled={isSharing}
                                onClick={() => handleShareSubmit(false)}
                            >
                                <Share2 size={14} /> Publicar en El Tablón
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* MODAL: EXPORTAR VIDEO MP4 */}
            {exportTarget && (
                <div className="tm-modal-backdrop">
                    <div className="tm-modal" onClick={(e) => e.stopPropagation()}>
                        <div className="d-flex justify-content-between align-items-start gap-2" style={{ marginBottom: '0.45rem' }}>
                            <h3 style={{ margin: 0, fontWeight: 800, fontSize: '1.15rem', display: 'flex', alignItems: 'center', gap: 8 }}>
                                <Film size={20} style={{ color: 'var(--theme-acento, #ff4d7d)' }} /> Exportar video MP4
                            </h3>
                            <button type="button" className="tm-btn" style={{ padding: '0.25rem 0.45rem' }} onClick={closeExportModal} aria-label="Cerrar">
                                <X size={16} />
                            </button>
                        </div>
                        <p style={{ fontSize: '0.83rem', color: '#a5a5bc', marginBottom: '0.9rem' }}>
                            Genera un video <strong>720p (.mp4)</strong> con cuenta regresiva{' '}
                            <strong>#{exportTarget.items.length} → #1</strong>, recortando el momento exacto de cada
                            opening/ending con crossfade de {exportTarget.fadeSeconds}s.
                        </p>

                        {!exportJob ? (
                            <>
                                <div
                                    style={{
                                        background: 'rgba(12,12,20,0.85)',
                                        border: '1px solid rgba(255,255,255,0.08)',
                                        borderRadius: 10,
                                        padding: '0.75rem 0.9rem',
                                        marginBottom: '0.9rem',
                                        fontSize: '0.82rem',
                                        color: '#d8d8ea',
                                    }}
                                >
                                    <div>
                                        <strong>Top:</strong> {exportTarget.title}
                                    </div>
                                    <div>
                                        <strong>Clips:</strong> {exportTarget.items.length} temas ·{' '}
                                        <strong>Duración aprox.:</strong>{' '}
                                        {formatSec(
                                            exportTarget.items.reduce((acc, it) => acc + (it.length_sec || 15), 0)
                                        )}
                                    </div>
                                </div>

                                <label
                                    className="d-flex align-items-center gap-2 mb-3"
                                    style={{ fontSize: '0.84rem', color: '#e4e4f4', cursor: 'pointer' }}
                                >
                                    <input
                                        type="checkbox"
                                        checked={exportIncludeOverlay}
                                        onChange={(e) => setExportIncludeOverlay(e.target.checked)}
                                    />
                                    Incluir rótulo del puesto (#10, canción y anime) en el video
                                </label>

                                <div className="d-flex justify-content-end gap-2">
                                    <button type="button" className="tm-btn" onClick={closeExportModal}>
                                        Cancelar
                                    </button>
                                    <button
                                        type="button"
                                        className="tm-btn tm-btn-accent"
                                        disabled={isStartingExport}
                                        onClick={handleStartVideoExport}
                                    >
                                        <Film size={15} /> {isStartingExport ? 'Iniciando...' : 'Generar video MP4'}
                                    </button>
                                </div>
                            </>
                        ) : (
                            <div>
                                <div className="d-flex justify-content-between align-items-center mb-1" style={{ fontSize: '0.82rem' }}>
                                    <span style={{ color: '#e4e4f4', fontWeight: 600 }}>{exportJob.stage}</span>
                                    <span style={{ color: 'var(--theme-acento, #ff4d7d)', fontWeight: 800 }}>
                                        {exportJob.progress}%
                                    </span>
                                </div>
                                <div
                                    style={{
                                        height: 10,
                                        borderRadius: 99,
                                        background: 'rgba(255,255,255,0.09)',
                                        overflow: 'hidden',
                                        marginBottom: '0.9rem',
                                    }}
                                >
                                    <div
                                        style={{
                                            height: '100%',
                                            width: `${exportJob.progress}%`,
                                            background:
                                                exportJob.status === 'error'
                                                    ? '#fb7185'
                                                    : 'var(--theme-acento, #ff4d7d)',
                                            transition: 'width 0.35s ease',
                                        }}
                                    />
                                </div>

                                {exportJob.status === 'error' && (
                                    <div
                                        style={{
                                            fontSize: '0.8rem',
                                            color: '#fda4af',
                                            background: 'rgba(244,63,94,0.12)',
                                            border: '1px solid rgba(244,63,94,0.3)',
                                            borderRadius: 8,
                                            padding: '0.6rem 0.75rem',
                                            marginBottom: '0.9rem',
                                        }}
                                    >
                                        {exportJob.error || 'Ocurrió un error al renderizar el video.'}
                                    </div>
                                )}

                                {exportJob.status === 'ready' && (
                                    <div
                                        style={{
                                            fontSize: '0.82rem',
                                            color: '#86efac',
                                            marginBottom: '0.9rem',
                                        }}
                                    >
                                        Archivo listo: <strong>{exportJob.filename}</strong>{' '}
                                        {exportJob.file_size
                                            ? `(${(exportJob.file_size / (1024 * 1024)).toFixed(1)} MB)`
                                            : ''}
                                    </div>
                                )}

                                <div className="d-flex justify-content-end gap-2">
                                    <button type="button" className="tm-btn" onClick={closeExportModal}>
                                        Cerrar
                                    </button>
                                    {exportJob.status === 'ready' && (
                                        <a
                                            href={getMusicalTopVideoDownloadUrl(exportJob.job_id)}
                                            download={exportJob.filename}
                                            className="tm-btn tm-btn-accent"
                                            style={{ textDecoration: 'none' }}
                                        >
                                            <Download size={15} /> Descargar .mp4
                                        </a>
                                    )}
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            )}

            {/* REPRODUCTOR MODO SHOW REUTILIZABLE */}
            <MusicalTopShowOverlay show={activeShow} onClose={() => setActiveShow(null)} />

            {toastMsg && <div className="tm-toast">{toastMsg}</div>}
        </div>
    )
}
