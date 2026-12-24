import React, { useEffect, useState, useCallback } from 'react'
import { Copy, ExternalLink, Heart, Music2, Play, Plus, Search, Sparkles, Users } from 'lucide-react'
import {
    createMusicalTop,
    fetchCommunityMusicalTops,
    hasWatchedMusicalTop,
    markMusicalTopWatched,
    toggleMusicalTopLike,
    type UserMusicalTopItem,
} from '../../services/musicalTopApi'
import { useAuth } from '../../context/AuthContext'
import { navigate } from '../../utils/navigation'
import { MusicalTopShowOverlay, type MusicalTopShowPayload } from '../top-musical/MusicalTopShowOverlay'
import '../top-musical/top-musical.css'

export const PestanaRankingsMusicales: React.FC = () => {
    const { isAuthenticated } = useAuth()
    const [scope, setScope] = useState<'all' | 'friends'>('all')
    const [category, setCategory] = useState<'ALL' | 'OP' | 'ED' | 'MIX'>('ALL')
    const [query, setQuery] = useState('')
    const [tops, setTops] = useState<UserMusicalTopItem[]>([])
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState<string | null>(null)
    const [activeShow, setActiveShow] = useState<MusicalTopShowPayload | null>(null)
    const [watchedVersion, setWatchedVersion] = useState(0)
    const [toastMsg, setToastMsg] = useState<string | null>(null)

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

    const triggerToast = useCallback((msg: string) => {
        setToastMsg(msg)
        setTimeout(() => setToastMsg(null), 3000)
    }, [])

    const loadRankings = useCallback(async () => {
        setLoading(true)
        setError(null)
        try {
            const res = await fetchCommunityMusicalTops({
                scope: isAuthenticated ? scope : 'all',
                category,
                q: query,
            })
            setTops(res.results)
        } catch (err: any) {
            setError(err?.message || 'No se pudieron cargar los rankings musicales.')
        } finally {
            setLoading(false)
        }
    }, [scope, category, query, isAuthenticated])

    useEffect(() => {
        const timer = setTimeout(() => {
            loadRankings()
        }, 200)
        return () => clearTimeout(timer)
    }, [loadRankings])

    const handleLike = async (top: UserMusicalTopItem) => {
        if (!isAuthenticated) {
            ;(document.getElementById('loginDialog') as HTMLDialogElement | null)?.showModal()
            return
        }
        try {
            const updated = await toggleMusicalTopLike(top.id)
            setTops((prev) => prev.map((t) => (t.id === updated.id ? updated : t)))
        } catch (err: any) {
            triggerToast(err?.message || 'Error al dar me gusta')
        }
    }

    const handleClone = async (top: UserMusicalTopItem) => {
        if (!isAuthenticated) {
            ;(document.getElementById('loginDialog') as HTMLDialogElement | null)?.showModal()
            return
        }
        try {
            await createMusicalTop({
                title: `${top.title} (Copia)`,
                description: top.description,
                category: top.category,
                fade_seconds: top.fade_seconds,
                is_public: false,
                items: top.items,
            })
            triggerToast(`Clonado "${top.title}" en Mi Top Musical`)
        } catch (err: any) {
            triggerToast(err?.message || 'No se pudo clonar el Top')
        }
    }

    return (
        <div className="ml-panel">
            {/* Cabecera y filtros de Rankings Musicales */}
            <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
                <div
                    className="ml-chips"
                    role="group"
                    aria-label="Filtrar rankings musicales"
                    style={{ flexWrap: 'wrap', overflowX: 'visible' }}
                >
                    <button
                        type="button"
                        className="ml-chip"
                        aria-pressed={scope === 'all'}
                        onClick={() => setScope('all')}
                    >
                        Todos
                    </button>
                    {isAuthenticated && (
                        <button
                            type="button"
                            className="ml-chip"
                            aria-pressed={scope === 'friends'}
                            onClick={() => setScope('friends')}
                        >
                            <Users size={13} style={{ marginRight: 4 }} /> Solo amigos
                        </button>
                    )}
                    {(['ALL', 'OP', 'ED', 'MIX'] as const).map((cat) => (
                        <button
                            key={cat}
                            type="button"
                            className="ml-chip"
                            aria-pressed={category === cat}
                            onClick={() => setCategory(cat)}
                        >
                            {cat === 'ALL'
                                ? 'Todas las categorías'
                                : cat === 'OP'
                                ? 'Openings'
                                : cat === 'ED'
                                ? 'Endings'
                                : 'Mixtos'}
                        </button>
                    ))}
                </div>

                <button
                    type="button"
                    className="tm-btn tm-btn-accent"
                    onClick={() => navigate('/top-musical')}
                >
                    <Plus size={14} /> Crear mi Top Musical
                </button>
            </div>

            <div className="mb-3" style={{ position: 'relative' }}>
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
                    placeholder="Buscar rankings musicales por título o @usuario..."
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                />
            </div>

            {loading ? (
                <div className="tb-esqueleto tb-esqueleto-post" aria-label="Cargando rankings musicales" />
            ) : error ? (
                <p className="ml-vacio">{error}</p>
            ) : tops.length === 0 ? (
                <div className="tm-card text-center py-5">
                    <Music2 size={36} className="mb-2" style={{ color: 'var(--theme-acento, #ff4d7d)' }} />
                    <div style={{ fontWeight: 700, marginBottom: '0.35rem' }}>
                        {scope === 'friends'
                            ? 'Tus amigos aún no han publicado Rankings Musicales.'
                            : 'Aún no hay Rankings Musicales públicos con este filtro.'}
                    </div>
                    <p style={{ fontSize: '0.84rem', color: '#9a9ab0', marginBottom: '1rem' }}>
                        ¡Sé el primero en crear tu Top de Openings o Endings y compartirlo con la comunidad!
                    </p>
                    <button
                        type="button"
                        className="tm-btn tm-btn-accent"
                        onClick={() => navigate('/top-musical')}
                    >
                        <Plus size={14} /> Ir a Mi Top Musical
                    </button>
                </div>
            ) : (
                <div className="tm-tops-grid" data-watched-v={watchedVersion}>
                    {tops.map((top) => {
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
                                            <span
                                                className="tm-top-vis-pill"
                                                style={{ cursor: 'pointer' }}
                                                onClick={() => navigate(`/perfil/${top.author.username}`)}
                                            >
                                                @{top.author.username}
                                            </span>
                                        </div>
                                        <button
                                            type="button"
                                            className="tm-btn"
                                            style={{ padding: '0.28rem 0.58rem', flexShrink: 0, fontSize: '0.76rem' }}
                                            onClick={() => handleLike(top)}
                                            title="Me gusta"
                                        >
                                            <Heart
                                                size={13}
                                                fill={top.liked_by_me ? '#ff4d7d' : 'none'}
                                                color={top.liked_by_me ? '#ff4d7d' : 'currentColor'}
                                            />{' '}
                                            {top.likes_count}
                                        </button>
                                    </div>

                                    <h3
                                        className="tm-top-title"
                                        onClick={() => navigate(`/top-musical/ver/${top.share_slug}`)}
                                    >
                                        {top.title}
                                    </h3>

                                    {top.description && <p className="tm-top-desc">{top.description}</p>}

                                    {!isRevealed ? (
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
                                </div>

                                <div className="tm-top-footer">
                                    <div className="tm-top-metrics">
                                        <span>
                                            <Music2 size={12} /> {top.items_count} temas
                                        </span>
                                        <span>·</span>
                                        <span>👁 {top.views_count}</span>
                                    </div>
                                    <div className="tm-top-actions">
                                        <button
                                            type="button"
                                            className="tm-btn tm-btn-accent tm-top-play-btn"
                                            onClick={() => openTopInShow(top)}
                                        >
                                            <Play size={14} /> {isRevealed ? 'Ver Show' : 'Reproducir Show'}
                                        </button>
                                        <button
                                            type="button"
                                            className="tm-btn tm-top-icon-btn"
                                            onClick={() => navigate(`/top-musical/ver/${top.share_slug}`)}
                                            title="Ver ranking completo"
                                        >
                                            <ExternalLink size={14} />
                                        </button>
                                        {isAuthenticated && (
                                            <button
                                                type="button"
                                                className="tm-btn tm-top-icon-btn"
                                                onClick={() => handleClone(top)}
                                                title="Clonar a Mis Tops"
                                            >
                                                <Copy size={14} />
                                            </button>
                                        )}
                                    </div>
                                </div>
                            </div>
                        )
                    })}
                </div>
            )}

            <MusicalTopShowOverlay show={activeShow} onClose={() => setActiveShow(null)} />
            {toastMsg && <div className="tm-toast">{toastMsg}</div>}
        </div>
    )
}
