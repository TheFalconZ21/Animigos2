import { useState, useEffect, useRef, lazy, Suspense, type ComponentType, type CSSProperties } from 'react'
import { Users, Film, Sparkles, BookOpen } from 'lucide-react'
import { Navbar } from './components/Navbar'
import { PlatformSidebar, type PlatformView } from './components/PlatformSidebar'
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
import { getCurrentPath, navigate, subscribeNavigation } from './utils/navigation'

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
const MangaCatalog = lazyWithRetry(() => import('./components/manga/MangaCatalog').then((m) => ({ default: m.MangaCatalog })))
const AnimeStaffView = lazyWithRetry(() => import('./components/catalogo/AnimeStaffView').then((m) => ({ default: m.AnimeStaffView })))
const Tablon = lazyWithRetry(() => import('./components/tablon/Tablon').then((m) => ({ default: m.Tablon })))
const Calendario = lazyWithRetry(() => import('./components/calendario/Calendario').then((m) => ({ default: m.Calendario })))
const PerfilView = lazyWithRetry(() => import('./components/perfil/PerfilView').then((m) => ({ default: m.PerfilView })))
const RecomendadorView = lazyWithRetry(() => import('./components/recomendador/RecomendadorView').then((m) => ({ default: m.RecomendadorView })))
const TemporadasView = lazyWithRetry(() => import('./components/temporadas/TemporadasView').then((m) => ({ default: m.TemporadasView })))
const RankingView = lazyWithRetry(() => import('./components/ranking/RankingView').then((m) => ({ default: m.RankingView })))

function isPrivatePath(path: string): boolean {
  return (
    path === '/agenda' ||
    path === '/pendientes' ||
    path === '/mi-lista' ||
    path.startsWith('/mi-lista/') ||
    path === '/tablon' ||
    path === '/dashboard' ||
    path === '/perfil' ||
    path === '/profile' ||
    path.startsWith('/perfil/') ||
    path === '/ranking' ||
    path === '/admin'
  )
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

  const [currentView, setCurrentView] = useState<PlatformView>('landing')
  const [profileSubView, setProfileSubView] = useState<ProfileSubView | null>(null)
  const [visitedUsername, setVisitedUsername] = useState<string | undefined>(undefined)
  const [selectedAnimeId, setSelectedAnimeId] = useState<number | null>(null)
  const [selectedMangaId, setSelectedMangaId] = useState<number | null>(null)
  const [selectedStaffId, setSelectedStaffId] = useState<number | null>(null)
  const [catalogPage, setCatalogPage] = useState<number>(1)
  const [mangaPage, setMangaPage] = useState<number>(1)
  const [catalogSearchQuery, setCatalogSearchQuery] = useState('')
  const [mangaSearchQuery, setMangaSearchQuery] = useState('')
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
    setSelectedStaffId(null)
    navigate('/catalogo')
    setCurrentView('catalogo')
  }

  const handleGlobalMangaSearch = (query: string) => {
    setMangaSearchQuery(query)
    setSelectedMangaId(null)
    setSelectedStaffId(null)
    navigate('/mangas/1')
    setCurrentView('manga')
  }

  const handleSelectAnime = (malId: number) => {
    setSelectedAnimeId(malId)
    setSelectedStaffId(null)
    navigate(`/anime/${malId}`)
    setCurrentView('catalogo')
  }

  const handleSelectManga = (anilistId: number) => {
    setSelectedMangaId(anilistId)
    setSelectedAnimeId(null)
    setSelectedStaffId(null)
    navigate(`/manga/${anilistId}`)
    setCurrentView('manga')
  }

  const handleSelectStaff = (staffId: number) => {
    setSelectedStaffId(staffId)
    navigate(`/staff/${staffId}`)
  }

  // Redirigir si un usuario sin permisos intenta ver secciones privadas (Tablón, Mi Lista, Agenda, Perfil, Admin)
  useEffect(() => {
    if (loading) return
    if (!isAuthenticated && (currentView === 'tablon' || currentView === 'mi-lista' || currentView === 'agenda' || currentView === 'perfil' || currentView === 'ranking')) {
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
      if (path.startsWith('/staff/')) {
        const rawStaffId = Number(path.slice('/staff/'.length).trim())
        if (Number.isFinite(rawStaffId) && rawStaffId > 0) {
          setSelectedStaffId(rawStaffId)
          setVisitedUsername(undefined)
          return
        }
      }
      setSelectedStaffId(null)
      if (path.startsWith('/anime/')) {
        const rawId = Number(path.slice('/anime/'.length).trim())
        if (Number.isFinite(rawId) && rawId > 0) {
          setSelectedAnimeId(rawId)
          setSelectedMangaId(null)
          setVisitedUsername(undefined)
          setCurrentView('catalogo')
        }
      } else if (path.startsWith('/manga/')) {
        const rawId = Number(path.slice('/manga/'.length).trim())
        if (Number.isFinite(rawId) && rawId > 0) {
          setSelectedMangaId(rawId)
          setSelectedAnimeId(null)
          setVisitedUsername(undefined)
          setCurrentView('manga')
        }
      } else if (path === '/manga' || path === '/mangas') {
        setSelectedMangaId(null)
        setSelectedAnimeId(null)
        setVisitedUsername(undefined)
        setMangaPage(1)
        setCurrentView('manga')
        navigate('/mangas/1', { replace: true })
      } else if (/^\/mangas\/\d+$/.test(path)) {
        const pageStr = path.split('/').pop() || '1'
        const parsedPage = Math.max(1, parseInt(pageStr, 10) || 1)
        setSelectedMangaId(null)
        setSelectedAnimeId(null)
        setVisitedUsername(undefined)
        setMangaPage(parsedPage)
        setCurrentView('manga')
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
        setVisitedUsername(undefined)
        setCatalogPage(1)
        setCurrentView('catalogo')
        navigate('/catalogo/1', { replace: true })
      } else if (/^\/(?:catalogo|animes|top)\/\d+$/.test(path)) {
        const pageStr = path.split('/').pop() || '1'
        const parsedPage = Math.max(1, parseInt(pageStr, 10) || 1)
        setSelectedAnimeId(null)
        setVisitedUsername(undefined)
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
    if (selectedStaffId) {
      return (
        <section
          className="cat-root py-4 px-3 px-md-4"
          style={{ '--cat-acento': acento, '--ml-acento': acento } as CSSProperties}
        >
          <div className="container" style={{ maxWidth: '1240px' }}>
            <AnimeStaffView
              staffId={selectedStaffId}
              animeTitle="Animigos"
              onBack={() => {
                setSelectedStaffId(null)
                window.history.back()
              }}
              onSelectAnime={handleSelectAnime}
              onSelectManga={handleSelectManga}
            />
          </div>
        </section>
      )
    }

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
                          onClick={(e) => {
                            e.preventDefault()
                            navigate('/listas')
                            setCurrentView('sala')
                          }}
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
                          onClick={(e) => {
                            e.preventDefault()
                            navigate('/catalogo')
                            setCurrentView('catalogo')
                          }}
                          className="btn btn-outline-light btn-sm px-4 py-2 fw-semibold shadow-sm d-inline-flex align-items-center gap-2"
                        >
                          <Film size={15} />
                          <span>Ver Catálogo</span>
                        </a>
                        <a
                          href="/mangas"
                          onClick={(e) => {
                            e.preventDefault()
                            setSelectedMangaId(null)
                            navigate('/mangas')
                            setCurrentView('manga')
                          }}
                          className="btn btn-outline-light btn-sm px-4 py-2 fw-semibold shadow-sm d-inline-flex align-items-center gap-2"
                        >
                          <BookOpen size={15} />
                          <span>Explorar Manga</span>
                        </a>
                        <a
                          href="/recomendador"
                          onClick={(e) => {
                            e.preventDefault()
                            navigate('/recomendador')
                            setCurrentView('recomendador')
                          }}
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
        return (
          <div className="py-2">
            <AnimeCatalog
              initialAnimeId={selectedAnimeId}
              initialPage={catalogPage}
              initialSearch={catalogSearchQuery}
              initialYear={catalogInitialFilters.year}
              initialSeason={catalogInitialFilters.season}
              initialGenre={catalogInitialFilters.genre}
              initialOrdering={catalogInitialFilters.ordering}
            />
          </div>
        )
      case 'manga':
        return (
          <div className="py-2">
            <MangaCatalog
              initialMangaId={selectedMangaId}
              initialPage={mangaPage}
              initialSearch={mangaSearchQuery}
              onSelectAnime={handleSelectAnime}
            />
          </div>
        )
      case 'recomendador':
        return (
          <div className="py-2">
            <RecomendadorView />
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
        return <Calendario onOpenAnimeDetail={(malId) => handleSelectAnime(malId)} />
      case 'ranking':
        return <RankingView />
      case 'agenda':
        return (
          <div className="py-4">
            <AgendaView onOpenAnimeDetail={(malId) => handleSelectAnime(malId)} />
          </div>
        )
      case 'mi-lista':
        return (
          <MiLista
            visitedUsername={visitedUsername}
            onOpenAnimeDetail={(malId) => handleSelectAnime(malId)}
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
          if (v === 'landing') {
            navigate('/')
            setCurrentView('landing')
          } else if (v === 'manga') {
            setSelectedMangaId(null)
            navigate('/mangas')
            setCurrentView('manga')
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
          onSelectStaff={handleSelectStaff}
          onGlobalSearch={handleGlobalSearch}
          onGlobalMangaSearch={handleGlobalMangaSearch}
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
