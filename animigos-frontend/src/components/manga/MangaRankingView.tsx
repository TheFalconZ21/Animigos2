import React, { useEffect, useMemo, useState } from 'react'
import { Globe, Loader2, Search, Users } from 'lucide-react'
import { fetchMangaRanking, type MangaRankingResponse } from '../../services/mangaApi'
import { getUserTier } from '../../utils/userTiers'
import { resolveMediaUrl } from '../../utils/mediaUrl'
import { navigate } from '../../utils/navigation'
import { NormalDistributionChart } from '../ranking/NormalDistributionChart'
import { useThemeAccent } from '../../hooks/useThemeAccent'
import '../ranking/ranking.css'

interface MangaRankingViewProps {
    mode?: 'manga' | 'novel'
}

export const MangaRankingView: React.FC<MangaRankingViewProps> = ({ mode = 'manga' }) => {
    const isNovel = mode === 'novel'
    const { acento } = useThemeAccent()
    const [scope, setScope] = useState<'global' | 'friends'>('global')
    const [searchQuery, setSearchQuery] = useState('')
    const [data, setData] = useState<MangaRankingResponse | null>(null)
    const [loading, setLoading] = useState(true)

    useEffect(() => {
        let active = true
        setLoading(true)
        fetchMangaRanking(scope, mode)
            .then((res) => {
                if (active) setData(res)
            })
            .catch((err) => console.error(err))
            .finally(() => {
                if (active) setLoading(false)
            })
        return () => {
            active = false
        }
    }, [scope, mode])

    const filteredLeaderboard = useMemo(() => {
        const list = data?.leaderboard || []
        const q = searchQuery.trim().toLowerCase()
        if (!q) return list
        return list.filter(
            (u) =>
                u.display_name.toLowerCase().includes(q) ||
                u.username.toLowerCase().includes(q)
        )
    }, [data?.leaderboard, searchQuery])

    const topThree = useMemo(() => {
        if (searchQuery.trim() || !data?.leaderboard || data.leaderboard.length < 3) return []
        return data.leaderboard.slice(0, 3)
    }, [data?.leaderboard, searchQuery])

    return (
        <div
            className="ranking-page"
            style={{ '--theme-acento': acento, '--rk-accent': acento } as React.CSSProperties}
        >
            {/* Encabezado idéntico a RankingView */}
            <header className="ranking-header">
                <div>
                    <div className="ranking-eyebrow">CLASIFICACIÓN DE LA COMUNIDAD</div>
                    <h1 className="ranking-title">
                        {isNovel ? 'Ranking de Novelas Ligeras' : 'Ranking de Manga & Manhwa'}
                    </h1>
                    <p className="ranking-subtitle">
                        {isNovel
                            ? 'Usuarios ordenados según los capítulos y volúmenes de novelas ligeras leídos en su lista.'
                            : 'Usuarios ordenados según los capítulos totales de manga, manhwa y manhua leídos en su lista.'}
                    </p>
                </div>

                <div className="ranking-controls">
                    <div className="ranking-scope-tabs" role="tablist" aria-label="Filtro de ranking">
                        <button
                            type="button"
                            role="tab"
                            aria-selected={scope === 'global'}
                            onClick={() => setScope('global')}
                            className={`ranking-scope-btn ${scope === 'global' ? 'is-active' : ''}`}
                        >
                            <Globe size={14} />
                            <span>Global</span>
                        </button>
                        <button
                            type="button"
                            role="tab"
                            aria-selected={scope === 'friends'}
                            onClick={() => setScope('friends')}
                            className={`ranking-scope-btn ${scope === 'friends' ? 'is-active' : ''}`}
                        >
                            <Users size={14} />
                            <span>Solo Amigos</span>
                        </button>
                    </div>

                    <div className="ranking-search-wrap">
                        <Search size={14} className="ranking-search-icon" />
                        <input
                            type="search"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            placeholder="Buscar usuario..."
                            className="ranking-search-input"
                        />
                    </div>
                </div>
            </header>

            {loading && (
                <div className="d-flex align-items-center justify-content-center gap-2 py-5 text-secondary">
                    <Loader2 size={18} className="spin" />
                    <span>Calculando ranking de lectura...</span>
                </div>
            )}

            {data && !loading && (
                <>
                    {/* Panorama interactivo de lectura (mismo gráfico amigable que RankingView) */}
                    {(() => {
                        const sortedVals = [...data.leaderboard]
                            .map((u) => u.total_chapters)
                            .sort((a, b) => a - b)
                        const midIdx = Math.floor(sortedVals.length / 2)
                        const medianCh =
                            sortedVals.length === 0
                                ? 0
                                : sortedVals.length % 2 === 1
                                  ? sortedVals[midIdx]
                                  : Math.round((sortedVals[midIdx - 1] + sortedVals[midIdx]) / 2)
                        const maxCh = sortedVals.length > 0 ? sortedVals[sortedVals.length - 1] : 0

                        return (
                            <NormalDistributionChart
                                distribution={{
                                    total_users: data.total_users,
                                    mean_hours: data.mean_chapters,
                                    std_dev_hours: data.std_chapters,
                                    median_hours: medianCh,
                                    min_hours: sortedVals[0] ?? 0,
                                    max_hours: maxCh,
                                }}
                                currentUser={
                                    data.my_rank
                                        ? {
                                              rank: data.my_rank.rank,
                                              total_hours: data.my_rank.total_chapters,
                                              total_episodes: data.my_rank.total_chapters,
                                              animes_completed: data.my_rank.total_mangas,
                                              percentile: data.my_percentile,
                                              top_percent: Math.max(1, Math.round(100 - data.my_percentile + 1)),
                                              z_score:
                                                  data.std_chapters > 0
                                                      ? Number(
                                                            (
                                                                (data.my_rank.total_chapters - data.mean_chapters) /
                                                                data.std_chapters
                                                            ).toFixed(2)
                                                        )
                                                      : 0,
                                          }
                                        : null
                                }
                                scopeLabel={scope === 'friends' ? 'Tus Amigos' : 'Global'}
                                isFriendsScope={scope === 'friends'}
                                unitLabel="caps"
                                hoursPerUnit={isNovel ? 0.2 : 0.1}
                                accentColor={acento}
                                users={data.leaderboard.map((u) => ({
                                    user_id: u.user_id,
                                    rank: u.rank,
                                    username: u.username,
                                    display_name: u.display_name,
                                    avatar_url: u.avatar_url,
                                    value: u.total_chapters,
                                    tierHours: u.estimated_hours,
                                    is_friend: scope === 'friends' && !u.is_me,
                                    is_current_user: u.is_me,
                                }))}
                            />
                        )
                    })()}

                    {/* Podio Top 3 idéntico a RankingView */}
                    {topThree.length === 3 && (
                        <section className="ranking-podium" aria-label="Podio Top 3">
                            {topThree.map((u) => {
                                const tier = getUserTier(u.estimated_hours)
                                const medal = u.rank === 1 ? '🥇 #1' : u.rank === 2 ? '🥈 #2' : '🥉 #3'
                                return (
                                    <div
                                        key={u.user_id}
                                        onClick={() => navigate(`/perfil/${encodeURIComponent(u.username)}`)}
                                        className={`ranking-podium-card is-rank-${u.rank}`}
                                        role="button"
                                        tabIndex={0}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter' || e.key === ' ') {
                                                e.preventDefault()
                                                navigate(`/perfil/${encodeURIComponent(u.username)}`)
                                            }
                                        }}
                                    >
                                        <span className="ranking-podium-medal" style={{ color: tier.color }}>
                                            {medal}
                                        </span>
                                        <img
                                            src={resolveMediaUrl(u.avatar_url)}
                                            alt={u.display_name}
                                            className="ranking-podium-avatar"
                                        />
                                        <div>
                                            <div className="fw-bold text-white" style={{ fontSize: '0.95rem' }}>
                                                {u.display_name}
                                            </div>
                                            <div className="small text-secondary" style={{ fontSize: '0.75rem' }}>
                                                @{u.username}
                                            </div>
                                        </div>
                                        <span
                                            className="ranking-tier-pill"
                                            style={{
                                                background: tier.bg,
                                                borderColor: tier.border,
                                                color: tier.color,
                                                boxShadow: tier.glow,
                                            }}
                                        >
                                            {tier.name} {tier.emoji}
                                        </span>
                                        <div className="fw-bold text-white" style={{ fontSize: '1.05rem' }}>
                                            {u.total_chapters.toLocaleString()} caps
                                            <span className="small text-secondary fw-normal ms-1.5">
                                                ({u.estimated_hours} h)
                                            </span>
                                        </div>
                                    </div>
                                )
                            })}
                        </section>
                    )}

                    {/* Tabla completa idéntica a RankingView */}
                    <section className="ranking-table-card">
                        <div className="ranking-list-row ranking-list-head">
                            <span>#</span>
                            <span>Usuario</span>
                            <span className="ranking-col-tier">Rango (Tier)</span>
                            <span className="ranking-hours-cell">Capítulos</span>
                            <span className="ranking-eps-cell ranking-col-eps">Obras</span>
                        </div>

                        {filteredLeaderboard.length === 0 ? (
                            <div className="p-4 text-center text-secondary small">
                                {scope === 'friends'
                                    ? 'Aún no tienes amigos agregados o ninguno coincide con tu búsqueda.'
                                    : 'No se encontraron usuarios con esa búsqueda.'}
                            </div>
                        ) : (
                            filteredLeaderboard.map((u) => {
                                const tier = getUserTier(u.estimated_hours)
                                return (
                                    <div
                                        key={u.user_id}
                                        onClick={() => navigate(`/perfil/${encodeURIComponent(u.username)}`)}
                                        className={`ranking-list-row ${u.is_me ? 'is-me' : ''}`}
                                        role="button"
                                        tabIndex={0}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter' || e.key === ' ') {
                                                e.preventDefault()
                                                navigate(`/perfil/${encodeURIComponent(u.username)}`)
                                            }
                                        }}
                                    >
                                        <span className="ranking-pos">#{u.rank}</span>

                                        <div className="ranking-user-cell">
                                            <img
                                                src={resolveMediaUrl(u.avatar_url)}
                                                alt={u.display_name}
                                                className="ranking-avatar"
                                            />
                                            <div className="ranking-user-meta">
                                                <span className="ranking-user-name">
                                                    <span>{u.display_name}</span>
                                                    {u.is_me && (
                                                        <span
                                                            className="badge rounded-pill"
                                                            style={{
                                                                background: isNovel ? '#f59e0b' : '#10b981',
                                                                color: '#080808',
                                                                fontSize: '0.62rem',
                                                                fontWeight: 700,
                                                            }}
                                                        >
                                                            TÚ
                                                        </span>
                                                    )}
                                                </span>
                                                <span className="ranking-user-handle">@{u.username}</span>
                                            </div>
                                        </div>

                                        <div className="ranking-col-tier">
                                            <span
                                                className="ranking-tier-pill"
                                                style={{
                                                    background: tier.bg,
                                                    borderColor: tier.border,
                                                    color: tier.color,
                                                }}
                                            >
                                                {tier.name} {tier.emoji}
                                            </span>
                                        </div>

                                        <span className="ranking-hours-cell">
                                            {u.total_chapters.toLocaleString()} caps
                                        </span>

                                        <span className="ranking-eps-cell ranking-col-eps">
                                            {u.total_mangas}
                                        </span>
                                    </div>
                                )
                            })
                        )}
                    </section>
                </>
            )}
        </div>
    )
}
