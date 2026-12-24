import React, { useEffect, useState, useCallback } from 'react'
import { Copy, ExternalLink, Heart, Music2, Play, Plus, Search, Users } from 'lucide-react'
import {
    createMusicalTop,
    fetchCommunityMusicalTops,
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
    const [toastMsg, setToastMsg] = useState<string | null>(null)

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
                <div className="tm-tops-grid">
                    {tops.map((top) => (
                        <div key={top.id} className="tm-card tm-top-card">
                            <div>
                                <div className="d-flex justify-content-between align-items-start gap-2 mb-2">
                                    <div style={{ minWidth: 0 }}>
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
                                        <h3
                                            style={{
                                                fontSize: '1.04rem',
                                                fontWeight: 800,
                                                margin: '0.35rem 0 0.15rem',
                                                cursor: 'pointer',
                                            }}
                                            onClick={() => navigate(`/top-musical/ver/${top.share_slug}`)}
                                        >
                                            {top.title}
                                        </h3>
                                        <div style={{ fontSize: '0.78rem', color: '#9a9ab0' }}>
                                            por{' '}
                                            <strong
                                                style={{ color: '#e4e4f4', cursor: 'pointer' }}
                                                onClick={() => navigate(`/perfil/${top.author.username}`)}
                                            >
                                                @{top.author.username}
                                            </strong>{' '}
                                            · {top.items_count} temas · 👁 {top.views_count}
                                        </div>
                                    </div>
                                    <button
                                        type="button"
                                        className="tm-btn"
                                        style={{ padding: '0.35rem 0.6rem', flexShrink: 0 }}
                                        onClick={() => handleLike(top)}
                                        title="Me gusta"
                                    >
                                        <Heart
                                            size={14}
                                            fill={top.liked_by_me ? '#ff4d7d' : 'none'}
                                            color={top.liked_by_me ? '#ff4d7d' : 'currentColor'}
                                        />{' '}
                                        {top.likes_count}
                                    </button>
                                </div>

                                {top.description && (
                                    <p style={{ fontSize: '0.8rem', color: '#b4b4ca', marginBottom: '0.6rem' }}>
                                        {top.description}
                                    </p>
                                )}

                                <div className="d-flex flex-column gap-1 my-2">
                                    {top.items.slice(0, 3).map((it, i) => (
                                        <div
                                            key={i}
                                            style={{
                                                display: 'flex',
                                                alignItems: 'center',
                                                gap: '0.5rem',
                                                fontSize: '0.82rem',
                                                color: '#d8d8ea',
                                            }}
                                        >
                                            <span
                                                style={{
                                                    fontWeight: 800,
                                                    color: 'var(--theme-acento, #ff4d7d)',
                                                    minWidth: 24,
                                                }}
                                            >
                                                #{i + 1}
                                            </span>
                                            {it.anime_image && (
                                                <img
                                                    src={it.anime_image}
                                                    alt=""
                                                    style={{
                                                        width: 24,
                                                        height: 32,
                                                        objectFit: 'cover',
                                                        borderRadius: 4,
                                                    }}
                                                />
                                            )}
                                            <span
                                                style={{
                                                    whiteSpace: 'nowrap',
                                                    overflow: 'hidden',
                                                    textOverflow: 'ellipsis',
                                                }}
                                            >
                                                {it.song_title}{' '}
                                                <span style={{ color: '#8f8fa8' }}>({it.anime_title})</span>
                                            </span>
                                        </div>
                                    ))}
                                    {top.items.length > 3 && (
                                        <div style={{ fontSize: '0.75rem', color: '#8f8fa8', paddingLeft: '1.9rem' }}>
                                            +{top.items.length - 3} temas más en el ranking
                                        </div>
                                    )}
                                </div>
                            </div>

                            <div
                                className="d-flex flex-wrap gap-2 mt-3 pt-2"
                                style={{ borderTop: '1px solid rgba(255,255,255,0.07)' }}
                            >
                                <button
                                    type="button"
                                    className="tm-btn tm-btn-accent"
                                    style={{ flex: 1, justifyContent: 'center' }}
                                    onClick={() =>
                                        setActiveShow({
                                            topId: top.id,
                                            title: top.title,
                                            items: top.items,
                                            fadeSeconds: top.fade_seconds,
                                            renderStatus: top.render_status,
                                            renderedVideoUrl: top.render_video_url,
                                        })
                                    }
                                >
                                    <Play size={14} /> Reproducir Show
                                </button>
                                <button
                                    type="button"
                                    className="tm-btn"
                                    onClick={() => navigate(`/top-musical/ver/${top.share_slug}`)}
                                    title="Ver ranking completo"
                                >
                                    <ExternalLink size={14} />
                                </button>
                                {isAuthenticated && (
                                    <button
                                        type="button"
                                        className="tm-btn"
                                        onClick={() => handleClone(top)}
                                        title="Clonar a Mis Tops"
                                    >
                                        <Copy size={14} />
                                    </button>
                                )}
                            </div>
                        </div>
                    ))}
                </div>
            )}

            <MusicalTopShowOverlay show={activeShow} onClose={() => setActiveShow(null)} />
            {toastMsg && <div className="tm-toast">{toastMsg}</div>}
        </div>
    )
}
