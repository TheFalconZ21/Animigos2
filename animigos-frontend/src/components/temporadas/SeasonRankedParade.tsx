import React, { useEffect, useMemo, useState } from 'react'
import { Star } from 'lucide-react'
import { fetchCatalogAnimes, type ApiAnimeData } from '../../services/catalogApi'

interface SeasonRankedParadeProps {
    year: number
    season?: string | null
    accentColor?: string
    onOpenAnimeDetail?: (malId: number) => void
}

interface ShootingStarPoster {
    mal_id: number
    title: string
    image_url: string
    score: number
    rankIndex: number
    tier: 'large' | 'medium' | 'small'
    topPx: number
    delaySec: number
}

const FALLBACK_POSTER =
    'https://images.unsplash.com/photo-1534447677768-be436bb09401?w=400&q=80'

const VERTICAL_OFFSETS_PX = [
    22, 134, 58, 166, 30,
    118, 178, 42, 146, 82,
    24, 156, 94, 182, 50,
    136, 34, 172, 70, 124,
]

// Velocidad uniforme compartida por todos los posters (misma duración = misma velocidad)
const UNIFORM_DURATION_SEC = 48

export const SeasonRankedParade: React.FC<SeasonRankedParadeProps> = ({
    year,
    season,
    accentColor,
    onOpenAnimeDetail,
}) => {
    const [animes, setAnimes] = useState<ApiAnimeData[]>([])

    useEffect(() => {
        let active = true
        fetchCatalogAnimes({
            year,
            season: season ? season.toLowerCase() : undefined,
            ordering: '-score',
            page_size: 16,
        })
            .then((res) => {
                if (!active) return
                const list = Array.isArray(res.results) ? res.results : []
                const sorted = [...list].sort((a, b) => {
                    const sa = Number(a.score || 0)
                    const sb = Number(b.score || 0)
                    if (sb !== sa) return sb - sa
                    return Number(b.scored_by || 0) - Number(a.scored_by || 0)
                })
                setAnimes(sorted.slice(0, 16))
            })
            .catch(() => {
                if (active) setAnimes([])
            })

        return () => {
            active = false
        }
    }, [year, season])

    const stars = useMemo<ShootingStarPoster[]>(() => {
        if (!animes.length) return []

        const large: Omit<ShootingStarPoster, 'topPx' | 'delaySec'>[] = []
        const medium: Omit<ShootingStarPoster, 'topPx' | 'delaySec'>[] = []
        const small: Omit<ShootingStarPoster, 'topPx' | 'delaySec'>[] = []

        animes.forEach((a, idx) => {
            const rankIndex = idx + 1
            const tier: 'large' | 'medium' | 'small' =
                idx < 4 ? 'large' : idx < 10 ? 'medium' : 'small'
            const item = {
                mal_id: a.mal_id,
                title: a.title_english || a.title,
                image_url: a.image_url || FALLBACK_POSTER,
                score: Number(a.score || 0),
                rankIndex,
                tier,
            }
            if (tier === 'large') large.push(item)
            else if (tier === 'medium') medium.push(item)
            else small.push(item)
        })

        const interleaved: Omit<ShootingStarPoster, 'topPx' | 'delaySec'>[] = []
        const maxLen = Math.max(large.length, medium.length, small.length)
        for (let i = 0; i < maxLen; i++) {
            if (large[i]) interleaved.push(large[i])
            if (medium[i]) interleaved.push(medium[i])
            if (small[i]) interleaved.push(small[i])
        }

        const total = interleaved.length
        return interleaved.map((item, idx) => {
            const rawTop = VERTICAL_OFFSETS_PX[idx % VERTICAL_OFFSETS_PX.length]
            const maxTop = item.tier === 'large' ? 114 : item.tier === 'medium' ? 150 : 184
            const topPx = Math.min(rawTop, maxTop)
            // Espaciado temporal perfectamente uniforme: misma velocidad + igual separación = cero choques
            const delaySec = -((idx / Math.max(1, total)) * UNIFORM_DURATION_SEC)

            return {
                ...item,
                topPx,
                delaySec,
            }
        })
    }, [animes])

    if (stars.length === 0) return null

    return (
        <div
            className="temp-starfall-backdrop"
            aria-hidden="true"
            style={
                accentColor
                    ? ({ '--parade-accent': accentColor } as React.CSSProperties)
                    : undefined
            }
        >
            {stars.map((item) => (
                <button
                    key={`${year}-${season || 'all'}-${item.mal_id}`}
                    type="button"
                    tabIndex={-1}
                    className={`temp-star-poster star-${item.tier}`}
                    style={{
                        top: `${item.topPx}px`,
                        animationDuration: `${UNIFORM_DURATION_SEC}s`,
                        animationDelay: `${item.delaySec}s`,
                    }}
                    onClick={() => onOpenAnimeDetail?.(item.mal_id)}
                    title={`#${item.rankIndex} ${item.title}${item.score > 0 ? ` (★ ${item.score.toFixed(2)})` : ''}`}
                >
                    <span className="temp-star-tail" />
                    <div className="temp-star-frame">
                        <img
                            src={item.image_url}
                            alt={item.title}
                            loading="lazy"
                            className="temp-star-img"
                        />
                        <div className="temp-star-hover-meta">
                            <span className="temp-star-rank">#{item.rankIndex}</span>
                            {item.score > 0 && (
                                <span className="temp-star-score">
                                    <Star size={9} fill="currentColor" />
                                    {item.score.toFixed(2)}
                                </span>
                            )}
                            <span className="temp-star-title">{item.title}</span>
                        </div>
                    </div>
                </button>
            ))}
        </div>
    )
}
