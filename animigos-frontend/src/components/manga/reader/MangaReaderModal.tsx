import React, { useEffect, useRef, useState } from 'react'
import {
    BookOpen,
    Check,
    ChevronLeft,
    ChevronRight,
    FolderOpen,
    Globe,
    Loader2,
    RefreshCw,
    ScrollText,
    Search,
    Server,
    Settings,
    Sun,
    Type,
    X,
} from 'lucide-react'
import { useSuwayomiConfig } from '../../../hooks/useSuwayomiConfig'
import { navigate } from '../../../utils/navigation'
import {
    parseLocalComicFiles,
    parseLocalNovelFile,
    type LocalComicChapter,
    type LocalNovelChapter,
} from './archiveReader'
import {
    fetchMangaDexChapterPages,
    searchMangaDexChaptersByTitle,
    type MangaDexChapterSummary,
} from './mangadexClient'
import {
    detectSuwayomiExtensionBridge,
    fetchSuwayomiChapterPages,
    fetchSuwayomiChapters,
    markSuwayomiChapterRead,
    searchSuwayomiManga,
    type SuwayomiChapterItem,
    type SuwayomiMangaItem,
    type SuwayomiSourceSummary,
} from './suwayomiClient'
import './reader.css'

export interface MangaReaderModalProps {
    open: boolean
    onClose: () => void
    mangaTitle: string
    mangaAltTitle?: string
    isNovel?: boolean
    currentChapterRead?: number
    totalChapters?: number | null
    accentColor?: string
    onChapterProgress?: (chapterNumber: number) => void
}

type ComicLayoutMode = 'cascade' | 'ltr' | 'rtl'
type NovelTheme = 'oscuro' | 'sepia' | 'oscuro_puro' | 'claro'
type ReaderSource = 'local' | 'mangadex' | 'suwayomi'

export const MangaReaderModal: React.FC<MangaReaderModalProps> = ({
    open,
    onClose,
    mangaTitle,
    mangaAltTitle,
    isNovel = false,
    currentChapterRead = 0,
    totalChapters = null,
    accentColor = '#e8508f',
    onChapterProgress,
}) => {
    const fileInputRef = useRef<HTMLInputElement | null>(null)
    const viewportRef = useRef<HTMLDivElement | null>(null)
    const localObjectUrlsRef = useRef<string[]>([])
    const suwayomiObjectUrlsRef = useRef<string[]>([])

    const { config: suwayomiCfg, saveConfig: saveSuwayomiCfg } = useSuwayomiConfig()

    const [manualReaderType, setManualReaderType] = useState<'comic' | 'novel' | null>(null)
    const readerType: 'comic' | 'novel' = manualReaderType ?? (isNovel ? 'novel' : 'comic')

    const [source, setSource] = useState<ReaderSource>('local')

    // Estado de Cómic / Webtoon
    const [layoutMode, setLayoutMode] = useState<ComicLayoutMode>('cascade')
    const [localComicChapters, setLocalComicChapters] = useState<LocalComicChapter[]>([])
    const [comicChapterIdx, setComicChapterIdx] = useState(0)
    const [pageIndex, setPageIndex] = useState(0)

    // Estado MangaDex público opcional
    const [mdLoading, setMdLoading] = useState(false)
    const [mdChapters, setMdChapters] = useState<MangaDexChapterSummary[]>([])
    const [selectedMdChapterId, setSelectedMdChapterId] = useState('')
    const [mdPages, setMdPages] = useState<string[]>([])
    const [mdError, setMdError] = useState<string | null>(null)

    // Estado Suwayomi-Server (Biblioteca Personal vía puente animigos-extension)
    const [swLoading, setSwLoading] = useState(false)
    const [swBridgeAvailable, setSwBridgeAvailable] = useState(false)
    const [swMangas, setSwMangas] = useState<SuwayomiMangaItem[]>([])
    const [swSources, setSwSources] = useState<SuwayomiSourceSummary[]>([])
    const [selectedSwSourceId, setSelectedSwSourceId] = useState('')
    const [selectedSwMangaId, setSelectedSwMangaId] = useState<number | null>(null)
    const [swChapters, setSwChapters] = useState<SuwayomiChapterItem[]>([])
    const [selectedSwChapterId, setSelectedSwChapterId] = useState<number | null>(null)
    const [swPages, setSwPages] = useState<string[]>([])
    const [swError, setSwError] = useState<string | null>(null)

    // Estado Novela Ligera (.epub / .txt)
    const [novelChapters, setNovelChapters] = useState<LocalNovelChapter[]>([])
    const [novelChapterIdx, setNovelChapterIdx] = useState(0)
    const [fontSize, setFontSize] = useState(18)
    const [novelTheme, setNovelTheme] = useState<NovelTheme>('oscuro')

    const [loadingFile, setLoadingFile] = useState(false)
    const [errorMsg, setErrorMsg] = useState<string | null>(null)
    const [syncedChapterToast, setSyncedChapterToast] = useState<number | null>(null)

    const revokeSuwayomiBlobUrls = () => {
        suwayomiObjectUrlsRef.current.forEach((u) => URL.revokeObjectURL(u))
        suwayomiObjectUrlsRef.current = []
    }

    useEffect(() => {
        return () => {
            localObjectUrlsRef.current.forEach((u) => URL.revokeObjectURL(u))
            localObjectUrlsRef.current = []
            revokeSuwayomiBlobUrls()
        }
    }, [])

    useEffect(() => {
        if (!open) return
        let mounted = true
        detectSuwayomiExtensionBridge(550).then((st) => {
            if (mounted) setSwBridgeAvailable(st.available)
        })
        return () => {
            mounted = false
        }
    }, [open])

    const recordChapterRead = (chNum: number, suwayomiChapterId?: number | null) => {
        if (onChapterProgress && chNum > 0 && chNum > currentChapterRead) {
            onChapterProgress(chNum)
            setSyncedChapterToast(chNum)
            window.setTimeout(() => setSyncedChapterToast(null), 2600)
        }
        if (
            suwayomiChapterId &&
            source === 'suwayomi' &&
            suwayomiCfg.enabled &&
            suwayomiCfg.syncReadBack
        ) {
            markSuwayomiChapterRead(suwayomiCfg, suwayomiChapterId, true).catch(() => {
                // Silencioso si el servidor Suwayomi está en solo lectura
            })
        }
    }

    const activeComicPages =
        source === 'suwayomi'
            ? swPages
            : source === 'mangadex'
              ? mdPages
              : localComicChapters[comicChapterIdx]?.pageUrls || []

    const activeSwChapter = swChapters.find((c) => c.id === selectedSwChapterId) || null

    const activeChapterNumber =
        readerType === 'novel'
            ? novelChapters[novelChapterIdx]?.chapterNumber || currentChapterRead + 1
            : source === 'suwayomi'
              ? activeSwChapter?.chapterNumber || currentChapterRead + 1
              : source === 'mangadex'
                ? mdChapters.find((c) => c.id === selectedMdChapterId)?.chapterNumber ||
                  currentChapterRead + 1
                : localComicChapters[comicChapterIdx]?.chapterNumber || currentChapterRead + 1

    // Navegación por teclado (Esc, flechas LTR/RTL)
    useEffect(() => {
        if (!open) return
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                onClose()
                return
            }
            if (readerType === 'comic' && layoutMode !== 'cascade' && activeComicPages.length > 0) {
                if (e.key === 'ArrowRight') {
                    e.preventDefault()
                    if (layoutMode === 'rtl') {
                        setPageIndex((p) => Math.max(0, p - 1))
                    } else {
                        setPageIndex((p) => Math.min(activeComicPages.length - 1, p + 1))
                    }
                } else if (e.key === 'ArrowLeft') {
                    e.preventDefault()
                    if (layoutMode === 'rtl') {
                        setPageIndex((p) => Math.min(activeComicPages.length - 1, p + 1))
                    } else {
                        setPageIndex((p) => Math.max(0, p - 1))
                    }
                }
            }
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
    }, [open, onClose, readerType, layoutMode, activeComicPages.length])

    const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const files = e.target.files
        if (!files || files.length === 0) return
        setLoadingFile(true)
        setErrorMsg(null)

        try {
            const first = files[0]
            const baseCh = Math.max(1, (currentChapterRead || 0) + 1)

            if (/\.(epub|txt|md)$/i.test(first.name)) {
                const parsedNovel = await parseLocalNovelFile(first, baseCh)
                if (parsedNovel.length === 0) {
                    throw new Error('No se encontraron capítulos legibles dentro del archivo.')
                }
                setManualReaderType('novel')
                setSource('local')
                setNovelChapters(parsedNovel)
                setNovelChapterIdx(0)
            } else {
                localObjectUrlsRef.current.forEach((u) => URL.revokeObjectURL(u))
                const parsedComics = await parseLocalComicFiles(files, baseCh)
                if (parsedComics.length === 0) {
                    throw new Error(
                        'No se encontraron páginas de imagen (.jpg, .png, .webp) en el archivo seleccionado.'
                    )
                }
                localObjectUrlsRef.current = parsedComics.flatMap((c) => c.pageUrls)
                setManualReaderType('comic')
                setSource('local')
                setLocalComicChapters(parsedComics)
                setComicChapterIdx(0)
                setPageIndex(0)
            }
        } catch (err) {
            setErrorMsg(err instanceof Error ? err.message : 'No se pudo abrir el archivo local.')
        } finally {
            setLoadingFile(false)
            e.target.value = ''
        }
    }

    const loadMangaDexFeed = async () => {
        setSource('mangadex')
        setManualReaderType('comic')
        if (mdChapters.length > 0) return
        setMdLoading(true)
        setMdError(null)
        try {
            const res = await searchMangaDexChaptersByTitle(mangaTitle, mangaAltTitle)
            if (res.chapters.length === 0) {
                setMdError(
                    'Esta obra no tiene capítulos públicos directos en MangaDex. Puedes usar Mi Suwayomi o abrir un archivo .cbz / .zip / .epub local.'
                )
            } else {
                setMdChapters(res.chapters)
                const nextTarget =
                    res.chapters.find((c) => c.chapterNumber > currentChapterRead) || res.chapters[0]
                setSelectedMdChapterId(nextTarget.id)
                const pages = await fetchMangaDexChapterPages(nextTarget.id)
                setMdPages(pages)
                setPageIndex(0)
            }
        } catch (err) {
            setMdError(
                err instanceof Error
                    ? err.message
                    : 'No fue posible conectar con la API pública de MangaDex desde el navegador.'
            )
        } finally {
            setMdLoading(false)
        }
    }

    const handleSelectMdChapter = async (chapterId: string) => {
        setSelectedMdChapterId(chapterId)
        setMdLoading(true)
        setMdError(null)
        try {
            const pages = await fetchMangaDexChapterPages(chapterId)
            setMdPages(pages)
            setPageIndex(0)
            viewportRef.current?.scrollTo({ top: 0 })
        } catch (err) {
            setMdError(err instanceof Error ? err.message : 'Error cargando páginas del capítulo.')
        } finally {
            setMdLoading(false)
        }
    }

    const loadSuwayomiChapterPages = async (chapterId: number, activeCfg = suwayomiCfg) => {
        setSelectedSwChapterId(chapterId)
        setSwLoading(true)
        setSwError(null)
        try {
            revokeSuwayomiBlobUrls()
            const blobUrls = await fetchSuwayomiChapterPages(activeCfg, chapterId)
            suwayomiObjectUrlsRef.current = blobUrls
            setSwPages(blobUrls)
            setPageIndex(0)
            viewportRef.current?.scrollTo({ top: 0 })
        } catch (err) {
            setSwPages([])
            setSwError(
                err instanceof Error
                    ? err.message
                    : 'No se pudieron cargar las páginas desde tu Suwayomi-Server.'
            )
        } finally {
            setSwLoading(false)
        }
    }

    const loadSuwayomiMangaChapters = async (mangaId: number, activeCfg = suwayomiCfg) => {
        setSelectedSwMangaId(mangaId)
        setSwLoading(true)
        setSwError(null)
        try {
            const chapters = await fetchSuwayomiChapters(activeCfg, mangaId)
            setSwChapters(chapters)
            if (chapters.length === 0) {
                revokeSuwayomiBlobUrls()
                setSwPages([])
                setSwError('Esta entrada en Suwayomi aún no tiene capítulos disponibles.')
                return
            }
            const nextTarget =
                chapters.find((c) => c.chapterNumber > currentChapterRead) ||
                chapters.find((c) => !c.isRead) ||
                chapters[0]
            await loadSuwayomiChapterPages(nextTarget.id, activeCfg)
        } catch (err) {
            setSwChapters([])
            setSwPages([])
            setSwError(
                err instanceof Error
                    ? err.message
                    : 'Error al consultar capítulos en Suwayomi-Server.'
            )
        } finally {
            setSwLoading(false)
        }
    }

    const loadSuwayomiLibraryOrSources = async (
        searchInSources = false,
        overrideCfg?: typeof suwayomiCfg
    ) => {
        const activeCfg = overrideCfg || suwayomiCfg
        setSource('suwayomi')
        setManualReaderType('comic')
        if (!activeCfg.enabled) return

        setSwLoading(true)
        setSwError(null)
        try {
            const bridge = await detectSuwayomiExtensionBridge(550)
            setSwBridgeAvailable(bridge.available)

            const { mangas, sources } = await searchSuwayomiManga(
                activeCfg,
                mangaTitle,
                mangaAltTitle,
                {
                    searchSources: searchInSources,
                    sourceId: selectedSwSourceId || undefined,
                }
            )
            setSwSources(sources)
            setSwMangas(mangas)

            if (mangas.length === 0) {
                revokeSuwayomiBlobUrls()
                setSwChapters([])
                setSwPages([])
                setSwError(
                    searchInSources
                        ? `No se encontraron resultados para “${mangaTitle}” en las fuentes consultadas de Suwayomi.`
                        : `“${mangaTitle}” aún no está en tu biblioteca de Suwayomi. Puedes buscarlo directamente en tus fuentes instaladas aquí abajo.`
                )
                return
            }

            const preferred = mangas[0]
            await loadSuwayomiMangaChapters(preferred.id, activeCfg)
        } catch (err) {
            setSwError(
                err instanceof Error
                    ? err.message
                    : 'No se pudo conectar con tu Suwayomi-Server.'
            )
        } finally {
            setSwLoading(false)
        }
    }

    const handleStepChapter = (delta: 1 | -1) => {
        if (readerType === 'novel') {
            const nextIdx = novelChapterIdx + delta
            if (nextIdx >= 0 && nextIdx < novelChapters.length) {
                if (delta > 0) {
                    recordChapterRead(novelChapters[novelChapterIdx].chapterNumber)
                }
                setNovelChapterIdx(nextIdx)
                viewportRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
            }
            return
        }

        if (source === 'suwayomi') {
            const curIdx = swChapters.findIndex((c) => c.id === selectedSwChapterId)
            const nextIdx = curIdx + delta
            if (curIdx >= 0 && nextIdx >= 0 && nextIdx < swChapters.length) {
                if (delta > 0) {
                    recordChapterRead(swChapters[curIdx].chapterNumber, swChapters[curIdx].id)
                }
                void loadSuwayomiChapterPages(swChapters[nextIdx].id)
            }
            return
        }

        if (source === 'mangadex') {
            const curIdx = mdChapters.findIndex((c) => c.id === selectedMdChapterId)
            const nextIdx = curIdx + delta
            if (curIdx >= 0 && nextIdx >= 0 && nextIdx < mdChapters.length) {
                if (delta > 0) {
                    recordChapterRead(mdChapters[curIdx].chapterNumber)
                }
                void handleSelectMdChapter(mdChapters[nextIdx].id)
            }
            return
        }

        const nextIdx = comicChapterIdx + delta
        if (nextIdx >= 0 && nextIdx < localComicChapters.length) {
            if (delta > 0) {
                recordChapterRead(localComicChapters[comicChapterIdx].chapterNumber)
            }
            setComicChapterIdx(nextIdx)
            setPageIndex(0)
            viewportRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
        }
    }

    if (!open) return null

    const themeClass =
        readerType === 'novel'
            ? novelTheme === 'claro'
                ? 'theme-light'
                : novelTheme === 'sepia'
                  ? 'theme-sepia'
                  : ''
            : ''

    const currentNovelChapter = novelChapters[novelChapterIdx] || null

    const canPrevChapter =
        readerType === 'novel'
            ? novelChapterIdx > 0
            : source === 'suwayomi'
              ? swChapters.findIndex((c) => c.id === selectedSwChapterId) > 0
              : source === 'mangadex'
                ? mdChapters.findIndex((c) => c.id === selectedMdChapterId) > 0
                : comicChapterIdx > 0

    const canNextChapter =
        readerType === 'novel'
            ? novelChapterIdx < novelChapters.length - 1
            : source === 'suwayomi'
              ? (() => {
                    const idx = swChapters.findIndex((c) => c.id === selectedSwChapterId)
                    return idx >= 0 && idx < swChapters.length - 1
                })()
              : source === 'mangadex'
                ? (() => {
                      const idx = mdChapters.findIndex((c) => c.id === selectedMdChapterId)
                      return idx >= 0 && idx < mdChapters.length - 1
                  })()
                : comicChapterIdx < localComicChapters.length - 1

    const isBusy = loadingFile || mdLoading || swLoading

    return (
        <div
            className={`mreader-backdrop ${themeClass}`}
            style={{ '--cat-acento': accentColor } as React.CSSProperties}
            role="dialog"
            aria-modal="true"
            aria-label={`Visor de lectura — ${mangaTitle}`}
        >
            <input
                ref={fileInputRef}
                type="file"
                accept=".cbz,.zip,.epub,.txt,.md,image/jpeg,image/png,image/webp"
                multiple
                className="d-none"
                onChange={handleFileSelected}
            />

            {/* Barra Superior de Controles */}
            <header className="mreader-topbar">
                <div className="d-flex align-items-center gap-2 min-w-0">
                    <BookOpen size={17} style={{ color: accentColor }} className="flex-shrink-0" />
                    <div className="text-truncate">
                        <strong className="small d-block text-truncate" style={{ maxWidth: '250px' }}>
                            {mangaTitle}
                        </strong>
                        <span className="text-secondary" style={{ fontSize: '0.68rem' }}>
                            Progreso en Mi Lista: Cap. {currentChapterRead}
                            {totalChapters ? ` / ${totalChapters}` : ''}
                        </span>
                    </div>
                </div>

                <div className="mreader-controls-group">
                    <button
                        type="button"
                        onClick={() => {
                            setSource('local')
                            fileInputRef.current?.click()
                        }}
                        className={`mreader-pill-btn ${source === 'local' ? 'is-active' : ''}`}
                        title="Abrir archivo local (.cbz, .zip, .epub o .txt) sin subir nada al servidor"
                    >
                        <FolderOpen size={13} />
                        <span>Archivo Local</span>
                    </button>

                    {!isNovel && (
                        <>
                            <button
                                type="button"
                                onClick={loadMangaDexFeed}
                                className={`mreader-pill-btn ${source === 'mangadex' ? 'is-active' : ''}`}
                                title="Consultar capítulos públicos en la API oficial de MangaDex"
                            >
                                <Globe size={13} />
                                <span>MangaDex API</span>
                            </button>

                            <button
                                type="button"
                                onClick={() => {
                                    if (source === 'suwayomi' && swPages.length > 0) return
                                    void loadSuwayomiLibraryOrSources(false)
                                }}
                                className={`mreader-pill-btn ${source === 'suwayomi' ? 'is-active' : ''}`}
                                title="Leer desde tu instancia personal de Suwayomi-Server vía puente Animigos Sync"
                            >
                                <Server size={13} />
                                <span>Mi Suwayomi</span>
                            </button>
                        </>
                    )}

                    {/* Selectores de obra y capítulo en Mi Suwayomi */}
                    {readerType === 'comic' && source === 'suwayomi' && swMangas.length > 1 && (
                        <select
                            className="mreader-select"
                            value={selectedSwMangaId ?? ''}
                            onChange={(e) => void loadSuwayomiMangaChapters(Number(e.target.value))}
                            aria-label="Seleccionar coincidencia en Suwayomi"
                        >
                            {swMangas.map((m) => (
                                <option key={m.id} value={m.id}>
                                    {m.inLibrary ? '★ ' : ''}
                                    {m.title}
                                    {m.sourceName ? ` (${m.sourceName})` : ''}
                                </option>
                            ))}
                        </select>
                    )}

                    {readerType === 'comic' && source === 'suwayomi' && swChapters.length > 0 && (
                        <select
                            className="mreader-select"
                            value={selectedSwChapterId ?? ''}
                            onChange={(e) => void loadSuwayomiChapterPages(Number(e.target.value))}
                            aria-label="Seleccionar capítulo de Suwayomi"
                        >
                            {swChapters.map((ch) => (
                                <option key={ch.id} value={ch.id}>
                                    {ch.isRead ? '✓ ' : ''}Cap. {ch.chapterLabel} — {ch.name}
                                </option>
                            ))}
                        </select>
                    )}

                    {/* Selector de capítulos MangaDex */}
                    {readerType === 'comic' && source === 'mangadex' && mdChapters.length > 0 && (
                        <select
                            className="mreader-select"
                            value={selectedMdChapterId}
                            onChange={(e) => void handleSelectMdChapter(e.target.value)}
                            aria-label="Seleccionar capítulo de MangaDex"
                        >
                            {mdChapters.map((ch) => (
                                <option key={ch.id} value={ch.id}>
                                    [{ch.language}] {ch.title}
                                </option>
                            ))}
                        </select>
                    )}

                    {/* Selector de capítulos locales */}
                    {readerType === 'comic' && source === 'local' && localComicChapters.length > 1 && (
                        <select
                            className="mreader-select"
                            value={comicChapterIdx}
                            onChange={(e) => {
                                setComicChapterIdx(Number(e.target.value))
                                setPageIndex(0)
                            }}
                            aria-label="Seleccionar capítulo local"
                        >
                            {localComicChapters.map((ch, idx) => (
                                <option key={ch.id} value={idx}>
                                    {ch.title}
                                </option>
                            ))}
                        </select>
                    )}

                    {readerType === 'novel' && novelChapters.length > 1 && (
                        <select
                            className="mreader-select"
                            value={novelChapterIdx}
                            onChange={(e) => setNovelChapterIdx(Number(e.target.value))}
                            aria-label="Seleccionar capítulo de novela"
                        >
                            {novelChapters.map((ch, idx) => (
                                <option key={ch.id} value={idx}>
                                    {ch.title}
                                </option>
                            ))}
                        </select>
                    )}

                    {/* Modos específicos: Cómic vs Novela Ligera */}
                    {readerType === 'comic' ? (
                        <>
                            <button
                                type="button"
                                onClick={() => setLayoutMode('cascade')}
                                className={`mreader-pill-btn ${layoutMode === 'cascade' ? 'is-active' : ''}`}
                                title="Modo Cascada vertical continuo (ideal para Webtoon / Manhwa)"
                            >
                                <ScrollText size={13} />
                                <span>Cascada</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => setLayoutMode('rtl')}
                                className={`mreader-pill-btn ${layoutMode === 'rtl' ? 'is-active' : ''}`}
                                title="Modo Página Manga Japonés (Derecha a Izquierda)"
                            >
                                <span>Página RTL</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => setLayoutMode('ltr')}
                                className={`mreader-pill-btn ${layoutMode === 'ltr' ? 'is-active' : ''}`}
                                title="Modo Página Occidental (Izquierda a Derecha)"
                            >
                                <span>Página LTR</span>
                            </button>
                        </>
                    ) : (
                        <>
                            <button
                                type="button"
                                onClick={() => setFontSize((s) => Math.max(14, s - 2))}
                                className="mreader-pill-btn"
                                title="Reducir tamaño de fuente"
                            >
                                <Type size={12} />
                                <span>A-</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => setFontSize((s) => Math.min(28, s + 2))}
                                className="mreader-pill-btn"
                                title="Aumentar tamaño de fuente"
                            >
                                <Type size={14} />
                                <span>A+</span>
                            </button>
                            {(['oscuro', 'sepia', 'claro'] as NovelTheme[]).map((th) => (
                                <button
                                    key={th}
                                    type="button"
                                    onClick={() => setNovelTheme(th)}
                                    className={`mreader-pill-btn ${novelTheme === th ? 'is-active' : ''}`}
                                >
                                    <Sun size={12} />
                                    <span className="text-capitalize">{th}</span>
                                </button>
                            ))}
                        </>
                    )}

                    <button
                        type="button"
                        onClick={onClose}
                        className="mreader-pill-btn"
                        title="Cerrar visor (Esc)"
                    >
                        <X size={14} />
                        <span>Cerrar</span>
                    </button>
                </div>
            </header>

            {/* Área Principal de Lectura */}
            <div ref={viewportRef} className="mreader-viewport">
                {isBusy ? (
                    <div className="my-auto text-center py-5">
                        <Loader2 size={32} className="spin mb-2" style={{ color: accentColor }} />
                        <p className="small text-secondary mb-0">
                            {source === 'suwayomi'
                                ? 'Consultando tu biblioteca Suwayomi-Server...'
                                : 'Preparando páginas en el visor...'}
                        </p>
                    </div>
                ) : source === 'suwayomi' && !suwayomiCfg.enabled ? (
                    <div className="mreader-empty-box">
                        <Server size={32} className="mb-2" style={{ color: accentColor }} />
                        <h3 className="h6 fw-bold mb-2">Conecta tu Suwayomi-Server Personal</h3>
                        <p className="small text-secondary mb-3">
                            Lee directamente desde tu instancia local o VPS de <strong>Suwayomi-Server</strong> usando la extensión{' '}
                            <code>Animigos Sync</code> como puente sin CORS ({swBridgeAvailable ? 'puente detectado ✓' : 'extensión opcional'}).
                        </p>
                        <div className="d-flex flex-wrap justify-content-center gap-2">
                            <button
                                type="button"
                                onClick={() => {
                                    const nextCfg = { ...suwayomiCfg, enabled: true }
                                    saveSuwayomiCfg({ enabled: true })
                                    void loadSuwayomiLibraryOrSources(false, nextCfg)
                                }}
                                className="mreader-pill-btn is-active"
                            >
                                <Server size={14} />
                                <span>Activar y conectar ({suwayomiCfg.serverUrl})</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    onClose()
                                    navigate('/perfil')
                                }}
                                className="mreader-pill-btn"
                            >
                                <Settings size={14} />
                                <span>Configurar en Perfil → Integraciones</span>
                            </button>
                        </div>
                    </div>
                ) : source === 'suwayomi' && swError && swPages.length === 0 ? (
                    <div className="mreader-empty-box">
                        <Server size={28} className="mb-2 opacity-75" style={{ color: accentColor }} />
                        <p className="fw-semibold mb-2">{swError}</p>

                        {swSources.length > 0 && (
                            <div className="d-flex flex-wrap justify-content-center align-items-center gap-2 my-3">
                                <select
                                    className="mreader-select"
                                    value={selectedSwSourceId}
                                    onChange={(e) => setSelectedSwSourceId(e.target.value)}
                                    aria-label="Elegir fuente instalada en Suwayomi"
                                >
                                    <option value="">Fuentes principales instaladas (Auto)</option>
                                    {swSources.map((src) => (
                                        <option key={src.id} value={src.id}>
                                            {src.displayName}
                                        </option>
                                    ))}
                                </select>
                                <button
                                    type="button"
                                    onClick={() => void loadSuwayomiLibraryOrSources(true)}
                                    className="mreader-pill-btn is-active"
                                >
                                    <Search size={13} />
                                    <span>Buscar en fuentes instaladas</span>
                                </button>
                            </div>
                        )}

                        <div className="d-flex flex-wrap justify-content-center gap-2 mt-2">
                            <button
                                type="button"
                                onClick={() => void loadSuwayomiLibraryOrSources(false)}
                                className="mreader-pill-btn"
                            >
                                <RefreshCw size={13} />
                                <span>Reintentar</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    onClose()
                                    navigate('/perfil')
                                }}
                                className="mreader-pill-btn"
                            >
                                <Settings size={13} />
                                <span>Ajustes Suwayomi</span>
                            </button>
                        </div>
                    </div>
                ) : errorMsg || (source === 'mangadex' && mdError) ? (
                    <div className="mreader-empty-box">
                        <p className="fw-semibold mb-2">{errorMsg || mdError}</p>
                        <div className="d-flex flex-wrap justify-content-center gap-2 mt-2">
                            <button
                                type="button"
                                onClick={() => fileInputRef.current?.click()}
                                className="mreader-pill-btn is-active"
                            >
                                <FolderOpen size={14} />
                                <span>Abrir archivo local (.cbz / .zip / .epub)</span>
                            </button>
                            {!isNovel && (
                                <button
                                    type="button"
                                    onClick={() => void loadSuwayomiLibraryOrSources(false)}
                                    className="mreader-pill-btn"
                                >
                                    <Server size={14} />
                                    <span>Probar Mi Suwayomi</span>
                                </button>
                            )}
                        </div>
                    </div>
                ) : readerType === 'novel' ? (
                    currentNovelChapter ? (
                        <article
                            className="mreader-novel-container"
                            style={{ fontSize: `${fontSize}px` }}
                        >
                            <h2>{currentNovelChapter.title}</h2>
                            {currentNovelChapter.paragraphs.map((para, i) => (
                                <p key={i}>{para}</p>
                            ))}
                        </article>
                    ) : (
                        <div className="mreader-empty-box">
                            <BookOpen size={34} className="mb-2 opacity-75" style={{ color: accentColor }} />
                            <h3 className="h6 fw-bold mb-2">Lector Ligero de Novelas Ligeras</h3>
                            <p className="small text-secondary mb-3">
                                Abre tus volúmenes en formato <code>.epub</code>, <code>.txt</code> o <code>.md</code> directamente en tu navegador con ajuste tipográfico, modo Sepia/Claro/Oscuro y sincronización automática con Mi Lista.
                            </p>
                            <button
                                type="button"
                                onClick={() => fileInputRef.current?.click()}
                                className="mreader-pill-btn is-active"
                            >
                                <FolderOpen size={14} />
                                <span>Seleccionar archivo .epub o .txt</span>
                            </button>
                        </div>
                    )
                ) : activeComicPages.length > 0 ? (
                    layoutMode === 'cascade' ? (
                        <div className="mreader-cascade-stream">
                            {activeComicPages.map((src, idx) => (
                                <img
                                    key={`${src}-${idx}`}
                                    src={src}
                                    alt={`Página ${idx + 1}`}
                                    loading="lazy"
                                    className="mreader-cascade-img"
                                />
                            ))}
                        </div>
                    ) : (
                        <div
                            className="mreader-paged-stage"
                            onClick={(e) => {
                                const rect = e.currentTarget.getBoundingClientRect()
                                const clickedLeft = e.clientX - rect.left < rect.width / 2
                                if (layoutMode === 'rtl') {
                                    if (clickedLeft) {
                                        setPageIndex((p) => Math.min(activeComicPages.length - 1, p + 1))
                                    } else {
                                        setPageIndex((p) => Math.max(0, p - 1))
                                    }
                                } else {
                                    if (clickedLeft) {
                                        setPageIndex((p) => Math.max(0, p - 1))
                                    } else {
                                        setPageIndex((p) => Math.min(activeComicPages.length - 1, p + 1))
                                    }
                                }
                            }}
                        >
                            <img
                                src={activeComicPages[pageIndex]}
                                alt={`Página ${pageIndex + 1} de ${activeComicPages.length}`}
                                className="mreader-paged-img"
                            />
                        </div>
                    )
                ) : (
                    <div className="mreader-empty-box">
                        <BookOpen size={34} className="mb-2 opacity-75" style={{ color: accentColor }} />
                        <h3 className="h6 fw-bold mb-2">Visor Web Ligero (Manga, Webtoon y Novelas)</h3>
                        <p className="small text-secondary mb-3">
                            100% en cliente y sin scrapers en el servidor: abre archivos locales <code>.cbz</code> / <code>.zip</code> / <code>.epub</code>, consulta capítulos públicos en MangaDex o conecta tu biblioteca personal en <strong>Suwayomi-Server</strong>.
                        </p>
                        <div className="d-flex flex-wrap justify-content-center gap-2">
                            <button
                                type="button"
                                onClick={() => fileInputRef.current?.click()}
                                className="mreader-pill-btn is-active"
                            >
                                <FolderOpen size={14} />
                                <span>Abrir .cbz / .zip / .epub</span>
                            </button>
                            {!isNovel && (
                                <>
                                    <button
                                        type="button"
                                        onClick={loadMangaDexFeed}
                                        className="mreader-pill-btn"
                                    >
                                        <Globe size={14} />
                                        <span>MangaDex API</span>
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => void loadSuwayomiLibraryOrSources(false)}
                                        className="mreader-pill-btn"
                                    >
                                        <Server size={14} />
                                        <span>Mi Suwayomi</span>
                                    </button>
                                </>
                            )}
                        </div>
                    </div>
                )}
            </div>

            {/* Barra Inferior de Progreso y Sincronización */}
            <footer className="mreader-bottombar">
                <div className="d-flex align-items-center gap-2">
                    <button
                        type="button"
                        disabled={!canPrevChapter}
                        onClick={() => handleStepChapter(-1)}
                        className="mreader-pill-btn"
                    >
                        <ChevronLeft size={13} />
                        <span>Cap. anterior</span>
                    </button>

                    {readerType === 'comic' && layoutMode !== 'cascade' && activeComicPages.length > 0 && (
                        <span className="px-2 font-mono">
                            Pág. <strong>{pageIndex + 1}</strong> / {activeComicPages.length} ({layoutMode.toUpperCase()})
                        </span>
                    )}
                </div>

                <div className="d-flex align-items-center gap-2">
                    {syncedChapterToast !== null && (
                        <span className="text-success fw-semibold d-inline-flex align-items-center gap-1">
                            <Check size={13} /> Cap. {syncedChapterToast} guardado en Mi Lista
                        </span>
                    )}

                    {onChapterProgress && (activeComicPages.length > 0 || Boolean(currentNovelChapter)) && (
                        <button
                            type="button"
                            onClick={() =>
                                recordChapterRead(
                                    activeChapterNumber,
                                    source === 'suwayomi' ? selectedSwChapterId : null
                                )
                            }
                            className="mreader-pill-btn"
                            title="Sincronizar este capítulo como leído en Mi Lista"
                        >
                            <Check size={13} />
                            <span>Marcar Cap. {activeChapterNumber} leído</span>
                        </button>
                    )}

                    <button
                        type="button"
                        disabled={!canNextChapter}
                        onClick={() => handleStepChapter(1)}
                        className="mreader-pill-btn is-active"
                    >
                        <span>Siguiente cap.</span>
                        <ChevronRight size={13} />
                    </button>
                </div>
            </footer>
        </div>
    )
}
