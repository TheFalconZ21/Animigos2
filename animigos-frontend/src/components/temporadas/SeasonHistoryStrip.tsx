import React, { useCallback, useEffect, useState } from 'react'
import { ExternalLink, X } from 'lucide-react'
import { API_BASE_URL } from '../../services/apiConfig'

interface SeasonHistoricalItem {
    id: number
    year: number
    season: string
    kind: 'trivia' | 'hito' | 'noticia'
    title: string
    summary: string
    source_name: string
    source_url: string
    published_date: string
}

interface SeasonHistoryStripProps {
    year: number
    season?: string | null
    label: string
}

const ALIGNMENTS = ['is-left', 'is-center', 'is-right'] as const

export const SeasonHistoryStrip: React.FC<SeasonHistoryStripProps> = ({
    year,
    season = null,
}) => {
    const [items, setItems] = useState<SeasonHistoricalItem[]>([])
    const [loading, setLoading] = useState(false)
    const [activeIdx, setActiveIdx] = useState(0)
    const [visible, setVisible] = useState(true)
    const [paused, setPaused] = useState(false)
    const [alignIdx, setAlignIdx] = useState(1)

    useEffect(() => {
        let cancelled = false
        setLoading(true)
        setActiveIdx(0)
        setVisible(true)
        const params = new URLSearchParams({ year: String(year) })
        if (season) params.set('season', season.toUpperCase())
        fetch(`${API_BASE_URL}/animes/season-history/?${params.toString()}`)
            .then((res) => (res.ok ? res.json() : { items: [] }))
            .then((data) => {
                if (!cancelled) {
                    setItems(Array.isArray(data.items) ? data.items : [])
                }
            })
            .catch(() => {
                if (!cancelled) setItems([])
            })
            .finally(() => {
                if (!cancelled) setLoading(false)
            })
        return () => {
            cancelled = true
        }
    }, [year, season])

    const advanceBubble = useCallback(() => {
        if (items.length === 0) return
        setVisible(false)
        window.setTimeout(() => {
            setActiveIdx((prev) => (prev + 1) % items.length)
            setAlignIdx((prev) => (prev + 1) % ALIGNMENTS.length)
            setVisible(true)
        }, 360)
    }, [items.length])

    // Ciclo automático de aparición / desaparición constante (se pausa al pasar el mouse)
    useEffect(() => {
        if (paused || items.length === 0) return
        const timer = window.setInterval(() => {
            advanceBubble()
        }, 9500)
        return () => window.clearInterval(timer)
    }, [paused, items.length, advanceBubble])

    if (loading || items.length === 0) return null

    const current = items[activeIdx % items.length]
    if (!current) return null

    const alignClass = ALIGNMENTS[alignIdx % ALIGNMENTS.length]

    return (
        <div className={`season-bubble-stage ${alignClass}`} aria-live="polite">
            <div
                className={`season-trivia-bubble ${visible ? 'is-visible' : 'is-hidden'}`}
                onMouseEnter={() => setPaused(true)}
                onMouseLeave={() => setPaused(false)}
            >
                <button
                    type="button"
                    className="season-trivia-close"
                    onClick={advanceBubble}
                    title="Ver otro dato"
                    aria-label="Cerrar y ver otro dato"
                >
                    <X size={14} />
                </button>

                <div className="season-trivia-content">
                    <span className="season-trivia-lead">
                        {current.kind === 'noticia' ? 'Noticia de última hora...' : '¿Sabías que...'}
                    </span>{' '}
                    {current.source_url ? (
                        <a
                            href={current.source_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="season-trivia-title is-link"
                        >
                            {current.title}
                            <ExternalLink size={12} className="ms-1 opacity-75" />
                        </a>
                    ) : (
                        <strong className="season-trivia-title">{current.title}</strong>
                    )}
                    {current.summary && (
                        <p className="season-trivia-summary">{current.summary}</p>
                    )}
                </div>
            </div>
        </div>
    )
}
