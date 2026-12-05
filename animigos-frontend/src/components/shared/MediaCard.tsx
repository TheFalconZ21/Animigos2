import React from 'react'
import { Award, BookOpen, Building2, Check, PenTool, Play, Plus, Star } from 'lucide-react'

export interface MediaCardProps {
    title: string
    imageUrl: string
    score?: number | string | null
    rank?: number | null
    topLeftBadge?: {
        label: string
        className?: string
    } | null
    topRightBadge?: string | number | null
    subtitle: string
    subtitleIcon?: 'studio' | 'author' | 'book'
    metaRow?: React.ReactNode
    inList?: boolean
    listStatusLabel?: string | null
    listStatusColor?: string
    justAdded?: boolean
    onOpenDetail: () => void
    onQuickAdd?: (e: React.MouseEvent) => void
    secondaryAction?: {
        label: string
        title?: string
        icon?: 'play' | 'read'
        onClick: (e: React.MouseEvent) => void
    } | null
}

const FALLBACK_POSTER =
    "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 2 3'%3E%3Crect width='2' height='3' fill='%2318181f'/%3E%3Ctext x='1' y='1.75' font-size='0.9' text-anchor='middle' fill='%2371717a'%3E%E2%98%85%3C/text%3E%3C/svg%3E"

/**
 * Tarjeta unificada de Catálogo (Anime, Manga, Manhwa, Manhua y Novelas Ligeras).
 * Garantiza el mismo lenguaje visual, proporción 3:4, badges superpuestos y acciones rápidas de Mi Lista.
 */
export const MediaCard: React.FC<MediaCardProps> = ({
    title,
    imageUrl,
    score,
    rank,
    topLeftBadge,
    topRightBadge,
    subtitle,
    subtitleIcon = 'studio',
    metaRow,
    inList = false,
    listStatusLabel = null,
    listStatusColor,
    justAdded = false,
    onOpenDetail,
    onQuickAdd,
    secondaryAction,
}) => {
    const numScore =
        score !== null && score !== undefined && score !== '' && !Number.isNaN(Number(score))
            ? Number(score)
            : null

    const renderSubtitleIcon = () => {
        if (subtitleIcon === 'author') return <PenTool size={11} className="text-secondary shrink-0" />
        if (subtitleIcon === 'book') return <BookOpen size={11} className="text-secondary shrink-0" />
        return <Building2 size={11} className="text-secondary shrink-0" />
    }

    return (
        <article className="cat-anime-card">
            <div
                className="cat-poster-wrapper"
                onClick={onOpenDetail}
                role="button"
                tabIndex={0}
                title={`Ver ficha completa de ${title}`}
                onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        onOpenDetail()
                    }
                }}
            >
                <img
                    src={imageUrl || FALLBACK_POSTER}
                    alt={title}
                    loading="lazy"
                    className="cat-poster-img"
                    onError={(e) => {
                        if (e.currentTarget.src !== FALLBACK_POSTER) {
                            e.currentTarget.src = FALLBACK_POSTER
                        }
                    }}
                />

                {rank && rank > 0 ? (
                    <div className="cat-rank-badge" title={`Puesto #${rank} en el Top Global`}>
                        <Award size={10} className="text-warning" />
                        <span>#{rank}</span>
                    </div>
                ) : topLeftBadge ? (
                    <span className={`manga-subtype-badge ${topLeftBadge.className || ''}`}>
                        {topLeftBadge.label}
                    </span>
                ) : null}

                {topRightBadge !== null && topRightBadge !== undefined && topRightBadge !== '' && (
                    <div className="cat-season-badge">{topRightBadge}</div>
                )}

                {inList && listStatusLabel && (
                    <span
                        className="media-card-list-pill"
                        style={
                            listStatusColor
                                ? ({
                                      '--mc-status-color': listStatusColor,
                                  } as React.CSSProperties)
                                : undefined
                        }
                    >
                        <span className="media-card-list-dot" />
                        <span>{listStatusLabel}</span>
                    </span>
                )}

                <div className="cat-score-badge">
                    <Star size={11} fill="currentColor" />
                    <span>{numScore !== null && numScore > 0 ? numScore.toFixed(2) : 'N/A'}</span>
                </div>
            </div>

            <div className="cat-card-body">
                <div>
                    <button
                        type="button"
                        onClick={onOpenDetail}
                        className="cat-card-title"
                        title={title}
                    >
                        {title}
                    </button>

                    <div className="cat-card-studio" title={subtitle}>
                        {renderSubtitleIcon()}
                        <span className="text-truncate">{subtitle}</span>
                    </div>

                    {metaRow && <div className="mt-1">{metaRow}</div>}
                </div>

                {(onQuickAdd || secondaryAction) && (
                    <div className="cat-card-actions mt-2">
                        {onQuickAdd && (
                            <button
                                type="button"
                                onClick={onQuickAdd}
                                className={`cat-btn-add flex-grow-1 ${inList ? 'in-list' : ''}`}
                                disabled={inList}
                                title={
                                    inList
                                        ? listStatusLabel
                                            ? `En tu lista (${listStatusLabel})`
                                            : 'Ya está en tu lista'
                                        : `Añadir ${title} a Mi Lista`
                                }
                            >
                                {justAdded ? (
                                    <>
                                        <Check size={12} className="text-success" />
                                        <span>¡Guardado!</span>
                                    </>
                                ) : inList ? (
                                    <>
                                        <Check size={12} />
                                        <span>{listStatusLabel || 'En mi lista'}</span>
                                    </>
                                ) : (
                                    <>
                                        <Plus size={12} />
                                        <span>Añadir</span>
                                    </>
                                )}
                            </button>
                        )}

                        {secondaryAction && (
                            <button
                                type="button"
                                onClick={secondaryAction.onClick}
                                className="cat-btn-ver"
                                title={secondaryAction.title || secondaryAction.label}
                            >
                                {secondaryAction.icon === 'read' ? (
                                    <BookOpen size={11} />
                                ) : (
                                    <Play size={10} fill="currentColor" />
                                )}
                                <span>{secondaryAction.label}</span>
                            </button>
                        )}
                    </div>
                )}
            </div>
        </article>
    )
}
