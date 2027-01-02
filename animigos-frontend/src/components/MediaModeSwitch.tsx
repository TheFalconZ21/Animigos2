import React from 'react'
import { Film, BookOpen, BookMarked } from 'lucide-react'

export type MediaMode = 'anime' | 'manga' | 'novel'

interface MediaModeSwitchProps {
    mode: MediaMode
    onChange: (mode: MediaMode) => void
    contextLabel?: string
    rightSlot?: React.ReactNode
    maxWidth?: string
}

export const MediaModeSwitch: React.FC<MediaModeSwitchProps> = ({
    mode,
    onChange,
    contextLabel,
    rightSlot,
    maxWidth = '1280px',
}) => {
    const isNarrow = maxWidth !== '1280px'
    return (
        <div
            className="d-flex align-items-center justify-content-between flex-wrap gap-2 pt-3 pb-1 mx-auto"
            style={{
                maxWidth,
                width: '100%',
                paddingLeft: isNarrow ? '0.75rem' : 'clamp(1.25rem, 3.5vw, 3rem)',
                paddingRight: isNarrow ? '0.75rem' : 'clamp(1.25rem, 3.5vw, 3rem)',
            }}
        >
            <div
                className="d-inline-flex align-items-center flex-wrap p-1 rounded-pill"
                style={{
                    background: '#111116',
                    border: '1px solid rgba(255, 255, 255, 0.1)',
                    boxShadow: '0 4px 18px rgba(0, 0, 0, 0.5)',
                    gap: '4px',
                }}
                role="tablist"
                aria-label="Cambiar entre Anime, Manga y Novelas Ligeras"
            >
                <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'anime'}
                    onClick={() => onChange('anime')}
                    className="d-inline-flex align-items-center gap-2 border-0 rounded-pill px-3 py-1.5"
                    style={{
                        fontSize: '0.8rem',
                        fontWeight: 700,
                        cursor: 'pointer',
                        transition: 'all 0.18s ease',
                        background: mode === 'anime' ? 'var(--ml-acento, #e8508f)' : 'transparent',
                        color: mode === 'anime' ? '#0b0b10' : '#a1a1aa',
                    }}
                >
                    <Film size={14} />
                    <span>Anime</span>
                </button>
                <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'manga'}
                    onClick={() => onChange('manga')}
                    className="d-inline-flex align-items-center gap-2 border-0 rounded-pill px-3 py-1.5"
                    style={{
                        fontSize: '0.8rem',
                        fontWeight: 700,
                        cursor: 'pointer',
                        transition: 'all 0.18s ease',
                        background: mode === 'manga' ? '#10b981' : 'transparent',
                        color: mode === 'manga' ? '#06130e' : '#a1a1aa',
                    }}
                >
                    <BookOpen size={14} />
                    <span>Manga · Manhwa · Manhua</span>
                </button>
                <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'novel'}
                    onClick={() => onChange('novel')}
                    className="d-inline-flex align-items-center gap-2 border-0 rounded-pill px-3 py-1.5"
                    style={{
                        fontSize: '0.8rem',
                        fontWeight: 700,
                        cursor: 'pointer',
                        transition: 'all 0.18s ease',
                        background: mode === 'novel' ? '#f59e0b' : 'transparent',
                        color: mode === 'novel' ? '#140c02' : '#a1a1aa',
                    }}
                >
                    <BookMarked size={14} />
                    <span>Novelas Ligeras</span>
                </button>
            </div>

            {rightSlot ? (
                rightSlot
            ) : contextLabel ? (
                <span className="small text-secondary font-mono" style={{ fontSize: '0.72rem' }}>
                    {contextLabel}
                </span>
            ) : null}
        </div>
    )
}
