import { useState, useEffect, useRef, lazy, Suspense, type ComponentType } from 'react'
import { Users, Film, Sparkles, LayoutList, Columns2, Columns3 } from 'lucide-react'
import { Navbar } from './components/Navbar'
import { PlatformSidebar, type PlatformView } from './components/PlatformSidebar'
import { MediaModeSwitch, type MediaMode } from './components/MediaModeSwitch'
import { LoginModal } from './components/LoginModal'
import { DemographicsOnboardingModal } from './components/DemographicsOnboardingModal'
import { AssociatedLinkSelectorModal } from './components/links/AssociatedLinkSelectorModal'
import { HeroShowcaseBg } from './components/HeroShowcaseBg'
import { ViewLoader } from './components/shared/ViewLoader'
import type { ProfileSubView } from './components/perfil/perfil-types'
import { useThemeAccent } from './hooks/useThemeAccent'
import { useAuth } from './context/AuthContext'
import { useCatExpression } from './hooks/useCatExpression'
import { scheduleIdleAssetPreload } from './shared/assetPreloader'
import { getCurrentPath, getReturnOrigin, navigate, subscribeNavigation, handleSpaLinkClick } from './utils/navigation'
import type { GlobalCharacterSearchResult, GlobalStaffSearchResult } from './services/catalogApi'

function lazyWithRetry<T extends ComponentType<any>>(
  factory: () => Promise<{ default: T }>
) {
  return lazy(async () => {
    const storageKey = 'animigos_lazy_chunk_retry'
    try {
      const component = await factory()
      sessionStorage.removeItem(storageKey)
      return component
    } catch (error) {
      const alreadyRetried = sessionStorage.getItem(storageKey) === 'true'
      if (!alreadyRetried) {
        sessionStorage.setItem(storageKey, 'true')
        window.location.reload()
        return new Promise<{ default: T }>(() => {})
      }
      sessionStorage.removeItem(storageKey)
      throw error
    }
  })
}

const AdminPortal = lazyWithRetry(() => import('./admin/AdminPortal').then((m) => ({ default: m.AdminPortal })))
const MiLista = lazyWithRetry(() => import('./components/mi-lista/MiLista').then((m) => ({ default: m.MiLista })))
const AgendaView = lazyWithRetry(() => import('./components/agenda/AgendaView').then((m) => ({ default: m.AgendaView })))
const WatchPartyRoom = lazyWithRetry(() => import('./components/watch-party/WatchPartyRoom').then((m) => ({ default: m.WatchPartyRoom })))
const AnimeCatalog = lazyWithRetry(() => import('./components/catalogo/AnimeCatalog').then((m) => ({ default: m.AnimeCatalog })))
const Tablon = lazyWithRetry(() => import('./components/tablon/Tablon').then((m) => ({ default: m.Tablon })))
const Calendario = lazyWithRetry(() => import('./components/calendario/Calendario').then((m) => ({ default: m.Calendario })))
const PerfilView = lazyWithRetry(() => import('./components/perfil/PerfilView').then((m) => ({ default: m.PerfilView })))
const RecomendadorView = lazyWithRetry(() => import('./components/recomendador/RecomendadorView').then((m) => ({ default: m.RecomendadorView })))
const TemporadasView = lazyWithRetry(() => import('./components/temporadas/TemporadasView').then((m) => ({ default: m.TemporadasView })))
const RankingView = lazyWithRetry(() => import('./components/ranking/RankingView').then((m) => ({ default: m.RankingView })))
const MangaCatalog = lazyWithRetry(() => import('./components/manga/MangaCatalog').then((m) => ({ default: m.MangaCatalog })))
const MiListaManga = lazyWithRetry(() => import('./components/manga/MiListaManga').then((m) => ({ default: m.MiListaManga })))
const MangaRankingView = lazyWithRetry(() => import('./components/manga/MangaRankingView').then((m) => ({ default: m.MangaRankingView })))
const MangaCalendarioView = lazyWithRetry(() => import('./components/manga/MangaCalendarioView').then((m) => ({ default: m.MangaCalendarioView })))
const MangaAgendaView = lazyWithRetry(() => import('./components/manga/MangaAgendaView').then((m) => ({ default: m.MangaAgendaView })))
const MangaRecomendadorView = lazyWithRetry(() => import('./components/manga/MangaRecomendadorView').then((m) => ({ default: m.MangaRecomendadorView })))
const MiTopMusicalView = lazyWithRetry(() => import('./components/top-musical/MiTopMusicalView').then((m) => ({ default: m.MiTopMusicalView })))
const GuiasView = lazyWithRetry(() => import('./components/guias/GuiasView').then((m) => ({ default: m.GuiasView })))
const AnimeCharacterView = lazyWithRetry(() => import('./components/catalogo/AnimeCharacterView').then((m) => ({ default: m.AnimeCharacterView })))
const AnimeStaffView = lazyWithRetry(() => import('./components/catalogo/AnimeStaffView').then((m) => ({ default: m.AnimeStaffView })))

function isPrivatePath(path: string): boolean {
  return (
    path === '/agenda' ||
    path === '/pendientes' ||
    path === '/mi-lista' ||
    path.startsWith('/mi-lista/') ||
    path === '/guias' ||
    path === '/colecciones' ||
    path === '/top-musical' ||
    path === '/tablon' ||
    path === '/dashboard' ||
    path === '/perfil' ||
    path === '/profile' ||
    path.startsWith('/perfil/') ||
    path === '/ranking' ||
    path === '/admin'
  )
}

interface InitialRouteState {
  view: PlatformView
  mediaMode: MediaMode
  selectedAnimeId: number | null
  selectedMangaId: number | null
  selectedCharacter: GlobalCharacterSearchResult | null
  selectedStaff: GlobalStaffSearchResult | null
  visitedUsername: string | undefined
  sharedMusicalSlug: string | null
  sharedGuideId: string | null
  catalogPage: number
}

function resolveInitialRoute(): InitialRouteState {
  let savedMode: MediaMode = 'anime'
  try {
    const saved = sessionStorage.getItem('animigos_media_mode')
    if (saved === 'manga' || saved === 'novel') savedMode = saved
  } catch {}

  const base: InitialRouteState = {
    view: 'landing',
    mediaMode: savedMode,
    selectedAnimeId: null,
    selectedMangaId: null,
    selectedCharacter: null,
    selectedStaff: null,
    visitedUsername: undefined,
    sharedMusicalSlug: null,
    sharedGuideId: null,
    catalogPage: 1,
  }

  if (typeof window === 'undefined') return base
  const path = getCurrentPath()

  if (path.startsWith('/anime/')) {
    const rawId = Number(path.slice('/anime/'.length).trim())
    if (Number.isFinite(rawId) && rawId > 0) {
      return { ...base, view: 'catalogo', mediaMode: 'anime', selectedAnimeId: rawId }
    }
  } else if (path.startsWith('/manga/')) {
    const rawId = Number(path.slice('/manga/'.length).trim())
    if (Number.isFinite(rawId) && rawId > 0) {
      return { ...base, view: 'catalogo', mediaMode: 'manga', selectedMangaId: rawId }
    }
  } else if (path.startsWith('/novela/')) {
    const rawId = Number(path.slice('/novela/'.length).trim())
    if (Number.isFinite(rawId) && rawId > 0) {
      return { ...base, view: 'catalogo', mediaMode: 'novel', selectedMangaId: rawId }
    }
  } else if (path.startsWith('/personaje/')) {
    const cid = parseInt(path.slice('/personaje/'.length).split('/')[0], 10)
    if (!Number.isNaN(cid) && cid > 0) {
      return {
        ...base,
        view: 'catalogo',
        selectedCharacter: { id: cid, name: 'Cargando personaje...', image_url: '', favourites: 0 },
      }
    }
  } else if (path.startsWith('/staff/')) {
    const sid = parseInt(path.slice('/staff/'.length).split('/')[0], 10)
    if (!Number.isNaN(sid) && sid > 0) {
      return {
        ...base,
        view: 'catalogo',
        selectedStaff: { id: sid, name: 'Cargando ficha...', image_url: '', favourites: 0 },
      }
    }
  } else if (path === '/catalogo' || path === '/animes' || path === '/top') {
    return { ...base, view: 'catalogo', mediaMode: 'anime', catalogPage: 1 }
  } else if (/^\/(?:catalogo|animes|top)\/\d+$/.test(path)) {
    const parsedPage = Math.max(1, parseInt(path.split('/').pop() || '1', 10) || 1)
    return { ...base, view: 'catalogo', mediaMode: 'anime', catalogPage: parsedPage }
  } else if (path === '/mangas') {
    return { ...base, view: 'catalogo', mediaMode: 'manga', catalogPage: 1 }
  } else if (/^\/mangas\/\d+$/.test(path)) {
    const parsedPage = Math.max(1, parseInt(path.split('/').pop() || '1', 10) || 1)
    return { ...base, view: 'catalogo', mediaMode: 'manga', catalogPage: parsedPage }
  } else if (path === '/novelas') {
    return { ...base, view: 'catalogo', mediaMode: 'novel', catalogPage: 1 }
  } else if (/^\/novelas\/\d+$/.test(path)) {
    const parsedPage = Math.max(1, parseInt(path.split('/').pop() || '1', 10) || 1)
    return { ...base, view: 'catalogo', mediaMode: 'novel', catalogPage: parsedPage }
  } else if (path === '/recomendador' || path === '/recomendar') {
    return { ...base, view: 'recomendador' }
  } else if (path === '/temporadas' || path === '/seasons' || path.startsWith('/temporadas/')) {
    return { ...base, view: 'temporadas' }
  } else if (path === '/calendario' || path === '/estrenos') {
    return { ...base, view: 'calendario' }
  } else if (path === '/sala' || path === '/votacion' || path === '/listas' || path.startsWith('/sala/')) {
    return { ...base, view: 'sala' }
  } else if (path === '/agenda' || path === '/pendientes') {
    return { ...base, view: 'agenda' }
  } else if (path === '/mi-lista' || path.startsWith('/mi-lista/')) {
    const uname = path.startsWith('/mi-lista/') ? decodeURIComponent(path.slice('/mi-lista/'.length).trim()) : undefined
    return { ...base, view: 'mi-lista', visitedUsername: uname || undefined }
  } else if (path.startsWith('/colecciones/') || path.startsWith('/guias/')) {
    const prefix = path.startsWith('/colecciones/') ? '/colecciones/' : '/guias/'
    const gid = decodeURIComponent(path.slice(prefix.length).trim().replace(/\/+$/, ''))
    return { ...base, view: 'guias', sharedGuideId: gid || null }
  } else if (path === '/colecciones' || path === '/guias') {
    return { ...base, view: 'guias' }
  } else if (path.startsWith('/top-musical/ver/')) {
    const slug = decodeURIComponent(path.slice('/top-musical/ver/'.length).trim().replace(/\/+$/, ''))
    return { ...base, view: 'top-musical', sharedMusicalSlug: slug || null }
  } else if (path === '/top-musical') {
    return { ...base, view: 'top-musical' }
  } else if (path === '/tablon' || path === '/dashboard') {
    return { ...base, view: 'tablon' }
  } else if (path === '/ranking') {
    return { ...base, view: 'ranking' }
  } else if (path === '/admin') {
    return { ...base, view: 'admin' }
  } else if (path === '/perfil' || path === '/profile' || path.startsWith('/perfil/')) {
    const uname = path.startsWith('/perfil/') ? decodeURIComponent(path.slice('/perfil/'.length).trim()) : undefined
    return { ...base, view: 'perfil', visitedUsername: uname || undefined }
  }

  return base
}

function getContrastTextColor(hexColor: string): string {
  const clean = hexColor.replace('#', '').trim()
  if (clean.length !== 6) return '#ffffff'
  const r = parseInt(clean.slice(0, 2), 16)
  const g = parseInt(clean.slice(2, 4), 16)
  const b = parseInt(clean.slice(4, 6), 16)
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return '#ffffff'
  const yiq = (r * 299 + g * 587 + b * 114) / 1000
  return yiq >= 165 ? '#0f172a' : '#ffffff'
}

function App() {
  const { acento } = useThemeAccent()
  const { user, isAuthenticated, loading } = useAuth()
  const { isHappy: isCatHappy, setExpression: setCatExpression } = useCatExpression()
  const [isHeroCatBouncing, setIsHeroCatBouncing] = useState(false)

  const handleHeroCatClick = () => {
    setIsHeroCatBouncing(true)
    setTimeout(() => setIsHeroCatBouncing(false), 450)
  }

  const isAdmin = Boolean(isAuthenticated && (user?.is_staff || user?.is_superuser))
  const isAdminRef = useRef(isAdmin)
  isAdminRef.current = isAdmin
  const isAuthenticatedRef = useRef(isAuthenticated)
  isAuthenticatedRef.current = isAuthenticated

  const initialRoute = useRef<InitialRouteState | null>(null)
  if (!initialRoute.current) {
    initialRoute.current = resolveInitialRoute()
  }

  const [currentView, setCurrentView] = useState<PlatformView>(initialRoute.current.view)
  const [mediaMode, setMediaMode] = useState<MediaMode>(initialRoute.current.mediaMode)
  const [selectedMangaId, setSelectedMangaId] = useState<number | null>(initialRoute.current.selectedMangaId)
  const [selectedCharacter, setSelectedCharacter] = useState<GlobalCharacterSearchResult | null>(initialRoute.current.selectedCharacter)
  const [selectedStaff, setSelectedStaff] = useState<GlobalStaffSearchResult | null>(initialRoute.current.selectedStaff)
  const [profileSubView, setProfileSubView] = useState<ProfileSubView | null>(null)
  const [visitedUsername, setVisitedUsername] = useState<string | undefined>(initialRoute.current.visitedUsername)
  const [sharedMusicalSlug, setSharedMusicalSlug] = useState<string | null>(initialRoute.current.sharedMusicalSlug)
  const [sharedGuideId, setSharedGuideId] = useState<string | null>(initialRoute.current.sharedGuideId)
  const [selectedAnimeId, setSelectedAnimeId] = useState<number | null>(initialRoute.current.selectedAnimeId)
  const [catalogPage, setCatalogPage] = useState<number>(initialRoute.current.catalogPage)
  const [catalogSearchQuery, setCatalogSearchQuery] = useState('')
  const [miListaColumns, setMiListaColumns] = useState<1 | 2 | 3>(() => {
    try {
      const saved = Number(localStorage.getItem('animigos_mi_lista_columns'))
      if (saved === 2 || saved === 3) return saved
    } catch {}
    return 1
  })
  const handleMiListaColumnsChange = (cols: 1 | 2 | 3) => {
    setMiListaColumns(cols)
    try {
      localStorage.setItem('animigos_mi_lista_columns', String(cols))
    } catch {}
  }
  const [catalogInitialFilters, setCatalogInitialFilters] = useState<{
    year?: number | string | null
    season?: string | null
    genre?: string | null
    ordering?: string | null
  }>({})
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(() => {
    return typeof window !== 'undefined' && window.innerWidth < 768
  })

  const handleGlobalSearch = (query: string) => {
    setCatalogSearchQuery(query)
    setSelectedAnimeId(null)
    setSelectedMangaId(null)
    setSelectedCharacter(null)
    setSelectedStaff(null)
    navigate('/catalogo')
    setCurrentView('catalogo')
  }

  const handleMediaModeChange = (nextMode: MediaMode) => {
    setMediaMode(nextMode)
    try {
      sessionStorage.setItem('animigos_media_mode', nextMode)
    } catch {}
    if (currentView === 'catalogo') {
      setSelectedAnimeId(null)
      setSelectedMangaId(null)
      setSelectedCharacter(null)
      setSelectedStaff(null)
    }
  }

  const handleSelectAnime = (malId: number) => {
    setMediaMode('anime')
    setSelectedMangaId(null)
    setSelectedCharacter(null)
    setSelectedStaff(null)
    setSelectedAnimeId(malId)
    navigate(`/anime/${malId}`)
    setCurrentView('catalogo')
  }

  const handleSelectCharacter = (character: GlobalCharacterSearchResult) => {
    setSelectedAnimeId(null)
    setSelectedMangaId(null)
    setSelectedStaff(null)
    setSelectedCharacter(character)
    navigate(`/personaje/${character.id}`)
    setCurrentView('catalogo')
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const handleSelectStaff = (staff: GlobalStaffSearchResult) => {
    setSelectedAnimeId(null)
    setSelectedMangaId(null)
    setSelectedCharacter(null)
    setSelectedStaff(staff)
    navigate(`/staff/${staff.id}`)
    setCurrentView('catalogo')
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const handleSelectManga = (mangaId: number, forceNovel?: boolean) => {
    const isNovelTarget = forceNovel ?? mediaMode === 'novel'
    setMediaMode(isNovelTarget ? 'novel' : 'manga')
    setSelectedAnimeId(null)
    setSelectedCharacter(null)
    setSelectedStaff(null)
    setSelectedMangaId(mangaId)
    navigate(isNovelTarget ? `/novela/${mangaId}` : `/manga/${mangaId}`)
    setCurrentView('catalogo')
  }

  // Redirigir si un usuario sin permisos intenta ver secciones privadas (Tablón, Mi Lista, Agenda, Perfil, Admin)
  useEffect(() => {
    if (loading) return
    if (!isAuthenticated && (currentView === 'tablon' || currentView === 'mi-lista' || (currentView === 'guias' && !sharedGuideId) || (currentView === 'top-musical' && !sharedMusicalSlug) || currentView === 'agenda' || currentView === 'perfil' || currentView === 'ranking')) {
      setCurrentView('catalogo')
      navigate('/catalogo', { replace: true })
    } else if (!isAdmin && currentView === 'admin') {
      setCurrentView('catalogo')
      navigate('/catalogo', { replace: true })
    }
  }, [isAuthenticated, isAdmin, currentView, loading])

  // Soporte de navegación por rutas limpias (ej: /catalogo, /anime/<id>, /mi-lista, /mi-lista/<username>, /perfil, /perfil/<username>)
  useEffect(() => {
    if (loading) return
    const handleRoute = () => {
      const path = getCurrentPath()
      if (path.startsWith('/anime/')) {
        const rawId = Number(path.slice('/anime/'.length).trim())
        if (Number.isFinite(rawId) && rawId > 0) {
          setMediaMode('anime')
          setSelectedMangaId(null)
          setSelectedAnimeId(rawId)
          setVisitedUsername(undefined)
          setCurrentView('catalogo')
        }
      } else if (path.startsWith('/manga/')) {
        const rawId = Number(path.slice('/manga/'.length).trim())
        if (Number.isFinite(rawId) && rawId > 0) {
          setMediaMode('manga')
          setSelectedAnimeId(null)
          setSelectedMangaId(rawId)
          setVisitedUsername(undefined)
          setCurrentView('catalogo')
        }
      } else if (path.startsWith('/novela/')) {
        const rawId = Number(path.slice('/novela/'.length).trim())
        if (Number.isFinite(rawId) && rawId > 0) {
          setMediaMode('novel')
          setSelectedAnimeId(null)
          setSelectedMangaId(rawId)
          setVisitedUsername(undefined)
          setCurrentView('catalogo')
        }
      } else if (path.startsWith('/personaje/')) {
        const cid = parseInt(path.slice('/personaje/'.length).split('/')[0], 10)
        if (!Number.isNaN(cid) && cid > 0) {
          setSelectedAnimeId(null)
          setSelectedMangaId(null)
          setSelectedStaff(null)
          setSelectedCharacter((prev) =>
            prev && prev.id === cid ? prev : { id: cid, name: 'Cargando personaje...', image_url: '', favourites: 0 }
          )
          setCurrentView('catalogo')
        }
      } else if (path.startsWith('/staff/')) {
        const sid = parseInt(path.slice('/staff/'.length).split('/')[0], 10)
        if (!Number.isNaN(sid) && sid > 0) {
          setSelectedAnimeId(null)
          setSelectedMangaId(null)
          setSelectedCharacter(null)
          setSelectedStaff((prev) =>
            prev && prev.id === sid ? prev : { id: sid, name: 'Cargando ficha...', image_url: '', favourites: 0 }
          )
          setCurrentView('catalogo')
        }
      } else if (path === '/mangas') {
        setMediaMode('manga')
        setSelectedAnimeId(null)
        setSelectedMangaId(null)
        setVisitedUsername(undefined)
        setCurrentView('catalogo')
      } else if (path === '/novelas') {
        setMediaMode('novel')
        setSelectedAnimeId(null)
        setSelectedMangaId(null)
        setVisitedUsername(undefined)
        setCurrentView('catalogo')
      } else if (path === '/agenda' || path === '/pendientes') {
        setSelectedAnimeId(null)
        setVisitedUsername(undefined)
        if (!isAuthenticatedRef.current) {
          navigate('/catalogo', { replace: true })
          setCurrentView('catalogo')
          const dialog = document.getElementById('loginDialog') as HTMLDialogElement | null
          dialog?.showModal()
        } else {
          setCurrentView('agenda')
        }
      } else if (path === '/mi-lista' || path.startsWith('/mi-lista/')) {
        setSelectedAnimeId(null)
        if (!isAuthenticatedRef.current) {
          navigate('/catalogo', { replace: true })
          setCurrentView('catalogo')
          const dialog = document.getElementById('loginDialog') as HTMLDialogElement | null
          dialog?.showModal()
        } else {
          const uname = path.startsWith('/mi-lista/') ? decodeURIComponent(path.slice('/mi-lista/'.length).trim()) : undefined
          setVisitedUsername(uname || undefined)
          setCurrentView('mi-lista')
        }
      } else if (path.startsWith('/colecciones/') || path.startsWith('/guias/')) {
        const prefix = path.startsWith('/colecciones/') ? '/colecciones/' : '/guias/'
        const gid = decodeURIComponent(path.slice(prefix.length).trim().replace(/\/+$/, ''))
        setSelectedAnimeId(null)
        setVisitedUsername(undefined)
        setSharedGuideId(gid || null)
        setCurrentView('guias')
      } else if (path === '/colecciones' || path === '/guias') {
        setSelectedAnimeId(null)
        setVisitedUsername(undefined)
        setSharedGuideId(null)
        if (!isAuthenticatedRef.current) {
          navigate('/catalogo', { replace: true })
          setCurrentView('catalogo')
          const dialog = document.getElementById('loginDialog') as HTMLDialogElement | null
          dialog?.showModal()
        } else {
          setCurrentView('guias')
        }
      } else if (path.startsWith('/top-musical/ver/')) {
        const slug = decodeURIComponent(path.slice('/top-musical/ver/'.length).trim().replace(/\/+$/, ''))
        setSelectedAnimeId(null)
        setVisitedUsername(undefined)
        setSharedMusicalSlug(slug || null)
        setCurrentView('top-musical')
      } else if (path === '/top-musical') {
        setSelectedAnimeId(null)
        setVisitedUsername(undefined)
        setSharedMusicalSlug(null)
        if (!isAuthenticatedRef.current) {
          navigate('/catalogo', { replace: true })
          setCurrentView('catalogo')
          const dialog = document.getElementById('loginDialog') as HTMLDialogElement | null
          dialog?.showModal()
        } else {
          setCurrentView('top-musical')
        }
      } else if (path === '/tablon' || path === '/dashboard') {
        setSelectedAnimeId(null)
        setVisitedUsername(undefined)
        if (!isAuthenticatedRef.current) {
          navigate('/catalogo', { replace: true })
          setCurrentView('catalogo')
          const dialog = document.getElementById('loginDialog') as HTMLDialogElement | null
          dialog?.showModal()
        } else {
          setCurrentView('tablon')
        }
      } else if (path === '/recomendador' || path === '/recomendar') {
        setSelectedAnimeId(null)
        setVisitedUsername(undefined)
        setCurrentView('recomendador')
      } else if (path === '/temporadas' || path === '/seasons' || path.startsWith('/temporadas/')) {
        setSelectedAnimeId(null)
        setVisitedUsername(undefined)
        setCurrentView('temporadas')
      } else if (path === '/calendario' || path === '/estrenos') {
        setSelectedAnimeId(null)
        setVisitedUsername(undefined)
        setCurrentView('calendario')
      } else if (path === '/ranking') {
        setSelectedAnimeId(null)
        setVisitedUsername(undefined)
        if (!isAuthenticatedRef.current) {
          navigate('/catalogo', { replace: true })
          setCurrentView('catalogo')
          const dialog = document.getElementById('loginDialog') as HTMLDialogElement | null
          dialog?.showModal()
        } else {
          setCurrentView('ranking')
        }
      } else if (path === '/admin') {
        setSelectedAnimeId(null)
        setVisitedUsername(undefined)
        if (!isAdminRef.current) {
          navigate('/catalogo', { replace: true })
          setCurrentView('catalogo')
          if (!isAuthenticatedRef.current) {
            const dialog = document.getElementById('loginDialog') as HTMLDialogElement | null
            dialog?.showModal()
          }
        } else {
          setCurrentView('admin')
        }
      } else if (path === '/sala' || path === '/votacion' || path === '/listas' || path.startsWith('/sala/')) {
        setSelectedAnimeId(null)
        setVisitedUsername(undefined)
        setCurrentView('sala')
      } else if (path === '/perfil' || path === '/profile' || path.startsWith('/perfil/')) {
        setSelectedAnimeId(null)
        if (!isAuthenticatedRef.current) {
          navigate('/catalogo', { replace: true })
          setCurrentView('catalogo')
          const dialog = document.getElementById('loginDialog') as HTMLDialogElement | null
          dialog?.showModal()
        } else {
          const uname = path.startsWith('/perfil/') ? decodeURIComponent(path.slice('/perfil/'.length).trim()) : undefined
          setVisitedUsername(uname || undefined)
          setProfileSubView(null)
          setCurrentView('perfil')
        }
      } else if (path === '/catalogo' || path === '/animes' || path === '/top') {
        setSelectedAnimeId(null)
        setSelectedMangaId(null)
        setVisitedUsername(undefined)
        setMediaMode('anime')
        setCatalogPage(1)
        setCurrentView('catalogo')
        navigate('/catalogo/1', { replace: true })
      } else if (/^\/(?:catalogo|animes|top)\/\d+$/.test(path)) {
        const pageStr = path.split('/').pop() || '1'
        const parsedPage = Math.max(1, parseInt(pageStr, 10) || 1)
        setSelectedAnimeId(null)
        setSelectedMangaId(null)
        setVisitedUsername(undefined)
        setMediaMode('anime')
        setCatalogPage(parsedPage)
        setCurrentView('catalogo')
      } else if (path.startsWith('/personaje/')) {
        const cid = parseInt(path.slice('/personaje/'.length).split('/')[0], 10)
        if (!Number.isNaN(cid) && cid > 0) {
          setSelectedAnimeId(null)
          setSelectedMangaId(null)
          setSelectedStaff(null)
          setSelectedCharacter((prev) =>
            prev && prev.id === cid ? prev : { id: cid, name: 'Cargando personaje...', image_url: '', favourites: 0 }
          )
          setCurrentView('catalogo')
        }
      } else if (path.startsWith('/staff/')) {
        const sid = parseInt(path.slice('/staff/'.length).split('/')[0], 10)
        if (!Number.isNaN(sid) && sid > 0) {
          setSelectedAnimeId(null)
          setSelectedMangaId(null)
          setSelectedCharacter(null)
          setSelectedStaff((prev) =>
            prev && prev.id === sid ? prev : { id: sid, name: 'Cargando ficha...', image_url: '', favourites: 0 }
          )
          setCurrentView('catalogo')
        }
      } else if (path === '/mangas') {
        setSelectedAnimeId(null)
        setSelectedMangaId(null)
        setVisitedUsername(undefined)
        setMediaMode('manga')
        setCatalogPage(1)
        setCurrentView('catalogo')
        navigate('/mangas/1', { replace: true })
      } else if (/^\/mangas\/\d+$/.test(path)) {
        const pageStr = path.split('/').pop() || '1'
        const parsedPage = Math.max(1, parseInt(pageStr, 10) || 1)
        setSelectedAnimeId(null)
        setSelectedMangaId(null)
        setVisitedUsername(undefined)
        setMediaMode('manga')
        setCatalogPage(parsedPage)
        setCurrentView('catalogo')
      } else if (path === '/novelas') {
        setSelectedAnimeId(null)
        setSelectedMangaId(null)
        setVisitedUsername(undefined)
        setMediaMode('novel')
        setCatalogPage(1)
        setCurrentView('catalogo')
        navigate('/novelas/1', { replace: true })
      } else if (/^\/novelas\/\d+$/.test(path)) {
        const pageStr = path.split('/').pop() || '1'
        const parsedPage = Math.max(1, parseInt(pageStr, 10) || 1)
        setSelectedAnimeId(null)
        setSelectedMangaId(null)
        setVisitedUsername(undefined)
        setMediaMode('novel')
        setCatalogPage(parsedPage)
        setCurrentView('catalogo')
      } else if (path === '/landing' || path === '/' || path === '') {
        setSelectedAnimeId(null)
        setVisitedUsername(undefined)
        setCurrentView('landing')
      }
    }
    handleRoute()
    return subscribeNavigation(handleRoute)
  }, [isAuthenticated, isAdmin, loading])

  // Precarga silenciosa en segundo plano de assets clave cuando el navegador queda libre
  useEffect(() => {
    scheduleIdleAssetPreload()
  }, [])

  // 1. Si estamos en modo administración, mostramos el Admin Portal completo
  if (currentView === 'admin' && isAdmin) {
    return (
      <Suspense fallback={<ViewLoader message="Cargando Admin Console..." />}>
        <AdminPortal
          onBackToLanding={() => {
            navigate('/')
            setCurrentView('landing')
          }}
        />
      </Suspense>
    )
  }

  const isCheckingPrivateRoute =
    loading && typeof window !== 'undefined' && isPrivatePath(getCurrentPath())

  // 2. Vistas de la plataforma (incluyendo Landing, con Sidebar lateral dedicado y Navbar desaturado)
  const renderPlatformContent = () => {
    switch (currentView) {
      case 'landing':
        return (
          <section className="position-relative overflow-hidden py-12 my-6">
            <HeroShowcaseBg />

            <div className="container mx-auto my-12 py-12 position-relative z-2">
              <header className="row justify-content-center">
                <div className="col-12 col-lg-10 text-center">
                  <h1 className="hero-title fw-bold mb-2">
                    {"Animig".split("").map((letra, index) => (
                      <span key={index} className="hover-letter">
                        {letra}
                      </span>
                    ))}
                    <span
                      className={`hero-cat-wrapper ${isHeroCatBouncing ? 'hero-cat-wrapper--bouncing' : ''}`}
                      onMouseEnter={() => setCatExpression('happy')}
                      onMouseLeave={() => setCatExpression('normal')}
                      onClick={handleHeroCatClick}
                      title="¡Haz clic en mí para cambiar mi expresión! 🐱"
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          handleHeroCatClick()
                        }
                      }}
                    >
                      <img
                        src={isCatHappy ? '/logo2-cat-white.png' : '/logo-cat-white.png'}
                        alt={isCatHappy ? 'o feliz (> ▽ <)' : 'o (u w u)'}
                        className="hero-cat-img"
                        draggable={false}
                      />
                    </span>
                    <span className="hover-letter">s</span>
                  </h1>
                  <p className="fs-lg text-secondary mb-4">
                    Descubre y vota anime en grupo con felicidad garantizada
                  </p>

                  {/* Botones de acción directa (solo features disponibles para invitados) */}
                  {(() => {
                    const landingCtaColor = isAuthenticated ? acento : '#e8508f'
                    const landingCtaTextColor = getContrastTextColor(landingCtaColor)
                    return (
                      <div className="d-flex justify-content-center flex-wrap gap-3">
                        <a
                          href="/listas"
                          onClick={(e) =>
                            handleSpaLinkClick(e, () => {
                              navigate('/listas')
                              setCurrentView('sala')
                            })
                          }
                          className="btn btn-primary btn-sm px-4 py-2 fw-semibold shadow-sm d-inline-flex align-items-center gap-2"
                          style={{
                            backgroundColor: landingCtaColor,
                            borderColor: landingCtaColor,
                            color: landingCtaTextColor,
                          }}
                        >
                          <Users size={15} />
                          <span>Listas grupales en vivo</span>
                        </a>
                        <a
                          href="/catalogo"
                          onClick={(e) =>
                            handleSpaLinkClick(e, () => {
                              navigate('/catalogo')
                              setCurrentView('catalogo')
                            })
                          }
                          className="btn btn-outline-light btn-sm px-4 py-2 fw-semibold shadow-sm d-inline-flex align-items-center gap-2"
                        >
                          <Film size={15} />
                          <span>Ver Catálogo</span>
                        </a>
                        <a
                          href="/recomendador"
                          onClick={(e) =>
                            handleSpaLinkClick(e, () => {
                              navigate('/recomendador')
                              setCurrentView('recomendador')
                            })
                          }
                          className="btn btn-outline-secondary btn-sm px-4 py-2 d-inline-flex align-items-center gap-2"
                        >
                          <Sparkles size={15} />
                          <span>Recomendador</span>
                        </a>
                      </div>
                    )
                  })()}
                </div>
              </header>
            </div>
          </section>
        )
      case 'sala':
        return <WatchPartyRoom />
      case 'catalogo':
        if (selectedCharacter) {
          return (
            <section
              className="cat-root py-4 px-3 px-md-4"
              style={{ '--cat-acento': acento, '--ml-acento': acento } as React.CSSProperties}
            >
              <div className="container" style={{ maxWidth: '1240px' }}>
                <AnimeCharacterView
                  animeTitle="Catálogo"
                  initialCharacter={{
                    id: selectedCharacter.id,
                    name: selectedCharacter.name,
                    native_name: selectedCharacter.native_name || '',
                    image_url: selectedCharacter.image_url,
                    role: 'MAIN',
                    role_display: 'Personaje',
                    favourites: selectedCharacter.favourites,
                    description: '',
                    voice_actors: [],
                  }}
                  onBack={() => {
                    const origin = getReturnOrigin('/catalogo')
                    setSelectedCharacter(null)
                    navigate(origin.path)
                  }}
                  onSelectAnime={(nextMalId) => handleSelectAnime(nextMalId)}
                  onSelectManga={(nextMangaId, isNovel) => handleSelectManga(nextMangaId, isNovel)}
                  onSelectStaff={(va) => {
                    if (va.id) {
                      handleSelectStaff({
                        id: va.id,
                        name: va.name,
                        native_name: va.native_name,
                        image_url: va.image_url || '',
                        favourites: 0,
                        role_display: 'Seiyuu / Actor de Voz',
                      })
                    }
                  }}
                />
              </div>
            </section>
          )
        }
        if (selectedStaff) {
          return (
            <section
              className="cat-root py-4 px-3 px-md-4"
              style={{ '--cat-acento': acento, '--ml-acento': acento } as React.CSSProperties}
            >
              <div className="container" style={{ maxWidth: '1240px' }}>
                <AnimeStaffView
                  staffId={selectedStaff.id}
                  animeTitle="Catálogo"
                  initialStaff={{
                    id: selectedStaff.id,
                    name: selectedStaff.name,
                    native_name: selectedStaff.native_name,
                    image_url: selectedStaff.image_url,
                    role_display: selectedStaff.role_display,
                  }}
                  onBack={() => {
                    const origin = getReturnOrigin('/catalogo')
                    setSelectedStaff(null)
                    navigate(origin.path)
                  }}
                  onSelectAnime={(nextMalId) => handleSelectAnime(nextMalId)}
                  onSelectManga={(nextMangaId) => handleSelectManga(nextMangaId)}
                  onSelectCharacter={(_malId, charId) => {
                    handleSelectCharacter({
                      id: charId,
                      name: 'Personaje',
                      image_url: '',
                      favourites: 0,
                    })
                  }}
                />
              </div>
            </section>
          )
        }
        return (
          <div className="py-2">
            {!selectedAnimeId && !selectedMangaId && (
              <MediaModeSwitch
                mode={mediaMode}
                onChange={handleMediaModeChange}
                contextLabel={
                  mediaMode === 'novel'
                    ? 'Catálogo de Novelas Ligeras'
                    : mediaMode === 'manga'
                      ? 'Catálogo Unificado de Manga · Manhwa · Manhua'
                      : 'Catálogo Maestro de Anime'
                }
              />
            )}
            {mediaMode === 'manga' || mediaMode === 'novel' ? (
              <MangaCatalog
                key={mediaMode}
                mode={mediaMode}
                initialMangaId={selectedMangaId}
                initialPage={catalogPage}
                initialSearch={catalogSearchQuery}
                onConsumeInitialSearch={() => setCatalogSearchQuery('')}
                onSelectAnime={handleSelectAnime}
              />
            ) : (
              <AnimeCatalog
                initialAnimeId={selectedAnimeId}
                initialPage={catalogPage}
                initialSearch={catalogSearchQuery}
                onConsumeInitialSearch={() => setCatalogSearchQuery('')}
                initialYear={catalogInitialFilters.year}
                initialSeason={catalogInitialFilters.season}
                initialGenre={catalogInitialFilters.genre}
                initialOrdering={catalogInitialFilters.ordering}
              />
            )}
          </div>
        )
      case 'recomendador':
        return (
          <div className="py-2">
            <MediaModeSwitch
              mode={mediaMode}
              onChange={handleMediaModeChange}
              contextLabel="Elige si buscas Anime, Manga o Novelas Ligeras"
            />
            {mediaMode === 'manga' || mediaMode === 'novel' ? (
              <MangaRecomendadorView mode={mediaMode} onOpenMangaDetail={handleSelectManga} />
            ) : (
              <RecomendadorView />
            )}
          </div>
        )
      case 'temporadas':
        return (
          <div className="py-2">
            <TemporadasView
              onNavigateToCatalog={({ year, season, genre, ordering }) => {
                setCatalogInitialFilters({ year, season, genre, ordering })
                setSelectedAnimeId(null)
                navigate('/catalogo')
                setCurrentView('catalogo')
              }}
              onOpenAnimeDetail={(malId) => {
                handleSelectAnime(malId)
              }}
            />
          </div>
        )
      case 'tablon':
        return <Tablon />
      case 'calendario':
        return (
          <div>
            <MediaModeSwitch
              mode={mediaMode}
              onChange={handleMediaModeChange}
              contextLabel={
                mediaMode === 'novel'
                  ? 'Publicaciones semanales de Novelas Ligeras'
                  : mediaMode === 'manga'
                    ? 'Publicaciones semanales de Manga y Manhwa'
                    : 'Calendario semanal de emisión de Anime'
              }
            />
            {mediaMode === 'manga' || mediaMode === 'novel' ? (
              <MangaCalendarioView mode={mediaMode} onOpenMangaDetail={handleSelectManga} />
            ) : (
              <Calendario onOpenAnimeDetail={(malId) => handleSelectAnime(malId)} />
            )}
          </div>
        )
      case 'ranking':
        return (
          <div>
            <MediaModeSwitch
              mode={mediaMode}
              onChange={handleMediaModeChange}
              contextLabel={
                mediaMode === 'novel'
                  ? 'Ranking de lectura de Novelas Ligeras'
                  : mediaMode === 'manga'
                    ? 'Ranking de usuarios por capítulos de Manga leídos'
                    : 'Ranking de usuarios por horas de anime vistas'
              }
            />
            {mediaMode === 'manga' || mediaMode === 'novel' ? <MangaRankingView mode={mediaMode} /> : <RankingView />}
          </div>
        )
      case 'agenda':
        return (
          <div className="py-2">
            <MediaModeSwitch
              mode={mediaMode}
              onChange={handleMediaModeChange}
              contextLabel={
                mediaMode === 'novel'
                  ? 'Volúmenes de Novelas Ligeras pendientes'
                  : mediaMode === 'manga'
                    ? 'Capítulos de Manga pendientes por leer'
                    : 'Episodios pendientes por ver'
              }
            />
            {mediaMode === 'manga' || mediaMode === 'novel' ? (
              <MangaAgendaView mode={mediaMode} onOpenMangaDetail={handleSelectManga} />
            ) : (
              <div className="py-2">
                <AgendaView onOpenAnimeDetail={(malId) => handleSelectAnime(malId)} />
              </div>
            )}
          </div>
        )
      case 'mi-lista': {
        const miListaMaxWidth =
          miListaColumns === 3 ? '1520px' : miListaColumns === 2 ? '1240px' : '900px'
        const activeColAccent =
          mediaMode === 'novel' ? '#f59e0b' : mediaMode === 'manga' ? '#10b981' : acento
        const activeColText = getContrastTextColor(activeColAccent)
        return (
          <div>
            {!visitedUsername && (
              <MediaModeSwitch
                mode={mediaMode}
                onChange={handleMediaModeChange}
                maxWidth={miListaMaxWidth}
                rightSlot={
                  <div
                    className="d-inline-flex align-items-center p-1 rounded-pill"
                    style={{
                      background: '#111116',
                      border: '1px solid rgba(255, 255, 255, 0.1)',
                      boxShadow: '0 4px 18px rgba(0, 0, 0, 0.45)',
                      gap: '3px',
                    }}
                    role="group"
                    aria-label="Columnas de visualización en Mi Lista"
                    title="Cambiar cantidad de columnas en Mi Lista"
                  >
                    {([
                      { cols: 1 as const, label: '1 col', Icon: LayoutList, title: 'Vista clásica (1 columna)' },
                      { cols: 2 as const, label: '2 cols', Icon: Columns2, title: 'Vista ampliada (2 columnas)' },
                      { cols: 3 as const, label: '3 cols', Icon: Columns3, title: 'Vista compacta (3 columnas)' },
                    ]).map(({ cols, label, Icon, title }) => {
                      const isActive = miListaColumns === cols
                      return (
                        <button
                          key={cols}
                          type="button"
                          onClick={() => handleMiListaColumnsChange(cols)}
                          aria-pressed={isActive}
                          title={title}
                          className="d-inline-flex align-items-center gap-1.5 border-0 rounded-pill px-2.5 py-1"
                          style={{
                            fontSize: '0.74rem',
                            fontWeight: 700,
                            cursor: 'pointer',
                            transition: 'all 0.18s ease',
                            background: isActive ? activeColAccent : 'transparent',
                            color: isActive ? activeColText : '#a1a1aa',
                          }}
                        >
                          <Icon size={13} />
                          <span>{label}</span>
                        </button>
                      )
                    })}
                  </div>
                }
              />
            )}
            {(mediaMode === 'manga' || mediaMode === 'novel') && !visitedUsername ? (
              <MiListaManga
                mode={mediaMode}
                columns={miListaColumns}
                onOpenMangaDetail={handleSelectManga}
                onExploreCatalog={() => {
                  setSelectedMangaId(null)
                  navigate(mediaMode === 'novel' ? '/novelas' : '/mangas')
                  setCurrentView('catalogo')
                }}
              />
            ) : (
              <MiLista
                visitedUsername={visitedUsername}
                columns={miListaColumns}
                onOpenAnimeDetail={(malId) => handleSelectAnime(malId)}
              />
            )}
          </div>
        )
      }
      case 'guias':
        return (
          <GuiasView
            initialGuideId={sharedGuideId}
            onOpenAnimeDetail={(malId) => handleSelectAnime(malId)}
          />
        )
      case 'top-musical':
        return (
          <MiTopMusicalView
            sharedSlug={sharedMusicalSlug}
            onBackToMyTops={() => setSharedMusicalSlug(null)}
          />
        )
      case 'perfil':
        return (
          <div className="py-2">
            <PerfilView
              visitedUsername={visitedUsername}
              activeSubView={profileSubView}
              onChangeSubView={setProfileSubView}
            />
          </div>
        )
      default:
        return null
    }
  }

  return (
    <div className="platform-layout d-flex min-vh-100">
      <PlatformSidebar
        currentView={currentView}
        onSelectView={(v) => {
          setProfileSubView(null)
          if (v === 'catalogo') {
            setCatalogSearchQuery('')
            setCatalogInitialFilters({})
            setSelectedAnimeId(null)
            setSelectedMangaId(null)
          }
          if (v === 'landing') {
            navigate('/')
            setCurrentView('landing')
          } else {
            navigate(`/${v}`)
            setCurrentView(v)
          }
        }}
        isCollapsed={isSidebarCollapsed}
        onToggleCollapse={() => setIsSidebarCollapsed((prev) => !prev)}
      />

      <div className="platform-main flex-grow-1 d-flex flex-column min-vh-100" style={{ minWidth: 0, width: '100%' }}>
        <Navbar
          currentView={currentView}
          onSelectView={(v) => {
            setProfileSubView(null)
            if (v === 'catalogo') {
              setCatalogSearchQuery('')
              setCatalogInitialFilters({})
              setSelectedAnimeId(null)
              setSelectedMangaId(null)
            }
            if (v === 'perfil') {
              setVisitedUsername(undefined)
              window.scrollTo({ top: 0, behavior: 'smooth' })
            }
            setCurrentView(v)
          }}
          isSidebarCollapsed={isSidebarCollapsed}
          onToggleSidebar={() => setIsSidebarCollapsed((prev) => !prev)}
          showSidebarToggle={true}
          onSelectAnime={handleSelectAnime}
          onSelectManga={handleSelectManga}
          onSelectCharacter={handleSelectCharacter}
          onSelectStaff={handleSelectStaff}
          onGlobalSearch={handleGlobalSearch}
          profileSubView={currentView === 'perfil' ? profileSubView : null}
          onBackFromProfileSubView={() => setProfileSubView(null)}
          profileUsername={visitedUsername || user?.username || 'usuario'}
        />
        <main className="flex-grow-1" style={{ minWidth: 0 }}>
          {isCheckingPrivateRoute ? (
            <ViewLoader message="Verificando tu sesión..." />
          ) : (
            <Suspense fallback={<ViewLoader />}>
              <div key={currentView} className="animigos-view-enter">
                {renderPlatformContent()}
              </div>
            </Suspense>
          )}
        </main>
      </div>

      <LoginModal />
      <DemographicsOnboardingModal />
      <AssociatedLinkSelectorModal />
    </div>
  )
}

export default App
