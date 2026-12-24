import React, { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
    ArrowLeft,
    Bookmark,
    BookmarkCheck,
    BookMarked,
    CalendarCheck,
    Check,
    ChevronLeft,
    ChevronRight,
    Clock,
    Copy,
    Globe,
    GripVertical,
    Heart,
    Info,
    Layers,
    Loader2,
    Lock,
    MessageSquare,
    Pencil,
    Play,
    Plus,
    Search,
    Send,
    Shuffle,
    Star,
    Trash2,
    TrendingUp,
    Users,
    X,
} from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { useMyList } from '../../hooks/useMyList'
import { useThemeAccent } from '../../hooks/useThemeAccent'
import { navigate } from '../../utils/navigation'
import {
    createWatchGuide,
    deleteGuideComment,
    deleteWatchGuide,
    fetchWatchGuideById,
    fetchWatchGuides,
    postGuideComment,
    recommendWatchGuide,
    toggleGuideActivate,
    toggleGuideLike,
    toggleGuideSave,
    updateWatchGuide,
    type WatchGuide,
    type WatchGuideFriendEntry,
    type WatchGuideScope,
    type WatchGuideSort,
    type WatchGuideStepItem,
    type WatchGuideVisibility,
} from '../../services/guidesApi'
import { fetchFriends, type FriendUser } from '../../services/friendsApi'
import { publicarColeccion, type AutorActividad } from '../../services/feedApi'
import { alFallarPoster, medioDe } from '../mi-lista/mi-lista-data'
import './guias.css'

interface GuiasViewProps {
    initialGuideId?: string | null
    onOpenAnimeDetail?: (malId: number) => void
}

interface DraftStep {
    step_id: string
    mal_id: number
    title: string
    image_url: string
    year?: number | null
    type?: string
    by_segment: boolean
    episodes_range: string
    user_score?: number | null
    note: string
}

const TUTORIAL_STEPS = [
    {
        title: 'Con orden o sin orden (libre)',
        body: 'Crea colecciones libres (ej: Top Isekai) o activa "Con orden" para armar una guía paso a paso incluso con tramos exactos (ej: Steins;Gate Caps 1–21 → Cap 22β → Steins;Gate 0).',
    },
    {
        title: 'Arrastra y anota a tu gusto',
        body: 'Si activas el orden de visualización, arrastra cada paso para reordenarlo. En cualquier modo puedes sumar tu nota y una breve anotación por anime.',
    },
    {
        title: 'Privacidad bajo tu control',
        body: 'Tus colecciones nacen privadas (Solo yo). En cualquier momento puedes abrirlas para tus Amigos o para la Comunidad.',
    },
    {
        title: 'Activa en Agenda y recomienda',
        body: 'Activa cualquier colección creada o guardada para seguirla desde Agenda, o recomiéndala directamente a uno o varios amigos.',
    },
]

const VISIBILITY_META: Record<WatchGuideVisibility, { label: string; icon: React.ComponentType<{ size?: number }> }> = {
    private: { label: 'Solo yo', icon: Lock },
    friends: { label: 'Amigos', icon: Users },
    public: { label: 'Todos', icon: Globe },
}

function makeStepId(): string {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
}

export const GuiasView: React.FC<GuiasViewProps> = ({
    initialGuideId = null,
    onOpenAnimeDetail,
}) => {
    const { user, isAuthenticated } = useAuth()
    const queryClient = useQueryClient()
    const { filas, agregarAnime, actualizar } = useMyList()
    const { acento } = useThemeAccent()

    const [scope, setScope] = useState<WatchGuideScope>('mine')
    const [guides, setGuides] = useState<WatchGuide[]>([])
    const [isLoading, setIsLoading] = useState(true)
    const [error, setError] = useState<string | null>(null)
    const [toast, setToast] = useState<string | null>(null)

    const [mode, setMode] = useState<'list' | 'detail' | 'editor'>('list')
    const [detailTab, setDetailTab] = useState<'general' | 'lista'>('general')
    const [activeGuide, setActiveGuide] = useState<WatchGuide | null>(null)
    const [editingGuideId, setEditingGuideId] = useState<string | null>(null)

    // Estado del editor
    const [draftTitle, setDraftTitle] = useState('')
    const [draftDesc, setDraftDesc] = useState('')
    const [draftVisibility, setDraftVisibility] = useState<WatchGuideVisibility>('private')
    const [draftIsOrdered, setDraftIsOrdered] = useState<boolean>(true)
    const [draftSteps, setDraftSteps] = useState<DraftStep[]>([])
    const [pickerSearch, setPickerSearch] = useState('')
    const [isSaving, setIsSaving] = useState(false)

    // Drag & Drop
    const [draggedIdx, setDraggedIdx] = useState<number | null>(null)
    const [dragOverIdx, setDragOverIdx] = useState<number | null>(null)

    // Mini tutorial ("i")
    const [tutorialOpen, setTutorialOpen] = useState(false)
    const [tutorialStep, setTutorialStep] = useState(0)

    // Modal Recomendar a 1 o varios usuarios
    const [recommendTarget, setRecommendTarget] = useState<WatchGuide | null>(null)
    const [friendsList, setFriendsList] = useState<FriendUser[]>([])
    const [loadingFriends, setLoadingFriends] = useState(false)
    const [selectedFriendIds, setSelectedFriendIds] = useState<number[]>([])
    const [recommendMessage, setRecommendMessage] = useState('')
    const [recommendSearch, setRecommendSearch] = useState('')
    const [isSendingRecommend, setIsSendingRecommend] = useState(false)
    const [addedMalIds, setAddedMalIds] = useState<Set<number>>(() => new Set())
    const [updatingStepId, setUpdatingStepId] = useState<string | null>(null)
    const [friendsModalStep, setFriendsModalStep] = useState<{
        title: string
        friends: WatchGuideFriendEntry[]
    } | null>(null)

    // Buscador y filtros para Amigos y Comunidad
    const [searchQuery, setSearchQuery] = useState('')
    const [sortBy, setSortBy] = useState<WatchGuideSort>('recent')
    const [minScoreFilter, setMinScoreFilter] = useState<string>('')
    const [maxHoursFilter, setMaxHoursFilter] = useState<string>('')

    // Comentarios en detalle
    const [commentDraft, setCommentDraft] = useState('')
    const [isPostingComment, setIsPostingComment] = useState(false)
    const [randomPickStepId, setRandomPickStepId] = useState<string | null>(null)

    // Modal de confirmación al guardar colección (agrega animes a Mi Lista como Pendiente)
    const [saveConfirmTarget, setSaveConfirmTarget] = useState<WatchGuide | null>(null)
    const [isConfirmingSave, setIsConfirmingSave] = useState(false)

    const showToast = (msg: string) => {
        setToast(msg)
        window.setTimeout(() => setToast(null), 3200)
    }

    const loadGuides = async (targetScope: WatchGuideScope = scope) => {
        if (!isAuthenticated) {
            setGuides([])
            setIsLoading(false)
            return
        }
        setIsLoading(true)
        setError(null)
        try {
            const useFilters = targetScope === 'friends' || targetScope === 'community'
            const list = await fetchWatchGuides(
                targetScope,
                useFilters
                    ? {
                          q: searchQuery,
                          sort: sortBy,
                          minScore: minScoreFilter ? Number(minScoreFilter) : null,
                          maxHours: maxHoursFilter ? Number(maxHoursFilter) : null,
                      }
                    : {}
            )
            setGuides(list)
        } catch (err: any) {
            setError(err?.message || 'Error al cargar las guías.')
        } finally {
            setIsLoading(false)
        }
    }

    useEffect(() => {
        const timer = window.setTimeout(() => {
            loadGuides(scope)
        }, searchQuery ? 240 : 0)
        return () => window.clearTimeout(timer)
    }, [scope, isAuthenticated, searchQuery, sortBy, minScoreFilter, maxHoursFilter])

    useEffect(() => {
        if (!initialGuideId) return
        let cancelled = false
        setIsLoading(true)
        fetchWatchGuideById(initialGuideId)
            .then((g) => {
                if (!cancelled) {
                    setActiveGuide(g)
                    setMode('detail')
                }
            })
            .catch((err: any) => {
                if (!cancelled) setError(err?.message || 'No se pudo cargar la guía solicitada.')
            })
            .finally(() => {
                if (!cancelled) setIsLoading(false)
            })
        return () => {
            cancelled = true
        }
    }, [initialGuideId])

    // Cerrar tutorial o modal con Esc
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                if (saveConfirmTarget && !isConfirmingSave) setSaveConfirmTarget(null)
                else if (friendsModalStep) setFriendsModalStep(null)
                else if (tutorialOpen) setTutorialOpen(false)
                else if (recommendTarget) setRecommendTarget(null)
            }
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
    }, [tutorialOpen, recommendTarget, friendsModalStep, saveConfirmTarget, isConfirmingSave])

    const myMalIds = useMemo(() => {
        const s = new Set<number>()
        filas.forEach((f) => s.add(f.malId))
        addedMalIds.forEach((id) => s.add(id))
        return s
    }, [filas, addedMalIds])

    const draftCountByMal = useMemo(() => {
        const map = new Map<number, number>()
        for (const s of draftSteps) {
            map.set(s.mal_id, (map.get(s.mal_id) || 0) + 1)
        }
        return map
    }, [draftSteps])

    const filteredMyList = useMemo(() => {
        const q = pickerSearch.trim().toLowerCase()
        if (!q) return filas
        return filas.filter(
            (f) =>
                f.anime.title.toLowerCase().includes(q) ||
                (f.anime.studio || '').toLowerCase().includes(q)
        )
    }, [filas, pickerSearch])

    const filteredFriends = useMemo(() => {
        const q = recommendSearch.trim().toLowerCase()
        if (!q) return friendsList
        return friendsList.filter(
            (f) =>
                f.username.toLowerCase().includes(q) ||
                (f.display_name || '').toLowerCase().includes(q)
        )
    }, [friendsList, recommendSearch])

    const openCreateEditor = () => {
        setEditingGuideId(null)
        setDraftTitle('')
        setDraftDesc('')
        setDraftVisibility('private')
        setDraftIsOrdered(true)
        setDraftSteps([])
        setPickerSearch('')
        setError(null)
        setMode('editor')
    }

    const openEditEditor = (guide: WatchGuide) => {
        setEditingGuideId(guide.id)
        setDraftTitle(guide.title)
        setDraftDesc(guide.description || '')
        setDraftVisibility(guide.visibility || (guide.is_public ? 'public' : 'private'))
        setDraftIsOrdered(guide.is_ordered !== false)
        setDraftSteps(
            (guide.items || []).map((it) => ({
                step_id: it.step_id || makeStepId(),
                mal_id: it.mal_id,
                title: it.title,
                image_url: it.image_url,
                year: it.year ?? null,
                type: it.type || 'TV',
                by_segment: Boolean(it.episodes_range && it.episodes_range.trim()),
                episodes_range: it.episodes_range || '',
                user_score: it.user_score ?? null,
                note: it.note || '',
            }))
        )
        setPickerSearch('')
        setError(null)
        setMode('editor')
    }

    const addAnimeToDraft = (malId: number) => {
        const fila = filas.find((f) => f.malId === malId)
        if (!fila) return
        setDraftSteps((prev) => [
            ...prev,
            {
                step_id: makeStepId(),
                mal_id: fila.malId,
                title: fila.anime.title,
                image_url: fila.anime.imageUrl,
                year: fila.anime.year || null,
                type: medioDe(fila.anime),
                by_segment: prev.some((s) => s.mal_id === malId),
                episodes_range: '',
                user_score: fila.nota ?? null,
                note: prev.some((s) => s.mal_id === malId)
                    ? ''
                    : fila.comentario
                      ? fila.comentario.slice(0, 280)
                      : '',
            },
        ])
    }

    const duplicateStep = (idx: number) => {
        setDraftSteps((prev) => {
            const target = prev[idx]
            if (!target) return prev
            const clone: DraftStep = {
                ...target,
                step_id: makeStepId(),
                by_segment: true,
                episodes_range: '',
                note: '',
            }
            const copy = [...prev]
            copy.splice(idx + 1, 0, clone)
            return copy
        })
    }

    const handleDropStep = (targetIdx: number) => {
        if (draggedIdx === null || draggedIdx === targetIdx) {
            setDraggedIdx(null)
            setDragOverIdx(null)
            return
        }
        setDraftSteps((prev) => {
            const copy = [...prev]
            const [moved] = copy.splice(draggedIdx, 1)
            copy.splice(targetIdx, 0, moved)
            return copy
        })
        setDraggedIdx(null)
        setDragOverIdx(null)
    }

    const handleSaveGuide = async (e: React.FormEvent) => {
        e.preventDefault()
        if (!draftTitle.trim()) {
            setError('Escribe un título para tu colección.')
            return
        }
        if (draftSteps.length === 0) {
            setError('Agrega al menos 1 anime desde tu lista.')
            return
        }
        setIsSaving(true)
        setError(null)
        try {
            const payload = {
                title: draftTitle.trim(),
                description: draftDesc.trim(),
                visibility: draftVisibility,
                is_ordered: draftIsOrdered,
                items: draftSteps.map((s) => ({
                    step_id: s.step_id,
                    mal_id: s.mal_id,
                    title: s.title,
                    image_url: s.image_url,
                    year: s.year,
                    type: s.type,
                    episodes_range: draftIsOrdered && s.by_segment ? s.episodes_range.trim() : '',
                    user_score: s.user_score,
                    note: s.note,
                })),
            }
            const saved = editingGuideId
                ? await updateWatchGuide(editingGuideId, payload)
                : await createWatchGuide(payload)
            setActiveGuide(saved)
            setMode('detail')
            navigate(`/colecciones/${saved.id}`)
            showToast(editingGuideId ? 'Colección guardada.' : '¡Colección creada!')
            loadGuides('mine')
            setScope('mine')
        } catch (err: any) {
            setError(err?.message || 'No se pudo guardar la colección.')
        } finally {
            setIsSaving(false)
        }
    }

    const handleDeleteGuide = async (guide: WatchGuide) => {
        if (!window.confirm(`¿Eliminar la colección "${guide.title}"?`)) return
        try {
            await deleteWatchGuide(guide.id)
            setGuides((prev) => prev.filter((g) => g.id !== guide.id))
            if (activeGuide?.id === guide.id) {
                setActiveGuide(null)
                setMode('list')
                navigate('/colecciones')
            }
            showToast('Colección eliminada.')
        } catch (err: any) {
            setError(err?.message || 'Error al eliminar la colección.')
        }
    }

    const openRecommendModal = async (guide: WatchGuide) => {
        setRecommendTarget(guide)
        setSelectedFriendIds([])
        setRecommendMessage('')
        setRecommendSearch('')
        if (friendsList.length === 0 && isAuthenticated) {
            setLoadingFriends(true)
            try {
                const list = await fetchFriends()
                setFriendsList(list)
            } catch {
                setFriendsList([])
            } finally {
                setLoadingFriends(false)
            }
        }
    }

    const handleSendRecommendToUsers = async (e: React.FormEvent) => {
        e.preventDefault()
        if (!recommendTarget || selectedFriendIds.length === 0 || isSendingRecommend) return
        setIsSendingRecommend(true)
        try {
            const res = await recommendWatchGuide(recommendTarget.id, {
                recipient_ids: selectedFriendIds,
                message: recommendMessage.trim(),
            })
            showToast(res.message)
            setRecommendTarget(null)
        } catch (err: any) {
            showToast(err?.message || 'No se pudo enviar la recomendación.')
        } finally {
            setIsSendingRecommend(false)
        }
    }

    const handleShareToFeed = async (guide: WatchGuide) => {
        if (!user) return
        try {
            const autor: AutorActividad = {
                id: String(user.id),
                nombre: user.display_name || user.username,
                usuario: user.username,
                avatarUrl: user.avatar_url || '',
            }
            const resumenOrden = guide.items
                .slice(0, 4)
                .map((it, idx) => `${idx + 1}. ${it.title}${it.episodes_range ? ` (${it.episodes_range})` : ''}`)
                .join(' → ')
            await publicarColeccion(autor, {
                titulo: `Guía: ${guide.title}`,
                descripcion: guide.description
                    ? `${guide.description} · ${resumenOrden}`
                    : resumenOrden,
                mediaKind: 'anime',
                items: guide.items.map((it) => ({
                    malId: it.mal_id,
                    mediaId: it.mal_id,
                    titulo: it.title,
                    imagenUrl: it.image_url,
                    mediaKind: 'anime',
                })),
            })
            showToast('Guía compartida en El Tablón.')
            setRecommendTarget(null)
        } catch (err: any) {
            showToast(err?.message || 'No se pudo compartir en El Tablón.')
        }
    }

    const handleCopyLink = (guide: WatchGuide) => {
        const url = `${window.location.origin}/colecciones/${guide.id}`
        navigator.clipboard?.writeText(url).catch(() => {})
        showToast('Enlace copiado.')
    }

    const handleQuickAddAnime = async (step: WatchGuide['items'][number]) => {
        if (!isAuthenticated) {
            const dialog = document.getElementById('loginDialog') as HTMLDialogElement | null
            dialog?.showModal()
            return
        }
        try {
            await agregarAnime({
                malId: step.mal_id,
                estado: 'pendiente',
                episodiosVistos: 0,
                nota: null,
                favorito: false,
                tags: [],
                comentario: '',
            })
            setAddedMalIds((prev) => new Set(prev).add(step.mal_id))
            showToast(`"${step.title}" agregado a tu lista.`)
        } catch {
            showToast('No se pudo agregar a tu lista.')
        }
    }

    const openGuideDetail = async (g: WatchGuide) => {
        setActiveGuide(g)
        setDetailTab('general')
        setMode('detail')
        navigate(`/colecciones/${g.id}`)
        try {
            const fresh = await fetchWatchGuideById(g.id)
            setActiveGuide(fresh)
        } catch {
            // mantener preview local
        }
    }

    const handleAdvanceEpisodeInGuide = async (step: WatchGuideStepItem, markCompleted = false) => {
        if (!isAuthenticated) {
            const dialog = document.getElementById('loginDialog') as HTMLDialogElement | null
            dialog?.showModal()
            return
        }
        if (!activeGuide) return
        setUpdatingStepId(step.step_id)
        try {
            const existing = filas.find((f) => f.malId === step.mal_id)
            const targetEnd = step.end_ep || step.anime_episodes || 1
            const animeTotal = step.anime_episodes || targetEnd
            const currentRaw = step.viewer_raw_episodes_watched ?? existing?.episodiosVistos ?? 0

            const nextEps = markCompleted
                ? Math.max(currentRaw, targetEnd)
                : Math.min(animeTotal, currentRaw + 1)
            const finishedWholeAnime = nextEps >= animeTotal && !step.episodes_range
            const nextStatus = finishedWholeAnime || (markCompleted && !step.episodes_range) ? 'visto' : 'viendo'

            if (existing) {
                actualizar(step.mal_id, {
                    episodiosVistos: nextEps,
                    estado: nextStatus,
                })
            } else {
                await agregarAnime({
                    malId: step.mal_id,
                    estado: nextStatus,
                    episodiosVistos: nextEps,
                    nota: null,
                    favorito: false,
                    tags: [],
                    comentario: '',
                })
                setAddedMalIds((prev) => new Set(prev).add(step.mal_id))
            }

            // Esperar brevemente para que la mutación impacte en el backend y refrescar métricas/agenda
            window.setTimeout(async () => {
                try {
                    const fresh = await fetchWatchGuideById(activeGuide.id)
                    setActiveGuide(fresh)
                } catch {
                    // silencioso
                } finally {
                    setUpdatingStepId(null)
                }
            }, 350)
        } catch {
            setUpdatingStepId(null)
            showToast('No se pudo actualizar tu progreso.')
        }
    }

    const openTutorial = () => {
        setTutorialStep(0)
        setTutorialOpen(true)
    }

    const handleToggleLike = async (g: WatchGuide) => {
        if (!isAuthenticated) {
            const dialog = document.getElementById('loginDialog') as HTMLDialogElement | null
            dialog?.showModal()
            return
        }
        try {
            const res = await toggleGuideLike(g.id)
            setGuides((prev) =>
                prev.map((item) =>
                    item.id === g.id ? { ...item, liked_by_me: res.liked, likes_count: res.likes_count } : item
                )
            )
            setActiveGuide((prev) =>
                prev && prev.id === g.id ? { ...prev, liked_by_me: res.liked, likes_count: res.likes_count } : prev
            )
        } catch (err: any) {
            showToast(err?.message || 'No se pudo actualizar el me gusta.')
        }
    }

    const executeToggleSave = async (g: WatchGuide) => {
        setIsConfirmingSave(true)
        try {
            const res = await toggleGuideSave(g.id)
            setGuides((prev) =>
                prev
                    .map((item) =>
                        item.id === g.id ? { ...item, is_saved: res.saved, is_active: res.is_active } : item
                    )
                    .filter((item) => !(scope === 'mine' && !item.is_owner && !item.is_saved))
            )
            setActiveGuide((prev) =>
                prev && prev.id === g.id ? { ...prev, is_saved: res.saved, is_active: res.is_active } : prev
            )
            if (res.saved) {
                queryClient.invalidateQueries({ queryKey: ['my-list'] })
                queryClient.invalidateQueries({ queryKey: ['agenda'] })
            }
            if (res.saved) {
                setAddedMalIds((prev) => {
                    const next = new Set(prev)
                    ;(g.items || []).forEach((it) => next.add(it.mal_id))
                    return next
                })
                queryClient.invalidateQueries({ queryKey: ['my-list'] })
                queryClient.invalidateQueries({ queryKey: ['agenda'] })
                if (activeGuide && activeGuide.id === g.id) {
                    fetchWatchGuideById(g.id)
                        .then((fresh) => setActiveGuide(fresh))
                        .catch(() => {})
                }
                const addedCount = Number(res.added_to_list_count || 0)
                if (addedCount > 0) {
                    showToast(
                        `Colección guardada · ${addedCount} ${addedCount === 1 ? 'anime agregado' : 'animes agregados'} a Mi Lista en estado Pendiente.`
                    )
                } else {
                    showToast('Colección guardada en tus colecciones.')
                }
            } else {
                showToast('Colección quitada de tus guardadas.')
            }
            setSaveConfirmTarget(null)
        } catch (err: any) {
            showToast(err?.message || 'No se pudo guardar la colección.')
        } finally {
            setIsConfirmingSave(false)
        }
    }

    const handleToggleSave = async (g: WatchGuide) => {
        if (!isAuthenticated) {
            const dialog = document.getElementById('loginDialog') as HTMLDialogElement | null
            dialog?.showModal()
            return
        }
        if (g.is_saved) {
            await executeToggleSave(g)
            return
        }
        setSaveConfirmTarget(g)
    }

    const handleToggleActivate = async (g: WatchGuide) => {
        if (!isAuthenticated) {
            const dialog = document.getElementById('loginDialog') as HTMLDialogElement | null
            dialog?.showModal()
            return
        }
        try {
            const res = await toggleGuideActivate(g.id)
            setGuides((prev) =>
                prev.map((item) =>
                    item.id === g.id ? { ...item, is_saved: res.saved, is_active: res.is_active } : item
                )
            )
            setActiveGuide((prev) =>
                prev && prev.id === g.id ? { ...prev, is_saved: res.saved, is_active: res.is_active } : prev
            )
            if (res.saved) {
                queryClient.invalidateQueries({ queryKey: ['my-list'] })
                queryClient.invalidateQueries({ queryKey: ['agenda'] })
            }
            showToast(
                res.is_active
                    ? 'Guía activada: ahora aparecerá en tu Agenda.'
                    : 'Guía desactivada de tu Agenda.'
            )
        } catch (err: any) {
            showToast(err?.message || 'No se pudo activar la guía.')
        }
    }

    const handleSubmitComment = async (e: React.FormEvent) => {
        e.preventDefault()
        if (!activeGuide || !commentDraft.trim()) return
        if (!isAuthenticated) {
            const dialog = document.getElementById('loginDialog') as HTMLDialogElement | null
            dialog?.showModal()
            return
        }
        setIsPostingComment(true)
        try {
            const res = await postGuideComment(activeGuide.id, commentDraft.trim())
            setActiveGuide((prev) =>
                prev ? { ...prev, comments: res.comments, comments_count: res.comments_count } : prev
            )
            setGuides((prev) =>
                prev.map((item) =>
                    item.id === activeGuide.id ? { ...item, comments_count: res.comments_count } : item
                )
            )
            setCommentDraft('')
        } catch (err: any) {
            showToast(err?.message || 'No se pudo publicar el comentario.')
        } finally {
            setIsPostingComment(false)
        }
    }

    const handleDeleteComment = async (commentId: string) => {
        if (!activeGuide) return
        try {
            const res = await deleteGuideComment(activeGuide.id, commentId)
            setActiveGuide((prev) =>
                prev ? { ...prev, comments: res.comments, comments_count: res.comments_count } : prev
            )
            setGuides((prev) =>
                prev.map((item) =>
                    item.id === activeGuide.id ? { ...item, comments_count: res.comments_count } : item
                )
            )
        } catch (err: any) {
            showToast(err?.message || 'No se pudo eliminar el comentario.')
        }
    }

    return (
        <section className="guias-root flex-grow-1" style={{ '--ml-acento': acento } as CSSProperties}>
            <div className="container">
                {toast && (
                    <div
                        className="mb-3 px-3 py-2 rounded-3 small fw-semibold d-flex align-items-center justify-content-between"
                        style={{
                            backgroundColor: 'color-mix(in srgb, var(--ml-acento) 16%, #111116)',
                            border: '1px solid color-mix(in srgb, var(--ml-acento) 45%, transparent)',
                            color: '#ffffff',
                        }}
                    >
                        <span>{toast}</span>
                        <button type="button" className="btn btn-link p-0 text-white" onClick={() => setToast(null)}>
                            <X size={14} />
                        </button>
                    </div>
                )}

                {error && (
                    <div
                        className="mb-3 px-3 py-2 rounded-3 small d-flex align-items-center justify-content-between"
                        style={{
                            backgroundColor: 'rgba(239, 68, 68, 0.14)',
                            border: '1px solid rgba(239, 68, 68, 0.4)',
                            color: '#fca5a5',
                        }}
                    >
                        <span>{error}</span>
                        <button type="button" className="btn btn-link p-0 text-danger" onClick={() => setError(null)}>
                            <X size={14} />
                        </button>
                    </div>
                )}

                {/* ======================================================
                    MODO 1: LISTA DE GUÍAS
                   ====================================================== */}
                {mode === 'list' && (
                    <>
                        <header className="guias-header">
                            <div>
                                <span className="ml-eyebrow">MI ESPACIO</span>
                                <h1 className="ml-titulo">Colecciones</h1>
                                <p className="ml-sub mb-0">
                                    Crea guías con orden de visualización o colecciones libres para compartir con tus amigos.
                                </p>
                            </div>
                            <div className="guias-header-actions">
                                {isAuthenticated && (
                                    <button type="button" className="ml-btn ml-btn-acento" onClick={openCreateEditor}>
                                        <Plus size={16} /> Nueva Colección
                                    </button>
                                )}
                                <button
                                    type="button"
                                    className="guias-info-btn"
                                    onClick={openTutorial}
                                    title="¿Cómo funcionan las Colecciones?"
                                    aria-label="Tutorial de Colecciones"
                                >
                                    <Info size={17} />
                                </button>
                            </div>
                        </header>

                        <div className="guias-scope-tabs" role="tablist">
                            {(
                                [
                                    { id: 'mine', label: 'Mis Colecciones y Guardadas', icon: BookMarked },
                                    { id: 'friends', label: 'Amigos', icon: Users },
                                    { id: 'community', label: 'Comunidad', icon: Globe },
                                ] as Array<{ id: WatchGuideScope; label: string; icon: React.ComponentType<{ size?: number }> }>
                            ).map((tab) => {
                                const Icon = tab.icon
                                return (
                                    <button
                                        key={tab.id}
                                        type="button"
                                        role="tab"
                                        aria-selected={scope === tab.id}
                                        className={`guias-scope-btn ${scope === tab.id ? 'active' : ''}`}
                                        onClick={() => setScope(tab.id)}
                                    >
                                        <Icon size={14} />
                                        <span>{tab.label}</span>
                                    </button>
                                )
                            })}
                        </div>

                        {/* Buscador y Filtros para Guías de Amigos y Comunidad */}
                        {(scope === 'friends' || scope === 'community') && (
                            <div className="guias-filter-bar">
                                <div className="guias-filter-search">
                                    <Search size={14} className="guias-filter-search-icon" />
                                    <input
                                        type="text"
                                        className="guia-field guia-field-sm"
                                        style={{ paddingLeft: 32 }}
                                        placeholder="Buscar por título, anime o autor..."
                                        value={searchQuery}
                                        onChange={(e) => setSearchQuery(e.target.value)}
                                    />
                                </div>
                                <select
                                    className="guia-field guia-field-sm guias-filter-select"
                                    value={sortBy}
                                    onChange={(e) => setSortBy(e.target.value as WatchGuideSort)}
                                    aria-label="Ordenar guías"
                                >
                                    <option value="recent">Más recientes</option>
                                    <option value="likes">Más me gusta</option>
                                    <option value="score">Mejor nota media</option>
                                    <option value="short">Más cortas (horas)</option>
                                </select>
                                <select
                                    className="guia-field guia-field-sm guias-filter-select"
                                    value={minScoreFilter}
                                    onChange={(e) => setMinScoreFilter(e.target.value)}
                                    aria-label="Nota mínima"
                                >
                                    <option value="">Nota: Todas</option>
                                    <option value="7">★ 7.0+</option>
                                    <option value="8">★ 8.0+</option>
                                    <option value="8.5">★ 8.5+</option>
                                </select>
                                <select
                                    className="guia-field guia-field-sm guias-filter-select"
                                    value={maxHoursFilter}
                                    onChange={(e) => setMaxHoursFilter(e.target.value)}
                                    aria-label="Duración máxima"
                                >
                                    <option value="">Duración: Todas</option>
                                    <option value="12">Hasta 12 h</option>
                                    <option value="25">Hasta 25 h</option>
                                    <option value="50">Hasta 50 h</option>
                                </select>
                                {(searchQuery || sortBy !== 'recent' || minScoreFilter || maxHoursFilter) && (
                                    <button
                                        type="button"
                                        className="ml-btn ml-btn-sm"
                                        onClick={() => {
                                            setSearchQuery('')
                                            setSortBy('recent')
                                            setMinScoreFilter('')
                                            setMaxHoursFilter('')
                                        }}
                                    >
                                        <X size={13} /> Limpiar
                                    </button>
                                )}
                            </div>
                        )}

                        {isLoading ? (
                            <div className="py-5 text-center text-secondary">
                                <Loader2 size={28} className="mb-2" style={{ animation: 'spin 1s linear infinite' }} />
                            </div>
                        ) : guides.length === 0 ? (
                            <div
                                className="text-center py-5 px-3 rounded-4"
                                style={{ background: '#111116', border: '1px dashed rgba(255,255,255,0.12)' }}
                            >
                                <BookMarked size={32} className="mb-2" style={{ color: acento }} />
                                <h3 className="h6 text-white fw-bold mb-2">
                                    {scope === 'mine'
                                        ? 'Sin colecciones creadas aún'
                                        : scope === 'friends'
                                          ? 'Sin colecciones de amigos todavía'
                                          : 'Sin colecciones públicas todavía'}
                                </h3>
                                {scope === 'mine' && isAuthenticated && (
                                    <button type="button" className="ml-btn ml-btn-acento mt-1" onClick={openCreateEditor}>
                                        <Plus size={15} /> Crear mi primera colección
                                    </button>
                                )}
                            </div>
                        ) : (
                            <div className="guias-grid">
                                {guides.map((g) => {
                                    const visInfo = VISIBILITY_META[g.visibility || 'private']
                                    const VisIcon = visInfo.icon
                                    const isOrdered = g.is_ordered !== false
                                    return (
                                        <article key={g.id} className="guia-card">
                                            <div
                                                className="guia-card-posters"
                                                onClick={() => openGuideDetail(g)}
                                            >
                                                {g.items.slice(0, 4).map((it, idx) => (
                                                    <div key={`${g.id}-${it.step_id || idx}`} className="guia-card-poster-slot">
                                                        <img src={it.image_url} alt={it.title} loading="lazy" onError={alFallarPoster} />
                                                        {isOrdered && <span className="guia-card-step-num">{idx + 1}</span>}
                                                    </div>
                                                ))}
                                                {g.items_count > 4 && (
                                                    <div className="guia-card-more">+{g.items_count - 4}</div>
                                                )}
                                            </div>

                                            <div className="guia-card-body">
                                                <div className="guia-card-meta-row">
                                                    <span className="small text-secondary d-inline-flex align-items-center gap-1" style={{ fontSize: '0.73rem' }}>
                                                        <VisIcon size={11} />
                                                        {visInfo.label} · {g.unique_animes_count ?? g.items_count} animes
                                                        {!isOrdered ? ' · Sin orden' : ''}
                                                        {g.hours_total ? ` · ${g.hours_total}h` : ''}
                                                    </span>
                                                    <div className="guia-card-badges">
                                                        {g.is_active && (
                                                            <span className="guia-active-pill" title="Visible en tu Agenda">
                                                                <CalendarCheck size={10} /> En Agenda
                                                            </span>
                                                        )}
                                                        {!g.is_owner && g.is_saved && (
                                                            <span className="guia-saved-pill">Guardada</span>
                                                        )}
                                                        {g.avg_score !== null && (
                                                            <span className="guia-score-pill">
                                                                <Star size={11} fill="currentColor" /> {g.avg_score.toFixed(1)}
                                                            </span>
                                                        )}
                                                    </div>
                                                </div>

                                                <div className="guia-card-title-block">
                                                    <h2
                                                        className="guia-card-title"
                                                        onClick={() => openGuideDetail(g)}
                                                    >
                                                        {g.title}
                                                    </h2>
                                                    <div className="small text-secondary" style={{ fontSize: '0.73rem', marginTop: 2 }}>
                                                        por @{g.author.username}
                                                    </div>
                                                </div>

                                                {g.description && <p className="guia-card-desc">{g.description}</p>}

                                                {g.progress && (
                                                    <div className="guia-card-progress">
                                                        <div className="d-flex justify-content-between small text-secondary mb-1" style={{ fontSize: '0.72rem' }}>
                                                            <span>Tu avance: <strong className="text-white">{g.progress.percent}%</strong></span>
                                                            <span>{g.progress.completed_steps}/{g.progress.total_steps} vistos</span>
                                                        </div>
                                                        <div className="guia-progress-track" style={{ height: 5 }}>
                                                            <div
                                                                className="guia-progress-fill"
                                                                style={{ width: `${g.progress.percent}%` }}
                                                            />
                                                        </div>
                                                    </div>
                                                )}
                                            </div>

                                            <div className="guia-card-footer">
                                                {/* Acción principal + acciones sociales / de seguimiento */}
                                                <div className="guia-card-footer-group">
                                                    <button
                                                        type="button"
                                                        className="ml-btn ml-btn-sm ml-btn-acento"
                                                        onClick={() => openGuideDetail(g)}
                                                    >
                                                        Ver colección
                                                    </button>

                                                    <div className="guia-icon-actions">
                                                        <button
                                                            type="button"
                                                            className={`guia-icon-btn ${g.liked_by_me ? 'is-liked' : ''}`}
                                                            onClick={() => handleToggleLike(g)}
                                                            title="Me gusta"
                                                        >
                                                            <Heart size={15} fill={g.liked_by_me ? 'currentColor' : 'none'} />
                                                            <span>{g.likes_count ?? 0}</span>
                                                        </button>
                                                        <button
                                                            type="button"
                                                            className="guia-icon-btn"
                                                            onClick={() => openGuideDetail(g)}
                                                            title="Comentarios"
                                                        >
                                                            <MessageSquare size={15} />
                                                            <span>{g.comments_count ?? 0}</span>
                                                        </button>
                                                        {!g.is_owner && (
                                                            <button
                                                                type="button"
                                                                className={`guia-icon-btn ${g.is_saved ? 'is-saved' : ''}`}
                                                                title={g.is_saved ? 'Quitar de guardadas' : 'Guardar colección'}
                                                                onClick={() => handleToggleSave(g)}
                                                            >
                                                                {g.is_saved ? <BookmarkCheck size={15} /> : <Bookmark size={15} />}
                                                            </button>
                                                        )}
                                                        {(g.is_owner || g.is_saved) && (
                                                            <button
                                                                type="button"
                                                                className={`guia-icon-btn ${g.is_active ? 'is-agenda-active' : ''}`}
                                                                title={g.is_active ? 'Quitar de Agenda' : 'Activar en Agenda'}
                                                                onClick={() => handleToggleActivate(g)}
                                                            >
                                                                <CalendarCheck size={15} />
                                                            </button>
                                                        )}
                                                        <button
                                                            type="button"
                                                            className="guia-icon-btn"
                                                            title="Recomendar a amigos"
                                                            onClick={() => openRecommendModal(g)}
                                                        >
                                                            <Send size={14} />
                                                        </button>
                                                    </div>
                                                </div>

                                                {/* Acciones exclusivas del creador (editar / eliminar) */}
                                                {g.is_owner && (
                                                    <div className="guia-card-owner-actions">
                                                        <button
                                                            type="button"
                                                            className="guia-icon-btn"
                                                            title="Editar colección"
                                                            onClick={() => openEditEditor(g)}
                                                        >
                                                            <Pencil size={14} />
                                                        </button>
                                                        <button
                                                            type="button"
                                                            className="guia-icon-btn is-danger"
                                                            title="Eliminar colección"
                                                            onClick={() => handleDeleteGuide(g)}
                                                        >
                                                            <Trash2 size={14} />
                                                        </button>
                                                    </div>
                                                )}
                                            </div>
                                        </article>
                                    )
                                })}
                            </div>
                        )}
                    </>
                )}

                {/* ======================================================
                    MODO 2: DETALLE DE GUÍA
                   ====================================================== */}
                {mode === 'detail' && activeGuide && (
                    <div>
                        <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
                            <button
                                type="button"
                                className="ml-btn ml-btn-sm"
                                onClick={() => {
                                    setMode('list')
                                    setActiveGuide(null)
                                    navigate('/colecciones')
                                }}
                            >
                                <ArrowLeft size={14} /> Volver
                            </button>
                            <div className="d-flex flex-wrap align-items-center gap-2">
                                <button
                                    type="button"
                                    className={`ml-btn ml-btn-sm ${activeGuide.liked_by_me ? 'guia-like-active' : ''}`}
                                    onClick={() => handleToggleLike(activeGuide)}
                                >
                                    <Heart size={14} fill={activeGuide.liked_by_me ? 'currentColor' : 'none'} />
                                    <span>{activeGuide.likes_count ?? 0}</span>
                                </button>
                                {!activeGuide.is_owner && (
                                    <button
                                        type="button"
                                        className={`ml-btn ml-btn-sm ${activeGuide.is_saved ? 'guia-saved-btn' : ''}`}
                                        onClick={() => handleToggleSave(activeGuide)}
                                    >
                                        {activeGuide.is_saved ? <BookmarkCheck size={14} /> : <Bookmark size={14} />}
                                        <span>{activeGuide.is_saved ? 'Guardada' : 'Guardar'}</span>
                                    </button>
                                )}
                                <button
                                    type="button"
                                    className={`ml-btn ml-btn-sm ${activeGuide.is_active ? 'guia-agenda-active-btn' : ''}`}
                                    onClick={() => handleToggleActivate(activeGuide)}
                                >
                                    <CalendarCheck size={14} />
                                    <span>{activeGuide.is_active ? 'Activa en Agenda' : 'Activar en Agenda'}</span>
                                </button>
                                <button
                                    type="button"
                                    className="ml-btn ml-btn-sm"
                                    onClick={() => openRecommendModal(activeGuide)}
                                >
                                    <Send size={14} /> Recomendar
                                </button>
                                <button
                                    type="button"
                                    className="ml-btn ml-btn-sm"
                                    onClick={() => handleCopyLink(activeGuide)}
                                >
                                    <Copy size={14} /> Enlace
                                </button>
                                {activeGuide.is_owner && (
                                    <button
                                        type="button"
                                        className="ml-btn ml-btn-sm ml-btn-acento"
                                        onClick={() => openEditEditor(activeGuide)}
                                    >
                                        <Pencil size={14} /> Editar
                                    </button>
                                )}
                                <button
                                    type="button"
                                    className="guias-info-btn"
                                    onClick={openTutorial}
                                    title="Tutorial de Guías"
                                >
                                    <Info size={16} />
                                </button>
                            </div>
                        </div>

                        <div className="guia-detail-header">
                            <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-1">
                                <span className="ml-eyebrow mb-0 d-inline-flex align-items-center gap-1.5">
                                    @{activeGuide.author.username} · {VISIBILITY_META[activeGuide.visibility || 'private'].label}
                                    {' · '}
                                    {activeGuide.is_ordered === false ? 'Colección libre (sin orden)' : 'Con orden de visualización'}
                                </span>
                            </div>
                            <h1 className="h3 text-white fw-bold mb-1">{activeGuide.title}</h1>
                            {activeGuide.description && (
                                <p className="text-secondary mb-0" style={{ fontSize: '0.9rem' }}>
                                    {activeGuide.description}
                                </p>
                            )}
                        </div>

                        {/* Pestañas de la vista de guía: General vs Lista */}
                        <div className="guias-scope-tabs mb-3" role="tablist" aria-label="Secciones de la guía">
                            <button
                                type="button"
                                role="tab"
                                aria-selected={detailTab === 'general'}
                                className={`guias-scope-btn ${detailTab === 'general' ? 'active' : ''}`}
                                onClick={() => setDetailTab('general')}
                            >
                                <TrendingUp size={14} />
                                <span>General</span>
                            </button>
                            <button
                                type="button"
                                role="tab"
                                aria-selected={detailTab === 'lista'}
                                className={`guias-scope-btn ${detailTab === 'lista' ? 'active' : ''}`}
                                onClick={() => setDetailTab('lista')}
                            >
                                <Layers size={14} />
                                <span>Lista ({activeGuide.items_count})</span>
                            </button>
                        </div>

                        {/* PESTAÑA GENERAL: KPIs + Agenda + Curva de Notas */}
                        {detailTab === 'general' && (() => {
                            const prog = activeGuide.progress
                            const totalAnimes = activeGuide.unique_animes_count ?? activeGuide.items_count
                            const hoursTotal = prog?.hours_total ?? activeGuide.hours_total ?? 0
                            const completedAnimes = prog?.completed_animes ?? 0
                            const pct = prog?.percent ?? 0
                            const peakScore = Math.max(
                                0,
                                ...activeGuide.items.map((it) => Number(it.effective_score || it.user_score || it.mal_score || 0))
                            )
                            const peakItem = activeGuide.items.find(
                                (it) => Number(it.effective_score || it.user_score || it.mal_score || 0) === peakScore && peakScore > 0
                            )
                            const curStep = prog?.current_step || null
                            const curStepObj = curStep
                                ? activeGuide.items.find((it) => it.step_id === curStep.step_id) || null
                                : null
                            const userAvatarUrl =
                                user?.avatar_url || '/media/avatars/crunchyroll_classic_collection/classic-hime-avatar-1.webp'
                            const isOrderedGuide = activeGuide.is_ordered !== false

                            // Datos específicos para colecciones libres (sin orden)
                            const seenSteps = activeGuide.items.filter((it) => Boolean(it.viewer_completed))
                            const inProgressSteps = activeGuide.items.filter(
                                (it) =>
                                    !it.viewer_completed &&
                                    (it.viewer_status === 'viendo' || (it.viewer_raw_episodes_watched || 0) > 0)
                            )
                            const unwatchedSteps = activeGuide.items.filter(
                                (it) =>
                                    !it.viewer_completed &&
                                    !(it.viewer_status === 'viendo' || (it.viewer_raw_episodes_watched || 0) > 0)
                            )
                            const topRatedSteps = [...activeGuide.items]
                                .sort((a, b) => {
                                    const sa = Number(a.effective_score || a.user_score || a.mal_score || 0)
                                    const sb = Number(b.effective_score || b.user_score || b.mal_score || 0)
                                    return sb - sa
                                })
                                .slice(0, 3)
                            const pickedStep =
                                (randomPickStepId
                                    ? unwatchedSteps.find((it) => it.step_id === randomPickStepId)
                                    : null) ||
                                unwatchedSteps[0] ||
                                null

                            const pickRandomUnwatched = () => {
                                if (unwatchedSteps.length === 0) return
                                if (unwatchedSteps.length === 1) {
                                    setRandomPickStepId(unwatchedSteps[0].step_id)
                                    return
                                }
                                const pool = unwatchedSteps.filter((it) => it.step_id !== pickedStep?.step_id)
                                const chosen = pool[Math.floor(Math.random() * pool.length)] || unwatchedSteps[0]
                                setRandomPickStepId(chosen.step_id)
                            }

                            const totalCountSafe = Math.max(1, activeGuide.items.length)
                            const seenPctBar = (seenSteps.length / totalCountSafe) * 100
                            const watchingPctBar = (inProgressSteps.length / totalCountSafe) * 100
                            const pendingPctBar = Math.max(0, 100 - seenPctBar - watchingPctBar)

                            return (
                                <>
                                    <div className="guia-kpi-grid">
                                        <div className="guia-kpi-card">
                                            <span className="guia-kpi-label">Animes en la colección</span>
                                            <span className="guia-kpi-value">{totalAnimes}</span>
                                            <span className="guia-kpi-sub">
                                                {isOrderedGuide
                                                    ? `${activeGuide.items_count} pasos en orden`
                                                    : 'Sin orden fijo'}
                                            </span>
                                        </div>
                                        <div className="guia-kpi-card">
                                            <span className="guia-kpi-label">Nota media</span>
                                            <span className="guia-kpi-value" style={{ color: '#fbbf24' }}>
                                                {activeGuide.avg_score !== null ? `★ ${activeGuide.avg_score.toFixed(2)}` : 'S/N'}
                                            </span>
                                            <span className="guia-kpi-sub text-truncate">
                                                {peakItem
                                                    ? isOrderedGuide
                                                        ? `Pico: #${peakItem.order} (${peakScore.toFixed(1)})`
                                                        : `Mejor: ${peakItem.title} (${peakScore.toFixed(1)})`
                                                    : 'Sin notas aún'}
                                            </span>
                                        </div>
                                        <div className="guia-kpi-card">
                                            <span className="guia-kpi-label">Duración total</span>
                                            <span className="guia-kpi-value">{hoursTotal} h</span>
                                            <span className="guia-kpi-sub">
                                                {prog ? `${prog.total_episodes} capítulos` : 'Estimado'}
                                            </span>
                                        </div>
                                        <div className="guia-kpi-card">
                                            <span className="guia-kpi-label">Ya viste</span>
                                            <span className="guia-kpi-value" style={{ color: '#34d399' }}>
                                                {completedAnimes}/{totalAnimes}
                                            </span>
                                            <span className="guia-kpi-sub">{pct}% de la colección</span>
                                        </div>
                                    </div>

                                    {!isOrderedGuide ? (
                                        /* ==========================================================
                                           MENÚ GENERAL PARA COLECCIONES LIBRES (SIN ORDEN)
                                           Izquierda: Avance en Paralelo | Derecha: Mejores + Estado
                                           ========================================================== */
                                        <div className="guia-insights-grid">
                                            {/* Bloque Izquierdo: Tu Avance en Paralelo */}
                                            <div className="guia-agenda-card">
                                                <div className="d-flex align-items-center justify-content-between gap-2">
                                                    <span className="guia-label mb-0 d-inline-flex align-items-center gap-1.5">
                                                        <Clock size={13} style={{ color: acento }} /> Tu Avance en Paralelo
                                                    </span>
                                                    <span className="fw-bold small" style={{ color: pct === 100 ? '#34d399' : '#ffffff' }}>
                                                        {pct}% completado
                                                    </span>
                                                </div>

                                                <div className="guia-progress-track">
                                                    <div className="guia-progress-fill" style={{ width: `${pct}%` }} />
                                                </div>

                                                <div className="guia-agenda-hours">
                                                    <span>Llevas <strong>{prog?.hours_watched ?? 0} h</strong></span>
                                                    <span>·</span>
                                                    <span>Faltan <strong>{prog?.hours_remaining ?? hoursTotal} h</strong></span>
                                                    <span>·</span>
                                                    <span><strong>{seenSteps.length}/{activeGuide.items.length}</strong> vistos</span>
                                                </div>

                                                {inProgressSteps.length > 0 ? (
                                                    <>
                                                        <div className="guia-parallel-list">
                                                            {inProgressSteps.map((st) => (
                                                                <div key={st.step_id} className="guia-parallel-row">
                                                                    <img
                                                                        src={st.image_url}
                                                                        alt={st.title}
                                                                        onError={alFallarPoster}
                                                                        onClick={() =>
                                                                            onOpenAnimeDetail
                                                                                ? onOpenAnimeDetail(st.mal_id)
                                                                                : navigate(`/anime/${st.mal_id}`)
                                                                        }
                                                                    />
                                                                    <div className="flex-grow-1" style={{ minWidth: 0 }}>
                                                                        <div className="fw-bold text-white small text-truncate">
                                                                            {st.title}
                                                                        </div>
                                                                        <div className="small" style={{ color: acento, fontSize: '0.75rem', fontWeight: 700 }}>
                                                                            Capítulo {st.viewer_raw_episodes_watched ?? 0} de {st.end_ep || st.anime_episodes || '?'}
                                                                        </div>
                                                                    </div>
                                                                    {isAuthenticated && (
                                                                        <div className="d-flex align-items-center gap-1 flex-shrink-0">
                                                                            <button
                                                                                type="button"
                                                                                className="ml-btn ml-btn-sm ml-btn-acento"
                                                                                disabled={updatingStepId === st.step_id}
                                                                                onClick={() => handleAdvanceEpisodeInGuide(st, false)}
                                                                            >
                                                                                +1 Cap
                                                                            </button>
                                                                            <button
                                                                                type="button"
                                                                                className="ml-btn ml-btn-sm"
                                                                                disabled={updatingStepId === st.step_id}
                                                                                onClick={() => handleAdvanceEpisodeInGuide(st, true)}
                                                                                title="Marcar como visto"
                                                                            >
                                                                                <Check size={13} />
                                                                            </button>
                                                                        </div>
                                                                    )}
                                                                </div>
                                                            ))}
                                                        </div>
                                                        {unwatchedSteps.length > 0 && (
                                                            <div className="d-flex align-items-center justify-content-between pt-1">
                                                                <span className="small text-secondary" style={{ fontSize: '0.73rem' }}>
                                                                    {unwatchedSteps.length} {unwatchedSteps.length === 1 ? 'pendiente' : 'pendientes'} por empezar
                                                                </span>
                                                                <button
                                                                    type="button"
                                                                    className="guia-icon-btn"
                                                                    style={{ color: acento }}
                                                                    onClick={() => {
                                                                        pickRandomUnwatched()
                                                                        setDetailTab('lista')
                                                                    }}
                                                                >
                                                                    <Shuffle size={13} /> Ver pendientes
                                                                </button>
                                                            </div>
                                                        )}
                                                    </>
                                                ) : pickedStep ? (
                                                    <div className="guia-agenda-now">
                                                        <img src={pickedStep.image_url} alt={pickedStep.title} onError={alFallarPoster} />
                                                        <div className="flex-grow-1" style={{ minWidth: 0 }}>
                                                            <div className="small text-secondary mb-1" style={{ fontSize: '0.72rem' }}>
                                                                ¿POR CUÁL EMPEZAR?
                                                            </div>
                                                            <div className="fw-bold text-white" style={{ fontSize: '0.96rem' }}>
                                                                {pickedStep.title}
                                                            </div>
                                                            <div className="small text-secondary mt-1" style={{ fontSize: '0.74rem' }}>
                                                                {pickedStep.step_episodes ? `${pickedStep.step_episodes} caps` : ''}
                                                                {pickedStep.step_hours ? ` · ~${pickedStep.step_hours}h` : ''}
                                                                {(pickedStep.effective_score || pickedStep.mal_score)
                                                                    ? ` · ★ ${Number(pickedStep.effective_score || pickedStep.mal_score).toFixed(1)}`
                                                                    : ''}
                                                            </div>
                                                        </div>
                                                        <div className="d-flex flex-column gap-1.5 flex-shrink-0">
                                                            {isAuthenticated && (
                                                                <button
                                                                    type="button"
                                                                    className="ml-btn ml-btn-sm ml-btn-acento"
                                                                    disabled={updatingStepId === pickedStep.step_id}
                                                                    onClick={() => handleAdvanceEpisodeInGuide(pickedStep, false)}
                                                                >
                                                                    <Play size={11} fill="currentColor" /> Empezar
                                                                </button>
                                                            )}
                                                            {unwatchedSteps.length > 1 && (
                                                                <button
                                                                    type="button"
                                                                    className="ml-btn ml-btn-sm"
                                                                    onClick={pickRandomUnwatched}
                                                                    style={{ fontSize: '0.72rem' }}
                                                                >
                                                                    <Shuffle size={11} /> Al azar
                                                                </button>
                                                            )}
                                                        </div>
                                                    </div>
                                                ) : (
                                                    <div className="guia-seen-pill align-self-start">
                                                        <Check size={13} /> ¡Completaste el 100% de esta colección!
                                                    </div>
                                                )}
                                            </div>

                                            {/* Bloque Derecho: Mejores de la Colección + Cobertura por Estado */}
                                            <div className="guia-chart-card">
                                                <div className="d-flex align-items-center justify-content-between gap-2">
                                                    <span className="guia-label mb-0 d-inline-flex align-items-center gap-1.5">
                                                        <Star size={13} style={{ color: '#fbbf24' }} /> Mejores de la Colección
                                                    </span>
                                                </div>

                                                <div className="guia-top-list">
                                                    {topRatedSteps.map((st, idx) => {
                                                        const sc = Number(st.effective_score || st.user_score || st.mal_score || 0)
                                                        return (
                                                            <button
                                                                key={st.step_id || idx}
                                                                type="button"
                                                                className="guia-top-item"
                                                                onClick={() => {
                                                                    setDetailTab('lista')
                                                                    window.setTimeout(() => {
                                                                        const el = document.getElementById(`guia-step-${st.step_id || idx}`)
                                                                        el?.scrollIntoView({ behavior: 'smooth', block: 'center' })
                                                                    }, 60)
                                                                }}
                                                            >
                                                                <span className={`guia-top-medal ${idx === 0 ? 'is-gold' : ''}`}>
                                                                    #{idx + 1}
                                                                </span>
                                                                <img src={st.image_url} alt={st.title} onError={alFallarPoster} />
                                                                <div className="flex-grow-1 text-start" style={{ minWidth: 0 }}>
                                                                    <div className="fw-bold text-white small text-truncate">{st.title}</div>
                                                                    <div className="small text-secondary" style={{ fontSize: '0.71rem' }}>
                                                                        {st.type || 'TV'}
                                                                        {st.step_hours ? ` · ~${st.step_hours}h` : ''}
                                                                    </div>
                                                                </div>
                                                                {st.viewer_completed && (
                                                                    <span className="guia-seen-pill" style={{ padding: '0.12rem 0.42rem', fontSize: '0.66rem' }}>
                                                                        <Check size={10} /> Visto
                                                                    </span>
                                                                )}
                                                                {sc > 0 && (
                                                                    <span className="guia-score-pill">
                                                                        <Star size={10} fill="currentColor" /> {sc.toFixed(1)}
                                                                    </span>
                                                                )}
                                                            </button>
                                                        )
                                                    })}
                                                </div>

                                                {/* Barra de cobertura de estados */}
                                                <div className="guia-coverage-box">
                                                    <div className="guia-coverage-bar">
                                                        {seenPctBar > 0 && (
                                                            <span style={{ width: `${seenPctBar}%`, background: '#10b981' }} />
                                                        )}
                                                        {watchingPctBar > 0 && (
                                                            <span style={{ width: `${watchingPctBar}%`, background: acento }} />
                                                        )}
                                                        {pendingPctBar > 0 && (
                                                            <span style={{ width: `${pendingPctBar}%`, background: 'rgba(255,255,255,0.12)' }} />
                                                        )}
                                                    </div>
                                                    <div className="guia-coverage-legend">
                                                        <span>
                                                            <i style={{ background: '#10b981' }} /> Vistos <strong>{seenSteps.length}</strong>
                                                        </span>
                                                        <span>
                                                            <i style={{ background: acento }} /> Viendo <strong>{inProgressSteps.length}</strong>
                                                        </span>
                                                        <span>
                                                            <i style={{ background: 'rgba(255,255,255,0.28)' }} /> Por ver <strong>{unwatchedSteps.length}</strong>
                                                        </span>
                                                    </div>
                                                </div>
                                            </div>
                                        </div>
                                    ) : (
                                        /* Agenda de Progreso + Gráfico de Nota por Paso (para Guías con orden) */
                                        <div className="guia-insights-grid">
                                        {/* Vista tipo Agenda */}
                                        <div className="guia-agenda-card">
                                            <div className="d-flex align-items-center justify-content-between gap-2">
                                                <span className="guia-label mb-0 d-inline-flex align-items-center gap-1.5">
                                                    <Clock size={13} style={{ color: acento }} /> Tu Agenda en esta Colección
                                                </span>
                                                <span className="fw-bold small" style={{ color: pct === 100 ? '#34d399' : '#ffffff' }}>
                                                    {pct}% completado
                                                </span>
                                            </div>

                                            <div className="guia-progress-track">
                                                <div className="guia-progress-fill" style={{ width: `${pct}%` }} />
                                            </div>

                                            <div className="guia-agenda-hours">
                                                <span>Llevas <strong>{prog?.hours_watched ?? 0} h</strong></span>
                                                <span>·</span>
                                                <span>Faltan <strong>{prog?.hours_remaining ?? hoursTotal} h</strong></span>
                                                <span>·</span>
                                                <span><strong>{prog?.watched_episodes ?? 0}/{prog?.total_episodes ?? 0}</strong> caps</span>
                                            </div>

                                            {curStep && curStepObj ? (
                                                <div className="guia-agenda-now">
                                                    <img src={curStep.image_url} alt={curStep.title} onError={alFallarPoster} />
                                                    <div className="flex-grow-1" style={{ minWidth: 0 }}>
                                                        <div className="guia-agenda-vas-en">
                                                            <span className="guia-agenda-vas-label">Vas en:</span>{' '}
                                                            <strong className="text-white">{curStep.title}</strong>{' '}
                                                            <span className="guia-agenda-vas-cap">
                                                                en el capítulo <strong>{curStep.raw_watched_eps}</strong>
                                                            </span>
                                                        </div>
                                                    </div>
                                                    {isAuthenticated && (
                                                        <div className="d-flex flex-column gap-1.5 flex-shrink-0">
                                                            <button
                                                                type="button"
                                                                className="ml-btn ml-btn-sm ml-btn-acento"
                                                                disabled={updatingStepId === curStepObj.step_id}
                                                                onClick={() => handleAdvanceEpisodeInGuide(curStepObj, false)}
                                                            >
                                                                <Play size={11} fill="currentColor" /> +1 Cap
                                                            </button>
                                                            <button
                                                                type="button"
                                                                className="ml-btn ml-btn-sm"
                                                                disabled={updatingStepId === curStepObj.step_id}
                                                                onClick={() => handleAdvanceEpisodeInGuide(curStepObj, true)}
                                                                style={{ fontSize: '0.72rem' }}
                                                            >
                                                                <Check size={11} /> Marcar listo
                                                            </button>
                                                        </div>
                                                    )}
                                                </div>
                                            ) : (
                                                <div className="guia-seen-pill align-self-start">
                                                    <Check size={13} /> ¡Completaste el 100% de esta guía!
                                                </div>
                                            )}
                                        </div>

                                        {/* Gráfico de Líneas de Nota por Anime + Foto de Perfil del Usuario */}
                                        <div className="guia-chart-card">
                                            <div className="d-flex align-items-center justify-content-between gap-2">
                                                <span className="guia-label mb-0 d-inline-flex align-items-center gap-1.5">
                                                    <TrendingUp size={13} style={{ color: '#fbbf24' }} /> Curva de Notas por Paso
                                                </span>
                                            </div>

                                            {(() => {
                                                const items = activeGuide.items
                                                const validScores = items
                                                    .map((it) => Number(it.effective_score || it.user_score || it.mal_score || 0))
                                                    .filter((s) => s > 0)
                                                let minY = validScores.length
                                                    ? Math.max(0, Math.floor((Math.min(...validScores) - 0.45) * 2) / 2)
                                                    : 5
                                                let maxY = validScores.length
                                                    ? Math.min(10, Math.ceil((Math.max(...validScores) + 0.35) * 2) / 2)
                                                    : 10
                                                if (maxY - minY < 1.5) {
                                                    const mid = (maxY + minY) / 2
                                                    minY = Math.max(0, Number((mid - 0.8).toFixed(1)))
                                                    maxY = Math.min(10, Number((mid + 0.8).toFixed(1)))
                                                }
                                                const midY = Number(((minY + maxY) / 2).toFixed(1))

                                                const vbW = 560
                                                const vbH = 166
                                                const padL = 34
                                                const padR = 24
                                                const padT = 28
                                                const padB = 26
                                                const plotW = vbW - padL - padR
                                                const plotH = vbH - padT - padB
                                                const yOf = (sc: number) =>
                                                    sc > 0
                                                        ? padT + ((maxY - sc) / Math.max(0.1, maxY - minY)) * plotH
                                                        : padT + plotH

                                                const points = items.map((it, idx) => {
                                                    const sc = Number(it.effective_score || it.user_score || it.mal_score || 0)
                                                    const x =
                                                        items.length === 1
                                                            ? padL + plotW / 2
                                                            : padL + (idx / (items.length - 1)) * plotW
                                                    const y = yOf(sc)
                                                    const isPeak = sc > 0 && sc === peakScore
                                                    const isCurrent = Boolean(
                                                        activeGuide.is_ordered !== false &&
                                                        curStep &&
                                                        it.step_id === curStep.step_id
                                                    )
                                                    const isSeen = Boolean(it.viewer_completed)
                                                    return { it, idx, sc, x, y, isPeak, isCurrent, isSeen }
                                                })

                                                const scoredPoints = points.filter((p) => p.sc > 0)
                                                const lineD = scoredPoints
                                                    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
                                                    .join(' ')
                                                const areaD =
                                                    scoredPoints.length >= 2
                                                        ? `${lineD} L ${scoredPoints[scoredPoints.length - 1].x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${scoredPoints[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`
                                                        : ''

                                                const currentPt = points.find((p) => p.isCurrent) || null
                                                const avatarR = 13

                                                return (
                                                    <div className="guia-linechart-wrap">
                                                        <svg
                                                            viewBox={`0 0 ${vbW} ${vbH}`}
                                                            className="guia-linechart-svg"
                                                            role="img"
                                                            aria-label="Gráfico de líneas de notas por paso de la guía"
                                                        >
                                                            <defs>
                                                                <linearGradient id="guiaAreaGrad" x1="0" y1="0" x2="0" y2="1">
                                                                    <stop offset="0%" stopColor={acento} stopOpacity="0.32" />
                                                                    <stop offset="100%" stopColor={acento} stopOpacity="0.01" />
                                                                </linearGradient>
                                                                {currentPt && (
                                                                    <clipPath id="guiaUserAvatarClip">
                                                                        <circle cx={currentPt.x} cy={currentPt.y} r={avatarR} />
                                                                    </clipPath>
                                                                )}
                                                            </defs>

                                                            {/* Líneas guía horizontales */}
                                                            {[maxY, midY, minY].map((tick) => {
                                                                const ty = yOf(tick)
                                                                return (
                                                                    <g key={tick}>
                                                                        <line
                                                                            x1={padL}
                                                                            y1={ty}
                                                                            x2={vbW - padR}
                                                                            y2={ty}
                                                                            stroke="rgba(255,255,255,0.08)"
                                                                            strokeDasharray="3 4"
                                                                        />
                                                                        <text
                                                                            x={padL - 8}
                                                                            y={ty + 3.5}
                                                                            textAnchor="end"
                                                                            fill="#71717a"
                                                                            fontSize="10"
                                                                            fontWeight="700"
                                                                        >
                                                                            {tick.toFixed(1)}
                                                                        </text>
                                                                    </g>
                                                                )
                                                            })}

                                                            {/* Área rellena bajo la curva */}
                                                            {areaD && <path d={areaD} fill="url(#guiaAreaGrad)" />}

                                                            {/* Línea principal de notas */}
                                                            {lineD && (
                                                                <path
                                                                    d={lineD}
                                                                    fill="none"
                                                                    stroke={acento}
                                                                    strokeWidth="2.6"
                                                                    strokeLinecap="round"
                                                                    strokeLinejoin="round"
                                                                />
                                                            )}

                                                            {/* Puntos interactivos */}
                                                            {points.map((p) => {
                                                                const fillColor = p.isPeak
                                                                    ? '#fbbf24'
                                                                    : p.isSeen
                                                                        ? '#10b981'
                                                                        : acento
                                                                const offsetTop = p.isCurrent ? avatarR + 8 : 10
                                                                const labelY = p.y - offsetTop < 12 ? p.y + (p.isCurrent ? avatarR + 13 : 16) : p.y - offsetTop
                                                                return (
                                                                    <g
                                                                        key={p.it.step_id || p.idx}
                                                                        className="guia-linechart-point"
                                                                        onClick={() => {
                                                                            setDetailTab('lista')
                                                                            window.setTimeout(() => {
                                                                                const el = document.getElementById(`guia-step-${p.it.step_id || p.idx}`)
                                                                                el?.scrollIntoView({ behavior: 'smooth', block: 'center' })
                                                                            }, 60)
                                                                        }}
                                                                    >
                                                                        <title>
                                                                            {`#${p.idx + 1} ${p.it.title}${p.sc > 0 ? ` — ★ ${p.sc.toFixed(2)}` : ' — Sin nota'}`}
                                                                        </title>

                                                                        {p.isCurrent ? (
                                                                            <>
                                                                                <circle
                                                                                    cx={p.x}
                                                                                    cy={p.y}
                                                                                    r={avatarR + 3}
                                                                                    fill="none"
                                                                                    stroke={acento}
                                                                                    strokeWidth="2"
                                                                                    opacity="0.7"
                                                                                    className="guia-user-pulse"
                                                                                />
                                                                                <image
                                                                                    href={userAvatarUrl}
                                                                                    x={p.x - avatarR}
                                                                                    y={p.y - avatarR}
                                                                                    width={avatarR * 2}
                                                                                    height={avatarR * 2}
                                                                                    preserveAspectRatio="xMidYMid slice"
                                                                                    clipPath="url(#guiaUserAvatarClip)"
                                                                                />
                                                                                <circle
                                                                                    cx={p.x}
                                                                                    cy={p.y}
                                                                                    r={avatarR}
                                                                                    fill="none"
                                                                                    stroke="#ffffff"
                                                                                    strokeWidth="2"
                                                                                />
                                                                            </>
                                                                        ) : (
                                                                            <circle
                                                                                cx={p.x}
                                                                                cy={p.y}
                                                                                r={p.isPeak ? 5.5 : 4.2}
                                                                                fill={fillColor}
                                                                                stroke="#111116"
                                                                                strokeWidth="2"
                                                                            />
                                                                        )}

                                                                        {/* Nota sobre el punto */}
                                                                        <text
                                                                            x={p.x}
                                                                            y={labelY}
                                                                            textAnchor="middle"
                                                                            fill={p.isPeak ? '#fde047' : '#e4e4e7'}
                                                                            fontSize="10"
                                                                            fontWeight="800"
                                                                        >
                                                                            {p.sc > 0 ? p.sc.toFixed(1) : '–'}
                                                                        </text>

                                                                        {/* Etiqueta de paso en eje X */}
                                                                        <text
                                                                            x={p.x}
                                                                            y={vbH - 7}
                                                                            textAnchor="middle"
                                                                            fill={p.isCurrent ? '#ffffff' : '#71717a'}
                                                                            fontSize="10"
                                                                            fontWeight={p.isCurrent ? '800' : '700'}
                                                                        >
                                                                            #{p.idx + 1}
                                                                        </text>
                                                                    </g>
                                                                )
                                                            })}
                                                        </svg>
                                                    </div>
                                                )
                                            })()}
                                        </div>
                                    </div>
                                    )}

                                    {/* Sección de Comentarios de la Colección */}
                                    <section className="guia-comments-card">
                                        <div className="d-flex align-items-center justify-content-between gap-2 mb-3">
                                            <span className="guia-label mb-0 d-inline-flex align-items-center gap-1.5">
                                                <MessageSquare size={13} style={{ color: acento }} />
                                                Comentarios ({activeGuide.comments_count ?? (activeGuide.comments?.length || 0)})
                                            </span>
                                        </div>

                                        {isAuthenticated && (
                                            <form onSubmit={handleSubmitComment} className="guia-comment-form mb-3">
                                                <input
                                                    type="text"
                                                    maxLength={500}
                                                    className="guia-field guia-field-sm flex-grow-1"
                                                    placeholder="Escribe un comentario o sugerencia sobre esta colección..."
                                                    value={commentDraft}
                                                    onChange={(e) => setCommentDraft(e.target.value)}
                                                />
                                                <button
                                                    type="submit"
                                                    className="ml-btn ml-btn-sm ml-btn-acento"
                                                    disabled={isPostingComment || !commentDraft.trim()}
                                                >
                                                    <Send size={13} /> {isPostingComment ? 'Enviando...' : 'Comentar'}
                                                </button>
                                            </form>
                                        )}

                                        {(activeGuide.comments || []).length === 0 ? (
                                            <p className="small text-secondary mb-0">
                                                Aún no hay comentarios. ¡Sé el primero en opinar sobre esta guía!
                                            </p>
                                        ) : (
                                            <div className="d-flex flex-column gap-2">
                                                {(activeGuide.comments || []).map((c) => {
                                                    const canDel = Boolean(
                                                        user && (Number(user.id) === c.user_id || activeGuide.is_owner)
                                                    )
                                                    return (
                                                        <div key={c.id} className="guia-comment-item">
                                                            <img
                                                                src={
                                                                    c.avatar_url ||
                                                                    '/media/avatars/crunchyroll_classic_collection/classic-hime-avatar-1.webp'
                                                                }
                                                                alt={c.display_name}
                                                                className="guia-comment-avatar"
                                                            />
                                                            <div className="flex-grow-1" style={{ minWidth: 0 }}>
                                                                <div className="d-flex align-items-center justify-content-between gap-2">
                                                                    <div className="small">
                                                                        <strong className="text-white">{c.display_name}</strong>{' '}
                                                                        <span className="text-secondary" style={{ fontSize: '0.72rem' }}>
                                                                            @{c.username}
                                                                        </span>
                                                                    </div>
                                                                    {canDel && (
                                                                        <button
                                                                            type="button"
                                                                            className="btn btn-link p-0 text-secondary"
                                                                            title="Eliminar comentario"
                                                                            onClick={() => handleDeleteComment(c.id)}
                                                                        >
                                                                            <Trash2 size={13} />
                                                                        </button>
                                                                    )}
                                                                </div>
                                                                <p className="mb-0 mt-1 small" style={{ color: '#e4e4e7' }}>
                                                                    {c.text}
                                                                </p>
                                                            </div>
                                                        </div>
                                                    )
                                                })}
                                            </div>
                                        )}
                                    </section>
                                </>
                            )
                        })()}

                        {/* PESTAÑA LISTA: Orden completo de la guía */}
                        {detailTab === 'lista' && (
                        <div className="guia-timeline">
                            {activeGuide.items.map((step, idx) => {
                                const alreadyInList = myMalIds.has(step.mal_id)
                                const isCompleted = Boolean(step.viewer_completed)
                                const friends = step.friends_watched || []
                                const visibleFriends = friends.slice(0, 3)
                                const extraFriends = Math.max(0, friends.length - 3)

                                return (
                                    <article
                                        id={`guia-step-${step.step_id || idx}`}
                                        key={step.step_id || `${step.mal_id}-${idx}`}
                                        className={`guia-step-card ${isCompleted ? 'is-completed' : ''}`}
                                    >
                                        <div className="guia-step-badge">
                                            {isCompleted ? (
                                                <Check size={16} />
                                            ) : activeGuide.is_ordered === false ? (
                                                <BookMarked size={14} />
                                            ) : (
                                                String(idx + 1).padStart(2, '0')
                                            )}
                                        </div>
                                        <img
                                            src={step.image_url}
                                            alt={step.title}
                                            className="guia-step-poster"
                                            onError={alFallarPoster}
                                            onClick={() =>
                                                onOpenAnimeDetail
                                                    ? onOpenAnimeDetail(step.mal_id)
                                                    : navigate(`/anime/${step.mal_id}`)
                                            }
                                        />
                                        <div style={{ minWidth: 0 }}>
                                            <div className="d-flex flex-wrap align-items-center gap-2 mb-1">
                                                <button
                                                    type="button"
                                                    className="ml-fila-titulo p-0"
                                                    onClick={() =>
                                                        onOpenAnimeDetail
                                                            ? onOpenAnimeDetail(step.mal_id)
                                                            : navigate(`/anime/${step.mal_id}`)
                                                    }
                                                >
                                                    {step.title}
                                                </button>
                                                {isCompleted && (
                                                    <span className="guia-seen-pill">
                                                        <Check size={11} /> Visto
                                                    </span>
                                                )}
                                                {step.episodes_range && (
                                                    <span className="guia-chapter-pill">
                                                        <Layers size={11} /> {step.episodes_range}
                                                    </span>
                                                )}
                                                {(step.user_score || step.mal_score) && (
                                                    <span className="guia-score-pill">
                                                        <Star size={11} fill="currentColor" />{' '}
                                                        {step.user_score ? `${step.user_score}/10` : `${step.mal_score} MAL`}
                                                    </span>
                                                )}
                                            </div>

                                            <div className="d-flex flex-wrap align-items-center gap-2 small text-secondary" style={{ fontSize: '0.75rem' }}>
                                                <span>
                                                    {step.type || 'TV'} {step.year ? `· ${step.year}` : ''}
                                                    {step.step_episodes ? ` · ${step.step_episodes} caps` : ''}
                                                    {step.step_hours ? ` (~${step.step_hours}h)` : ''}
                                                </span>

                                                {!isCompleted && (step.viewer_episodes_watched || 0) > 0 && (
                                                    <span style={{ color: acento, fontWeight: 700 }}>
                                                        · Vas en cap {step.viewer_raw_episodes_watched}/{step.end_ep || step.anime_episodes}
                                                    </span>
                                                )}

                                                {friends.length > 0 && (
                                                    <button
                                                        type="button"
                                                        className="guia-friends-stack"
                                                        onClick={() => setFriendsModalStep({ title: step.title, friends })}
                                                        title="Ver notas de tus amigos en este anime"
                                                    >
                                                        {visibleFriends.map((fr) => (
                                                            <img
                                                                key={fr.user_id}
                                                                src={fr.avatar_url || '/media/avatars/crunchyroll_classic_collection/classic-hime-avatar-1.webp'}
                                                                alt={fr.display_name}
                                                                className="guia-friend-avatar"
                                                            />
                                                        ))}
                                                        {extraFriends > 0 && (
                                                            <span className="guia-friend-more-bubble">+{extraFriends}</span>
                                                        )}
                                                    </button>
                                                )}
                                            </div>

                                            {step.note && <div className="guia-step-note">{step.note}</div>}
                                        </div>
                                        <div className="d-flex flex-column gap-1.5">
                                            {!isCompleted && isAuthenticated && (
                                                <button
                                                    type="button"
                                                    className="ml-btn ml-btn-sm ml-btn-acento"
                                                    disabled={updatingStepId === step.step_id}
                                                    onClick={() => handleAdvanceEpisodeInGuide(step, false)}
                                                >
                                                    +1 Cap
                                                </button>
                                            )}
                                            <button
                                                type="button"
                                                className="ml-btn ml-btn-sm"
                                                disabled={alreadyInList}
                                                onClick={() => handleQuickAddAnime(step)}
                                            >
                                                {alreadyInList ? (
                                                    <>
                                                        <Check size={13} /> En lista
                                                    </>
                                                ) : (
                                                    <>
                                                        <Plus size={13} /> Agregar
                                                    </>
                                                )}
                                            </button>
                                        </div>
                                    </article>
                                )
                            })}
                        </div>
                        )}
                    </div>
                )}

                {/* ======================================================
                    MODO 3: EDITOR SMOOTH CON DRAG & DROP Y CAPÍTULOS
                   ====================================================== */}
                {mode === 'editor' && (
                    <form onSubmit={handleSaveGuide}>
                        <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
                            <button
                                type="button"
                                className="ml-btn ml-btn-sm"
                                onClick={() => setMode(activeGuide ? 'detail' : 'list')}
                            >
                                <ArrowLeft size={14} /> Cancelar
                            </button>
                            <div className="d-flex align-items-center gap-2">
                                <button
                                    type="button"
                                    className="guias-info-btn"
                                    onClick={openTutorial}
                                    title="Tutorial de Guías"
                                >
                                    <Info size={16} />
                                </button>
                                <button type="submit" className="ml-btn ml-btn-acento" disabled={isSaving}>
                                    {isSaving ? 'Guardando...' : editingGuideId ? 'Guardar cambios' : 'Guardar colección'}
                                </button>
                            </div>
                        </div>

                        <div className="guia-editor-layout">
                            {/* Izquierda: Campos claros + Pasos arrastrables */}
                            <div className="guia-editor-panel d-flex flex-column gap-3">
                                <div className="d-flex flex-wrap align-items-center justify-content-between gap-2">
                                    <h2 className="h5 text-white fw-bold mb-0">
                                        {editingGuideId ? 'Editar Colección' : 'Nueva Colección'}
                                    </h2>
                                    <div className="guia-vis-group" role="group" aria-label="Visibilidad de la colección">
                                        {(['private', 'friends', 'public'] as WatchGuideVisibility[]).map((v) => {
                                            const info = VISIBILITY_META[v]
                                            const Icon = info.icon
                                            return (
                                                <button
                                                    key={v}
                                                    type="button"
                                                    className={`guia-vis-btn ${draftVisibility === v ? 'active' : ''}`}
                                                    onClick={() => setDraftVisibility(v)}
                                                >
                                                    <Icon size={13} />
                                                    <span>{info.label}</span>
                                                </button>
                                            )
                                        })}
                                    </div>
                                </div>

                                {/* Selector de tipo: Con orden (Guía) vs Sin orden (Colección libre) */}
                                <div className="d-flex flex-wrap align-items-center justify-content-between gap-2">
                                    <span className="guia-label mb-0">Tipo de colección</span>
                                    <div className="guia-vis-group" role="group" aria-label="Tipo de orden de la colección">
                                        <button
                                            type="button"
                                            className={`guia-vis-btn ${draftIsOrdered ? 'active' : ''}`}
                                            onClick={() => setDraftIsOrdered(true)}
                                        >
                                            <Layers size={13} />
                                            <span>Con orden (Guía)</span>
                                        </button>
                                        <button
                                            type="button"
                                            className={`guia-vis-btn ${!draftIsOrdered ? 'active' : ''}`}
                                            onClick={() => setDraftIsOrdered(false)}
                                        >
                                            <BookMarked size={13} />
                                            <span>Sin orden (Libre)</span>
                                        </button>
                                    </div>
                                </div>

                                <div>
                                    <label className="guia-label">Título</label>
                                    <input
                                        type="text"
                                        required
                                        maxLength={140}
                                        className="guia-field guia-field-title"
                                        placeholder={
                                            draftIsOrdered
                                                ? 'Ej: Steins;Gate en orden cronológico'
                                                : 'Ej: Top Isekai imprescindibles'
                                        }
                                        value={draftTitle}
                                        onChange={(e) => setDraftTitle(e.target.value)}
                                    />
                                </div>

                                <div>
                                    <label className="guia-label">Descripción (opcional)</label>
                                    <textarea
                                        rows={2}
                                        maxLength={600}
                                        className="guia-textarea"
                                        placeholder="Resumen breve de la colección..."
                                        value={draftDesc}
                                        onChange={(e) => setDraftDesc(e.target.value)}
                                    />
                                </div>

                                <div className="pt-2 border-top" style={{ borderColor: 'rgba(255,255,255,0.08)' }}>
                                    <div className="d-flex align-items-center justify-content-between mb-2">
                                        <span className="guia-label mb-0">
                                            {draftIsOrdered ? `Orden (${draftSteps.length})` : `Animes incluidos (${draftSteps.length})`}
                                        </span>
                                        <span className="small text-secondary" style={{ fontSize: '0.72rem' }}>
                                            Arrastra para organizar
                                        </span>
                                    </div>

                                    {draftSteps.length === 0 ? (
                                        <div
                                            className="text-center py-4 px-3 rounded-3 small text-secondary"
                                            style={{ background: '#18181f', border: '1px dashed rgba(255,255,255,0.14)' }}
                                        >
                                            Agrega animes desde el panel derecho para armar tu ruta.
                                        </div>
                                    ) : (
                                        <div className="d-flex flex-column gap-2">
                                            {draftSteps.map((step, idx) => (
                                                <div
                                                    key={step.step_id}
                                                    draggable
                                                    onDragStart={() => setDraggedIdx(idx)}
                                                    onDragOver={(e) => {
                                                        e.preventDefault()
                                                        if (dragOverIdx !== idx) setDragOverIdx(idx)
                                                    }}
                                                    onDragLeave={() => {
                                                        if (dragOverIdx === idx) setDragOverIdx(null)
                                                    }}
                                                    onDrop={(e) => {
                                                        e.preventDefault()
                                                        handleDropStep(idx)
                                                    }}
                                                    onDragEnd={() => {
                                                        setDraggedIdx(null)
                                                        setDragOverIdx(null)
                                                    }}
                                                    className={`guia-editor-step ${draggedIdx === idx ? 'is-dragging' : ''} ${dragOverIdx === idx && draggedIdx !== idx ? 'is-drag-over' : ''}`}
                                                >
                                                    <div className="guia-drag-handle" title="Arrastra para mover">
                                                        {draftIsOrdered && (
                                                            <span className="guia-step-badge" style={{ width: 28, height: 28, fontSize: '0.76rem' }}>
                                                                {idx + 1}
                                                            </span>
                                                        )}
                                                        <GripVertical size={16} />
                                                    </div>

                                                    <img
                                                        src={step.image_url}
                                                        alt={step.title}
                                                        onError={alFallarPoster}
                                                        style={{ width: 48, height: 68, borderRadius: 8, objectFit: 'cover', flexShrink: 0 }}
                                                    />

                                                    <div className="flex-grow-1" style={{ minWidth: 0 }}>
                                                        <div className="d-flex align-items-center justify-content-between gap-2">
                                                            <span className="fw-bold text-white small text-truncate">{step.title}</span>
                                                            <div className="d-flex align-items-center gap-1.5 flex-shrink-0">
                                                                <select
                                                                    className="guia-field guia-field-sm"
                                                                    style={{ width: 'auto', padding: '2px 8px', height: 28 }}
                                                                    value={step.user_score ?? ''}
                                                                    onChange={(e) => {
                                                                        const val = e.target.value ? Number(e.target.value) : null
                                                                        setDraftSteps((prev) =>
                                                                            prev.map((s, i) => (i === idx ? { ...s, user_score: val } : s))
                                                                        )
                                                                    }}
                                                                    aria-label="Tu nota"
                                                                >
                                                                    <option value="">Sin nota</option>
                                                                    {[10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((n) => (
                                                                        <option key={n} value={n}>★ {n}/10</option>
                                                                    ))}
                                                                </select>
                                                                {draftIsOrdered && (
                                                                    <>
                                                                        <button
                                                                            type="button"
                                                                            className="ml-btn ml-btn-sm"
                                                                            style={{
                                                                                padding: '2px 8px',
                                                                                fontSize: '0.72rem',
                                                                                borderColor: step.by_segment
                                                                                    ? 'var(--ml-acento)'
                                                                                    : 'rgba(255,255,255,0.14)',
                                                                                backgroundColor: step.by_segment
                                                                                    ? 'color-mix(in srgb, var(--ml-acento) 20%, transparent)'
                                                                                    : 'transparent',
                                                                                color: step.by_segment ? '#ffffff' : '#a1a1aa',
                                                                            }}
                                                                            onClick={() =>
                                                                                setDraftSteps((prev) =>
                                                                                    prev.map((s, i) =>
                                                                                        i === idx
                                                                                            ? {
                                                                                                  ...s,
                                                                                                  by_segment: !s.by_segment,
                                                                                                  episodes_range: !s.by_segment
                                                                                                      ? s.episodes_range
                                                                                                      : '',
                                                                                              }
                                                                                            : s
                                                                                    )
                                                                                )
                                                                            }
                                                                            title="Activar para especificar capítulos puntuales en vez del anime completo"
                                                                        >
                                                                            Por tramos
                                                                        </button>
                                                                        {step.by_segment && (
                                                                            <button
                                                                                type="button"
                                                                                className="ml-btn ml-btn-sm"
                                                                                style={{ padding: '2px 7px', fontSize: '0.7rem' }}
                                                                                onClick={() => duplicateStep(idx)}
                                                                                title="Añadir otro tramo de capítulos de este anime"
                                                                            >
                                                                                + Tramo
                                                                            </button>
                                                                        )}
                                                                    </>
                                                                )}
                                                                <button
                                                                    type="button"
                                                                    className="ml-btn ml-btn-sm p-1 text-danger"
                                                                    onClick={() => setDraftSteps((prev) => prev.filter((_, i) => i !== idx))}
                                                                    title="Quitar anime"
                                                                >
                                                                    <X size={13} />
                                                                </button>
                                                            </div>
                                                        </div>

                                                        <div
                                                            className={draftIsOrdered && step.by_segment ? 'guia-step-inputs-row' : 'mt-2'}
                                                        >
                                                            {draftIsOrdered && step.by_segment && (
                                                                <input
                                                                    type="text"
                                                                    maxLength={60}
                                                                    className="guia-field guia-field-sm"
                                                                    placeholder="Caps (ej: 1–21, 22β)"
                                                                    value={step.episodes_range}
                                                                    onChange={(e) => {
                                                                        const episodes_range = e.target.value
                                                                        setDraftSteps((prev) =>
                                                                            prev.map((s, i) =>
                                                                                i === idx ? { ...s, episodes_range } : s
                                                                            )
                                                                        )
                                                                    }}
                                                                />
                                                            )}
                                                            <input
                                                                type="text"
                                                                maxLength={280}
                                                                className="guia-field guia-field-sm"
                                                                placeholder="Nota breve para tu amigo..."
                                                                value={step.note}
                                                                onChange={(e) => {
                                                                    const note = e.target.value
                                                                    setDraftSteps((prev) =>
                                                                        prev.map((s, i) => (i === idx ? { ...s, note } : s))
                                                                    )
                                                                }}
                                                            />
                                                        </div>
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            </div>

                            {/* Derecha: Selector desde Mi Lista (permite repetir animes) */}
                            <div className="guia-editor-panel">
                                <span className="guia-label mb-2">Tu Mi Lista</span>
                                <div className="position-relative mb-2">
                                    <Search
                                        size={14}
                                        className="position-absolute text-secondary"
                                        style={{ left: 10, top: '50%', transform: 'translateY(-50%)' }}
                                    />
                                    <input
                                        type="text"
                                        className="guia-field guia-field-sm"
                                        style={{ paddingLeft: '2rem' }}
                                        placeholder="Buscar anime..."
                                        value={pickerSearch}
                                        onChange={(e) => setPickerSearch(e.target.value)}
                                    />
                                </div>

                                {filteredMyList.length === 0 ? (
                                    <div className="small text-secondary text-center py-4">
                                        {filas.length === 0 ? 'Tu Mi Lista está vacía.' : 'Sin coincidencias.'}
                                    </div>
                                ) : (
                                    <div className="guia-picker-list">
                                        {filteredMyList.map((fila) => {
                                            const count = draftCountByMal.get(fila.malId) || 0
                                            return (
                                                <button
                                                    key={fila.malId}
                                                    type="button"
                                                    className="guia-picker-item"
                                                    onClick={() => addAnimeToDraft(fila.malId)}
                                                    title="Clic para añadir paso (puedes repetir para distintos capítulos)"
                                                >
                                                    <img
                                                        src={fila.anime.imageUrl}
                                                        alt=""
                                                        onError={alFallarPoster}
                                                        style={{ width: 34, height: 48, borderRadius: 6, objectFit: 'cover', flexShrink: 0 }}
                                                    />
                                                    <div className="flex-grow-1" style={{ minWidth: 0 }}>
                                                        <div className="small fw-semibold text-truncate">{fila.anime.title}</div>
                                                        <div className="text-secondary" style={{ fontSize: '0.72rem' }}>
                                                            {fila.nota ? `★ ${fila.nota}/10` : 'Sin nota'} {fila.anime.year ? `· ${fila.anime.year}` : ''}
                                                        </div>
                                                    </div>
                                                    {count > 0 && <span className="guia-picker-count">×{count}</span>}
                                                    <Plus size={14} className="text-secondary flex-shrink-0" />
                                                </button>
                                            )
                                        })}
                                    </div>
                                )}
                            </div>
                        </div>
                    </form>
                )}
            </div>

            {/* ======================================================
                MODAL: RECOMENDAR GUÍA A UNO O VARIOS USUARIOS
               ====================================================== */}
            {recommendTarget && (
                <div className="guia-modal-backdrop" onClick={() => setRecommendTarget(null)}>
                    <div className="guia-modal-card" onClick={(e) => e.stopPropagation()}>
                        <div className="d-flex align-items-center justify-content-between mb-3">
                            <div>
                                <span className="guia-label mb-0">Recomendar Guía</span>
                                <h3 className="h6 text-white fw-bold mb-0">{recommendTarget.title}</h3>
                            </div>
                            <button
                                type="button"
                                className="ml-btn ml-btn-sm p-1"
                                onClick={() => setRecommendTarget(null)}
                            >
                                <X size={15} />
                            </button>
                        </div>

                        <form onSubmit={handleSendRecommendToUsers} className="d-flex flex-column gap-3">
                            <div>
                                <label className="guia-label">Elegir amigos ({selectedFriendIds.length})</label>
                                <input
                                    type="text"
                                    className="guia-field guia-field-sm mb-2"
                                    placeholder="Buscar amigo..."
                                    value={recommendSearch}
                                    onChange={(e) => setRecommendSearch(e.target.value)}
                                />
                                {loadingFriends ? (
                                    <div className="small text-secondary py-3 text-center">Cargando amigos...</div>
                                ) : filteredFriends.length === 0 ? (
                                    <div className="small text-secondary py-3 text-center">
                                        {friendsList.length === 0
                                            ? 'Aún no tienes amigos agregados.'
                                            : 'Sin coincidencias.'}
                                    </div>
                                ) : (
                                    <div className="d-flex flex-column gap-1.5" style={{ maxHeight: 200, overflowY: 'auto' }}>
                                        {filteredFriends.map((f) => {
                                            const isSel = selectedFriendIds.includes(f.id)
                                            return (
                                                <button
                                                    key={f.id}
                                                    type="button"
                                                    className={`guia-friend-row ${isSel ? 'selected' : ''}`}
                                                    onClick={() =>
                                                        setSelectedFriendIds((prev) =>
                                                            isSel ? prev.filter((id) => id !== f.id) : [...prev, f.id]
                                                        )
                                                    }
                                                >
                                                    <img
                                                        src={f.avatar_url || '/media/avatars/crunchyroll_classic_collection/classic-hime-avatar-1.webp'}
                                                        alt=""
                                                        style={{ width: 28, height: 28, borderRadius: '50%', objectFit: 'cover' }}
                                                    />
                                                    <div className="flex-grow-1" style={{ minWidth: 0 }}>
                                                        <div className="small fw-semibold text-truncate">{f.display_name || f.username}</div>
                                                        <div className="text-secondary" style={{ fontSize: '0.7rem' }}>@{f.username}</div>
                                                    </div>
                                                    {isSel && <Check size={15} style={{ color: acento }} />}
                                                </button>
                                            )
                                        })}
                                    </div>
                                )}
                            </div>

                            <div>
                                <label className="guia-label">Mensaje (opcional)</label>
                                <input
                                    type="text"
                                    maxLength={260}
                                    className="guia-field guia-field-sm"
                                    placeholder="Ej: ¡Mira esta saga en este orden!"
                                    value={recommendMessage}
                                    onChange={(e) => setRecommendMessage(e.target.value)}
                                />
                            </div>

                            <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 pt-2 border-top" style={{ borderColor: 'rgba(255,255,255,0.08)' }}>
                                <button
                                    type="button"
                                    className="ml-btn ml-btn-sm"
                                    onClick={() => handleShareToFeed(recommendTarget)}
                                >
                                    Publicar en El Tablón
                                </button>
                                <button
                                    type="submit"
                                    className="ml-btn ml-btn-sm ml-btn-acento"
                                    disabled={selectedFriendIds.length === 0 || isSendingRecommend}
                                >
                                    <Send size={13} />{' '}
                                    {isSendingRecommend
                                        ? 'Enviando...'
                                        : `Enviar (${selectedFriendIds.length})`}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* ======================================================
                MODAL: NOTAS DE AMIGOS QUE VIERON ESTE ANIME
               ====================================================== */}
            {friendsModalStep && (
                <div className="guia-modal-backdrop" onClick={() => setFriendsModalStep(null)}>
                    <div className="guia-modal-card" style={{ maxWidth: 420 }} onClick={(e) => e.stopPropagation()}>
                        <div className="d-flex align-items-center justify-content-between mb-3">
                            <div>
                                <span className="guia-label mb-0">Amigos que lo vieron</span>
                                <h3 className="h6 text-white fw-bold mb-0">{friendsModalStep.title}</h3>
                            </div>
                            <button
                                type="button"
                                className="ml-btn ml-btn-sm p-1"
                                onClick={() => setFriendsModalStep(null)}
                            >
                                <X size={15} />
                            </button>
                        </div>

                        <div className="d-flex flex-column gap-2" style={{ maxHeight: 320, overflowY: 'auto' }}>
                            {friendsModalStep.friends.map((fr) => (
                                <div
                                    key={fr.user_id}
                                    className="d-flex align-items-center justify-content-between gap-2 p-2 rounded-3"
                                    style={{ background: '#18181f', border: '1px solid rgba(255,255,255,0.06)' }}
                                >
                                    <div className="d-flex align-items-center gap-2 min-w-0">
                                        <img
                                            src={fr.avatar_url || '/media/avatars/crunchyroll_classic_collection/classic-hime-avatar-1.webp'}
                                            alt=""
                                            style={{ width: 32, height: 32, borderRadius: '50%', objectFit: 'cover' }}
                                        />
                                        <div className="min-w-0">
                                            <div className="small fw-semibold text-white text-truncate">
                                                {fr.display_name || fr.username}
                                            </div>
                                            <div className="text-secondary" style={{ fontSize: '0.7rem' }}>
                                                @{fr.username} · {fr.status === 'visto' ? 'Visto' : `Viendo (cap ${fr.episodes_watched})`}
                                            </div>
                                        </div>
                                    </div>
                                    {fr.score ? (
                                        <span className="guia-score-pill">
                                            <Star size={11} fill="currentColor" /> {fr.score}/10
                                        </span>
                                    ) : (
                                        <span className="small text-secondary" style={{ fontSize: '0.72rem' }}>
                                            Sin nota
                                        </span>
                                    )}
                                </div>
                            ))}
                        </div>
                    </div>
                </div>
            )}

            {/* ======================================================
                MODAL DE CONFIRMACIÓN AL GUARDAR COLECCIÓN
               ====================================================== */}
            {saveConfirmTarget && (() => {
                const uniqueIds = Array.from(new Set((saveConfirmTarget.items || []).map((it) => it.mal_id)))
                const nuevosCount = uniqueIds.filter((id) => !myMalIds.has(id)).length
                const yaEnListaCount = uniqueIds.length - nuevosCount
                return (
                    <div
                        className="guia-modal-backdrop"
                        onClick={() => !isConfirmingSave && setSaveConfirmTarget(null)}
                    >
                        <div
                            className="guia-modal-card"
                            style={{ maxWidth: 440 }}
                            onClick={(e) => e.stopPropagation()}
                            role="dialog"
                            aria-modal="true"
                            aria-labelledby="guia-save-confirm-title"
                        >
                            <div className="d-flex align-items-center justify-content-between mb-2">
                                <span className="guia-label mb-0 d-inline-flex align-items-center gap-1">
                                    <BookmarkCheck size={13} /> Guardar colección
                                </span>
                                <button
                                    type="button"
                                    className="ml-btn ml-btn-sm p-1"
                                    disabled={isConfirmingSave}
                                    onClick={() => setSaveConfirmTarget(null)}
                                    aria-label="Cerrar confirmación"
                                >
                                    <X size={15} />
                                </button>
                            </div>

                            <h3 id="guia-save-confirm-title" className="h5 text-white fw-bold mb-2">
                                ¿Guardar “{saveConfirmTarget.title}”?
                            </h3>

                            <p className="small text-secondary mb-3" style={{ lineHeight: 1.55 }}>
                                Al guardar esta colección, los animes que aún no tengas en tu lista se agregarán
                                automáticamente a <strong className="text-white">Mi Lista</strong> en estado{' '}
                                <strong style={{ color: '#e2e8f0' }}>Pendiente</strong>.
                            </p>

                            <div
                                className="small mb-4 px-3 py-2 rounded-3"
                                style={{
                                    background: 'rgba(255, 255, 255, 0.04)',
                                    border: '1px solid rgba(255, 255, 255, 0.08)',
                                    color: '#cbd5e1',
                                }}
                            >
                                {nuevosCount > 0 ? (
                                    <>
                                        <div>
                                            <strong className="text-white">+{nuevosCount}</strong>{' '}
                                            {nuevosCount === 1
                                                ? 'anime nuevo se agregará como Pendiente'
                                                : 'animes nuevos se agregarán como Pendiente'}
                                        </div>
                                        {yaEnListaCount > 0 && (
                                            <div className="text-secondary mt-1" style={{ fontSize: '0.78rem' }}>
                                                {yaEnListaCount}{' '}
                                                {yaEnListaCount === 1
                                                    ? 'ya está en tu lista y conservará su estado actual.'
                                                    : 'ya están en tu lista y conservarán su estado actual.'}
                                            </div>
                                        )}
                                    </>
                                ) : (
                                    <div>
                                        Todos los animes de esta colección ({uniqueIds.length}) ya están en tu lista y
                                        conservarán su estado actual.
                                    </div>
                                )}
                            </div>

                            <div className="d-flex align-items-center justify-content-end gap-2">
                                <button
                                    type="button"
                                    className="ml-btn ml-btn-sm"
                                    disabled={isConfirmingSave}
                                    onClick={() => setSaveConfirmTarget(null)}
                                >
                                    Cancelar
                                </button>
                                <button
                                    type="button"
                                    className="ml-btn ml-btn-sm ml-btn-acento"
                                    disabled={isConfirmingSave}
                                    onClick={() => executeToggleSave(saveConfirmTarget)}
                                >
                                    {isConfirmingSave ? (
                                        <>
                                            <Loader2 size={14} className="rec-spin" /> Guardando…
                                        </>
                                    ) : (
                                        <>
                                            <BookmarkCheck size={14} /> Confirmar y guardar
                                        </>
                                    )}
                                </button>
                            </div>
                        </div>
                    </div>
                )
            })()}

            {/* ======================================================
                MINI-TUTORIAL INTERACTIVO (ICONO "i")
               ====================================================== */}
            {tutorialOpen && (
                <div className="guia-modal-backdrop" onClick={() => setTutorialOpen(false)}>
                    <div className="guia-modal-card" style={{ maxWidth: 420 }} onClick={(e) => e.stopPropagation()}>
                        <div className="d-flex align-items-center justify-content-between mb-2">
                            <span className="guia-label mb-0">
                                Cómo usar Guías · {tutorialStep + 1}/{TUTORIAL_STEPS.length}
                            </span>
                            <button
                                type="button"
                                className="ml-btn ml-btn-sm p-1"
                                onClick={() => setTutorialOpen(false)}
                                aria-label="Cerrar tutorial"
                            >
                                <X size={15} />
                            </button>
                        </div>

                        <h3 className="h5 text-white fw-bold mb-2">
                            {TUTORIAL_STEPS[tutorialStep].title}
                        </h3>
                        <p className="small text-secondary mb-4" style={{ lineHeight: 1.55 }}>
                            {TUTORIAL_STEPS[tutorialStep].body}
                        </p>

                        <div className="d-flex justify-content-center gap-1.5 mb-3">
                            {TUTORIAL_STEPS.map((_, idx) => (
                                <button
                                    key={idx}
                                    type="button"
                                    onClick={() => setTutorialStep(idx)}
                                    style={{
                                        width: idx === tutorialStep ? 20 : 7,
                                        height: 7,
                                        borderRadius: 999,
                                        border: 'none',
                                        padding: 0,
                                        cursor: 'pointer',
                                        transition: 'all 0.16s ease',
                                        backgroundColor:
                                            idx === tutorialStep ? acento : 'rgba(255,255,255,0.2)',
                                    }}
                                />
                            ))}
                        </div>

                        <div className="d-flex align-items-center justify-content-between">
                            <button
                                type="button"
                                className="ml-btn ml-btn-sm"
                                onClick={() => setTutorialOpen(false)}
                            >
                                Salir
                            </button>
                            <div className="d-flex gap-1.5">
                                {tutorialStep > 0 && (
                                    <button
                                        type="button"
                                        className="ml-btn ml-btn-sm"
                                        onClick={() => setTutorialStep((s) => s - 1)}
                                    >
                                        <ChevronLeft size={14} /> Anterior
                                    </button>
                                )}
                                {tutorialStep < TUTORIAL_STEPS.length - 1 ? (
                                    <button
                                        type="button"
                                        className="ml-btn ml-btn-sm ml-btn-acento"
                                        onClick={() => setTutorialStep((s) => s + 1)}
                                    >
                                        Siguiente <ChevronRight size={14} />
                                    </button>
                                ) : (
                                    <button
                                        type="button"
                                        className="ml-btn ml-btn-sm ml-btn-acento"
                                        onClick={() => setTutorialOpen(false)}
                                    >
                                        ¡Entendido!
                                    </button>
                                )}
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </section>
    )
}
