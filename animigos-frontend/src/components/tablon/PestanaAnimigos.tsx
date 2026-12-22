import { useEffect, useState } from 'react'
import { Check, Clock, Plus, RefreshCw, Star, Users, X } from 'lucide-react'
import { fetchAnimigosWeekly, type AnimigoFriendActivity, type AnimigosWeeklyAnime } from '../../services/feedApi'
import { alFallarPoster } from '../mi-lista/mi-lista-data'
import { navigate } from '../../utils/navigation'

interface PestanaAnimigosProps {
    isAuthenticated: boolean
    enMiLista: (malId: number) => boolean
    onGuardarAnime: (malId: number) => void
    onAbrirLogin: () => void
}

const STATUS_LABEL: Record<string, string> = {
    viendo: 'Viendo',
    visto: 'Visto',
    pendiente: 'Pendiente',
    dropeado: 'Dropeado',
    esperando: 'Esperando',
}

const DEFAULT_AVATAR = '/media/avatars/crunchyroll_classic_collection/classic-hime-avatar-1.webp'

export function PestanaAnimigos({
    isAuthenticated,
    enMiLista,
    onGuardarAnime,
    onAbrirLogin,
}: PestanaAnimigosProps) {
    const [items, setItems] = useState<AnimigosWeeklyAnime[]>([])
    const [friendsCount, setFriendsCount] = useState(0)
    const [loading, setLoading] = useState(true)
    const [refreshing, setRefreshing] = useState(false)
    const [modalAnime, setModalAnime] = useState<AnimigosWeeklyAnime | null>(null)

    const loadData = async (isRefresh = false) => {
        if (!isAuthenticated) {
            setItems([])
            setFriendsCount(0)
            setLoading(false)
            return
        }
        if (isRefresh) setRefreshing(true)
        else setLoading(true)
        try {
            const res = await fetchAnimigosWeekly()
            setItems(res.items)
            setFriendsCount(res.friends_count)
        } finally {
            setLoading(false)
            setRefreshing(false)
        }
    }

    useEffect(() => {
        loadData(false)
    }, [isAuthenticated])

    if (!isAuthenticated) {
        return (
            <div className="ml-panel">
                <div className="ml-vacio">
                    <div className="ml-kaomoji">( •̀ ω •́ )✧</div>
                    <p className="mb-3">
                        Inicia sesión para ver qué animes están actualizando tus amigos esta semana.
                    </p>
                    <button type="button" className="ml-btn ml-btn-acento" onClick={onAbrirLogin}>
                        Iniciar sesión
                    </button>
                </div>
            </div>
        )
    }

    return (
        <div className="ml-panel">
            <div className="tb-animigos-head">
                <div>
                    <h2 className="h6 text-white fw-bold mb-1 d-flex align-items-center gap-2">
                        <Users size={16} style={{ color: 'var(--ml-acento, #e8508f)' }} />
                        Animigos · Última semana
                    </h2>
                    <p className="small text-secondary mb-0">
                        Animes actualizados recientemente por tus amigos, ordenados de mayor a menor actividad.
                    </p>
                </div>
                <button
                    type="button"
                    className="ml-btn ml-btn-sm"
                    disabled={refreshing || loading}
                    onClick={() => loadData(true)}
                    title="Actualizar actividad de amigos"
                >
                    <RefreshCw size={13} className={refreshing ? 'spin' : ''} /> Actualizar
                </button>
            </div>

            {loading ? (
                <div className="d-flex flex-column gap-2">
                    <div className="tb-esqueleto tb-esqueleto-post" />
                    <div className="tb-esqueleto tb-esqueleto-post" />
                </div>
            ) : items.length === 0 ? (
                <div className="ml-vacio">
                    <div className="ml-kaomoji">( ´ ▽ ` )ﾉ</div>
                    {friendsCount === 0
                        ? 'Aún no tienes amigos agregados. Agrega a tus amigos para ver qué animes están viendo esta semana.'
                        : 'Ninguno de tus amigos ha actualizado animes en los últimos 7 días.'}
                </div>
            ) : (
                <div className="tb-animigos-list">
                    {items.map((anime, idx) => {
                        const yaEnLista = enMiLista(anime.mal_id)
                        const visibleFriends = anime.friends.slice(0, 5)
                        const extraFriends = Math.max(0, anime.friends.length - visibleFriends.length)

                        return (
                            <article key={anime.mal_id} className="tb-animigos-row">
                                {/* Halo de tonos del propio póster con efecto de llamas sutiles en la transición */}
                                {anime.image_url && (
                                    <div className="tb-animigos-aura" aria-hidden="true">
                                        <img
                                            src={anime.image_url}
                                            alt=""
                                            className="tb-animigos-aura-base"
                                            loading="lazy"
                                        />
                                        <img
                                            src={anime.image_url}
                                            alt=""
                                            className="tb-animigos-aura-flame tb-animigos-aura-flame-a"
                                            loading="lazy"
                                        />
                                        <img
                                            src={anime.image_url}
                                            alt=""
                                            className="tb-animigos-aura-flame tb-animigos-aura-flame-b"
                                            loading="lazy"
                                        />
                                    </div>
                                )}

                                <div className="tb-animigos-poster-col">
                                    <span className={`tb-animigos-rank ${idx < 3 ? 'is-top' : ''}`}>
                                        #{idx + 1}
                                    </span>
                                    <img
                                        src={anime.image_url}
                                        alt={anime.title}
                                        className="tb-animigos-poster"
                                        loading="lazy"
                                        onError={alFallarPoster}
                                        onClick={() => navigate(`/anime/${anime.mal_id}`)}
                                    />
                                </div>

                                <div className="tb-animigos-info">
                                    <div className="tb-animigos-title-row">
                                        <button
                                            type="button"
                                            className="tb-animigos-title"
                                            onClick={() => navigate(`/anime/${anime.mal_id}`)}
                                        >
                                            {anime.title}
                                        </button>

                                        <button
                                            type="button"
                                            className={`tb-animigos-add-btn ${yaEnLista ? 'is-added' : ''}`}
                                            disabled={yaEnLista}
                                            onClick={() => onGuardarAnime(anime.mal_id)}
                                            title={yaEnLista ? 'Ya está en tu lista' : 'Agregar a Mi Lista'}
                                            aria-label={yaEnLista ? 'Ya está en tu lista' : 'Agregar a Mi Lista'}
                                        >
                                            {yaEnLista ? <Check size={18} /> : <Plus size={20} />}
                                        </button>
                                    </div>

                                    <div className="tb-animigos-meta">
                                        <span>{anime.type}</span>
                                        {anime.season_year && <span>· {anime.season_year}</span>}
                                        {anime.score && (
                                            <span className="tb-animigos-score">
                                                <Star size={12} fill="currentColor" /> {anime.score.toFixed(1)}
                                            </span>
                                        )}
                                        <span className="d-inline-flex align-items-center gap-1">
                                            · <Clock size={12} /> {anime.latest_relative}
                                        </span>
                                    </div>

                                    {anime.synopsis && (
                                        <p className="tb-animigos-synopsis">{anime.synopsis}</p>
                                    )}

                                    {/* Iconos de amigos integrados directamente en la card */}
                                    <div className="tb-animigos-friends-bar">
                                        <span className="tb-animigos-seen-label">Está siendo visto por:</span>
                                        <button
                                            type="button"
                                            className="tb-animigos-friends-group"
                                            onClick={() => setModalAnime(anime)}
                                            title="Ver detalle de qué amigos actualizaron este anime"
                                        >
                                            <div className="tb-animigos-avatars">
                                                {visibleFriends.map((fr: AnimigoFriendActivity) => (
                                                    <img
                                                        key={fr.user_id}
                                                        src={fr.avatar_url || DEFAULT_AVATAR}
                                                        alt={fr.display_name}
                                                        className="tb-animigos-avatar"
                                                        title={`${fr.display_name}: ${STATUS_LABEL[fr.status] || fr.status}${fr.episodes_watched ? ` · Cap ${fr.episodes_watched}` : ''}${fr.score ? ` · ★ ${fr.score}/10` : ''}`}
                                                    />
                                                ))}
                                                {extraFriends > 0 && (
                                                    <span className="tb-animigos-more">+{extraFriends}</span>
                                                )}
                                            </div>
                                        </button>
                                    </div>
                                </div>
                            </article>
                        )
                    })}
                </div>
            )}

            {/* Modal rápido al hacer clic en los iconos de amigos */}
            {modalAnime && (
                <div className="tb-animigos-modal-backdrop" onClick={() => setModalAnime(null)}>
                    <div className="tb-animigos-modal" onClick={(e) => e.stopPropagation()}>
                        <div className="d-flex align-items-center justify-content-between gap-2 mb-3">
                            <div style={{ minWidth: 0 }}>
                                <span className="ml-eyebrow mb-0">ACTUALIZADO ESTA SEMANA</span>
                                <h3 className="h6 text-white fw-bold mb-0 text-truncate">{modalAnime.title}</h3>
                            </div>
                            <button
                                type="button"
                                className="btn btn-link p-0 text-secondary"
                                onClick={() => setModalAnime(null)}
                            >
                                <X size={18} />
                            </button>
                        </div>

                        <div className="d-flex flex-column gap-2" style={{ maxHeight: 340, overflowY: 'auto' }}>
                            {modalAnime.friends.map((fr) => (
                                <button
                                    key={fr.user_id}
                                    type="button"
                                    className="tb-animigos-friend-row"
                                    onClick={() => {
                                        setModalAnime(null)
                                        navigate(`/u/${encodeURIComponent(fr.username)}`)
                                    }}
                                >
                                    <img
                                        src={fr.avatar_url || DEFAULT_AVATAR}
                                        alt={fr.display_name}
                                        className="tb-animigos-friend-img"
                                    />
                                    <div className="flex-grow-1 text-start" style={{ minWidth: 0 }}>
                                        <div className="fw-bold text-white small text-truncate">{fr.display_name}</div>
                                        <div className="small text-secondary" style={{ fontSize: '0.72rem' }}>
                                            {STATUS_LABEL[fr.status] || fr.status}
                                            {fr.episodes_watched > 0 ? ` · Cap ${fr.episodes_watched}` : ''}
                                            {' · '}
                                            {fr.updated_relative}
                                        </div>
                                    </div>
                                    {fr.score ? (
                                        <span className="tb-animigos-score-pill">
                                            <Star size={11} fill="currentColor" /> {fr.score}/10
                                        </span>
                                    ) : (
                                        <span className="small text-secondary" style={{ fontSize: '0.72rem' }}>Sin nota</span>
                                    )}
                                </button>
                            ))}
                        </div>
                    </div>
                </div>
            )}
        </div>
    )
}
