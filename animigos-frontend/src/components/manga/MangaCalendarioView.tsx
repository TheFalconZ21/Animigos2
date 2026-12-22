import React, { useEffect, useMemo, useState } from 'react'
import {
    Bell,
    BookmarkCheck,
    CalendarDays,
    ChevronLeft,
    ChevronRight,
    Clapperboard,
    Clock,
    LayoutList,
    Pause,
    Play,
    Sparkles,
    Square,
    Star,
} from 'lucide-react'
import {
    fetchMangaCalendar,
    fetchMyMangaList,
    upsertMyMangaEntry,
    type ApiMangaData,
    type MangaCalendarMonth,
    type MangaCalendarResponse,
    type MangaMonthlyReleaseItem,
} from '../../services/mangaApi'
import { DIAS_KANJI, DIAS_NOMBRE } from '../../shared/tiempo'
import { useAuth } from '../../context/AuthContext'
import { useThemeAccent } from '../../hooks/useThemeAccent'
import { alFallarPoster } from '../mi-lista/mi-lista-data'
import '../mi-lista/mi-lista.css'
import '../calendario/calendario.css'

interface MangaCalendarioViewProps {
    mode?: 'manga' | 'novel'
    onOpenMangaDetail: (mangaId: number) => void
}

type Vista = 'lista' | 'individual'

const FORMAT_FILTERS = [
    { id: '', label: 'Todos' },
    { id: 'MANGA', label: 'Manga (JP)' },
    { id: 'MANHWA', label: 'Manhwa (KR)' },
    { id: 'MANHUA', label: 'Manhua (CN)' },
    { id: 'PORNHWA', label: '🔞 Pornhwa (+18)' },
]

function jsDayToBackendWeekday(jsDay: number): number {
    return jsDay === 0 ? 6 : jsDay - 1
}

function parseIsoLocalDate(iso: string): Date {
    const [y, m, d] = iso.split('-').map(Number)
    return new Date(y, (m || 1) - 1, d || 1)
}

function daysUntilLabel(iso: string): string {
    const target = parseIsoLocalDate(iso)
    const today = new Date()
    today.setHours(0, 0, 0, 0)
    const diff = Math.round((target.getTime() - today.getTime()) / 86400000)
    if (diff <= 0) return 'Hoy'
    if (diff === 1) return 'Mañana'
    return `En ${diff} días`
}

const fmtFullDate = new Intl.DateTimeFormat('es', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
})

export const MangaCalendarioView: React.FC<MangaCalendarioViewProps> = ({
    mode = 'manga',
    onOpenMangaDetail,
}) => {
    const isNovel = mode === 'novel'
    const { isAuthenticated } = useAuth()
    const { acento } = useThemeAccent()

    const [pestana, setPestana] = useState<'semana' | 'lanzamientos'>('semana')
    const [vista, setVista] = useState<Vista>('lista')
    const [formato, setFormato] = useState('')
    const [soloMiLista, setSoloMiLista] = useState(false)
    const [data, setData] = useState<MangaCalendarResponse | null>(null)
    const [cargando, setCargando] = useState(true)
    const [error, setError] = useState<string | null>(null)

    const [myMangaIds, setMyMangaIds] = useState<Set<number>>(new Set())
    const [waitingIds, setWaitingIds] = useState<Set<number>>(new Set())

    const [indiceActual, setIndiceActual] = useState(0)
    const [pausadoManual, setPausadoManual] = useState(false)
    const [pausadoHover, setPausadoHover] = useState(false)

    // --- MANGA: próximos 7 días desde Hoy ---
    const diasSemana = useMemo(() => {
        const hoy = new Date()
        hoy.setHours(0, 0, 0, 0)
        return Array.from({ length: 7 }, (_, i) => {
            const fecha = new Date(hoy)
            fecha.setDate(hoy.getDate() + i)
            const weekday = jsDayToBackendWeekday(fecha.getDay())
            const dayData = data?.days.find((d) => d.weekday === weekday)
            return {
                clave: fecha.toDateString(),
                fecha,
                weekday,
                items: dayData?.items || [],
            }
        })
    }, [data])

    const [elegido, setElegido] = useState<string>(() => {
        const hoy = new Date()
        hoy.setHours(0, 0, 0, 0)
        return hoy.toDateString()
    })

    // --- NOVELAS LIGERAS: próximos 6 meses ---
    const mesesNovela: MangaCalendarMonth[] = useMemo(() => data?.months || [], [data])
    const [mesElegido, setMesElegido] = useState<string>('')

    useEffect(() => {
        if (isNovel && mesesNovela.length > 0 && !mesesNovela.some((m) => m.month_key === mesElegido)) {
            setMesElegido(mesesNovela[0].month_key)
        }
    }, [isNovel, mesesNovela, mesElegido])

    useEffect(() => {
        let active = true
        setCargando(true)
        setError(null)
        const activeFormato = isNovel ? 'NOVEL' : formato
        fetchMangaCalendar(activeFormato, activeFormato === 'PORNHWA')
            .then((res) => {
                if (active) setData(res)
            })
            .catch((err) => {
                if (active) setError(err instanceof Error ? err.message : 'Error cargando calendario')
            })
            .finally(() => {
                if (active) setCargando(false)
            })
        return () => {
            active = false
        }
    }, [formato, isNovel])

    useEffect(() => {
        if (!isAuthenticated) {
            setMyMangaIds(new Set())
            setWaitingIds(new Set())
            return
        }
        let active = true
        fetchMyMangaList(mode)
            .then((res) => {
                if (!active) return
                const allIds = new Set<number>()
                const waitIds = new Set<number>()
                res.entries.forEach((e) => {
                    if (e.manga_id) allIds.add(e.manga_id)
                    if (e.anilist_id) allIds.add(e.anilist_id)
                    if (e.status === 'esperando') {
                        if (e.manga_id) waitIds.add(e.manga_id)
                        if (e.anilist_id) waitIds.add(e.anilist_id)
                    }
                })
                setMyMangaIds(allIds)
                setWaitingIds(waitIds)
            })
            .catch(() => {})
        return () => {
            active = false
        }
    }, [isAuthenticated, mode])

    const isEnMiLista = (m: ApiMangaData) =>
        Boolean((m.id && myMangaIds.has(m.id)) || (m.anilist_id && myMangaIds.has(m.anilist_id)))

    const isEsperando = (m: ApiMangaData) =>
        Boolean((m.id && waitingIds.has(m.id)) || (m.anilist_id && waitingIds.has(m.anilist_id)))

    const filtrar = <T extends ApiMangaData>(items: T[]): T[] =>
        soloMiLista ? items.filter((m) => isEnMiLista(m)) : items

    const diaActual = diasSemana.find((d) => d.clave === elegido) ?? diasSemana[0]
    const listaSemana = filtrar(diaActual.items)

    const mesActual = mesesNovela.find((m) => m.month_key === mesElegido) ?? mesesNovela[0] ?? null
    const listaMes = filtrar(mesActual?.items || [])

    const totalVolumenesMeses = useMemo(
        () => mesesNovela.reduce((acc, m) => acc + m.items.length, 0),
        [mesesNovela]
    )

    const siguienteManga = useMemo(() => {
        for (const d of diasSemana) {
            if (d.items.length > 0) return { item: d.items[0], dia: d }
        }
        return null
    }, [diasSemana])

    const siguienteNovela: { item: MangaMonthlyReleaseItem; mes: MangaCalendarMonth } | null =
        useMemo(() => {
            for (const mes of mesesNovela) {
                if (mes.items.length > 0) return { item: mes.items[0], mes }
            }
            return null
        }, [mesesNovela])

    const activeListLength = isNovel ? listaMes.length : listaSemana.length

    useEffect(() => {
        setIndiceActual(0)
    }, [diaActual.clave, mesElegido, soloMiLista, activeListLength, isNovel])

    const estaPausado = pausadoManual || pausadoHover
    useEffect(() => {
        if (pestana !== 'semana' || vista !== 'individual' || estaPausado || activeListLength <= 1) {
            return
        }
        const timer = setInterval(() => {
            setIndiceActual((prev) => (prev + 1) % activeListLength)
        }, 10000)
        return () => clearInterval(timer)
    }, [pestana, vista, estaPausado, activeListLength])

    const indiceSeguro = activeListLength > 0 ? Math.min(indiceActual, activeListLength - 1) : 0

    const irAnterior = () => {
        if (activeListLength <= 1) return
        setIndiceActual((prev) => (prev - 1 + activeListLength) % activeListLength)
    }

    const irSiguiente = () => {
        if (activeListLength <= 1) return
        setIndiceActual((prev) => (prev + 1) % activeListLength)
    }

    const handleMarcarEsperando = async (m: ApiMangaData) => {
        if (!isAuthenticated) {
            const dialog = document.getElementById('loginDialog') as HTMLDialogElement | null
            dialog?.showModal()
            return
        }
        try {
            await upsertMyMangaEntry({
                manga_id: m.id,
                anilist_id: m.anilist_id,
                status: 'esperando',
            })
            setMyMangaIds((prev) => {
                const next = new Set(prev)
                if (m.id) next.add(m.id)
                if (m.anilist_id) next.add(m.anilist_id)
                return next
            })
            setWaitingIds((prev) => {
                const next = new Set(prev)
                if (m.id) next.add(m.id)
                if (m.anilist_id) next.add(m.anilist_id)
                return next
            })
        } catch (err) {
            console.error(err)
        }
    }

    const openDetail = (m: ApiMangaData) => onOpenMangaDetail(m.anilist_id || m.id || 0)

    const upcoming = data?.upcoming || []
    const totalSemana = data?.total_releasing || 0

    const renderNovelReleaseRow = (m: MangaMonthlyReleaseItem, shortMonth: string) => {
        const esperando = isEsperando(m)
        const mio = isEnMiLista(m)
        const relDate = parseIsoLocalDate(m.release_date)
        const fullDateLabel = fmtFullDate.format(relDate)

        return (
            <li
                key={`${m.id || m.anilist_id}-${m.release_date}`}
                className={`cal-lanzamiento cal-lanzamiento-interactive ${
                    esperando ? 'cal-lanzamiento-esperando' : ''
                }`}
                onClick={() => openDetail(m)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        openDetail(m)
                    }
                }}
                title="Haz clic para ver detalles del volumen"
            >
                {/* Hoja japonesa 日めくり con el día exacto en que sale el volumen */}
                <div className="cal-himekuri" aria-hidden="true">
                    <span className="cal-himekuri-mes">{shortMonth}</span>
                    <span className="cal-himekuri-dia">{m.release_day}</span>
                    <span className="cal-himekuri-kanji" lang="ja">
                        {DIAS_KANJI[relDate.getDay()]}
                    </span>
                </div>

                <img
                    className="cal-poster"
                    src={m.image_url}
                    alt=""
                    loading="lazy"
                    onError={alFallarPoster}
                />

                <div className="cal-info">
                    <span className="cal-titulo">{m.title}</span>
                    <span className="cal-meta">
                        <span className="cal-formato">{m.volume_label}</span>
                        {m.authors_data?.[0]?.name && <span>{m.authors_data[0].name}</span>}
                        {m.score && (
                            <span>★ {Number(m.score).toFixed(2)}</span>
                        )}
                        {mio && (
                            <span
                                className="cal-tuya"
                                style={{
                                    color: esperando
                                        ? 'var(--ml-esperando, #38bdf8)'
                                        : undefined,
                                    borderColor: esperando
                                        ? 'rgba(56, 189, 248, 0.3)'
                                        : undefined,
                                }}
                            >
                                <BookmarkCheck size={12} />
                                {esperando ? 'Esperando volumen' : 'En tu lista'}
                            </span>
                        )}
                    </span>
                    <span className="cal-fecha-texto" style={{ textTransform: 'capitalize' }}>
                        {fullDateLabel}
                    </span>
                </div>

                <div className="cal-lanzamiento-acciones">
                    <span className="cal-estado me-2">{daysUntilLabel(m.release_date)}</span>
                    <button
                        type="button"
                        className={`cal-btn-esperar ${esperando ? 'cal-btn-esperando-activo' : ''}`}
                        onClick={(e) => {
                            e.stopPropagation()
                            handleMarcarEsperando(m)
                        }}
                    >
                        {esperando ? (
                            <>
                                <Clock size={13} />
                                <span>Esperando</span>
                            </>
                        ) : (
                            <>
                                <Bell size={13} />
                                <span>Esperar volumen</span>
                            </>
                        )}
                    </button>
                </div>
            </li>
        )
    }

    return (
        <section
            className="ml-root cal-root"
            style={{ '--ml-acento': acento } as React.CSSProperties}
        >
            <div className="container pb-5">
                {/* Cabecera idéntica a Calendario.tsx */}
                <header className="ml-header cal-header">
                    <div className="ml-header-info">
                        <span className="ml-eyebrow">Calendario</span>
                        <h1 className="ml-titulo">
                            {isNovel ? 'Calendario de novelas ligeras' : 'Calendario de manga'}
                        </h1>
                        <p className="ml-sub">
                            {isNovel ? (
                                <>
                                    <strong>{totalVolumenesMeses}</strong> volúmenes programados en
                                    los próximos 6 meses
                                    <br />
                                    Las novelas ligeras se lanzan por tomo/volumen cada pocos meses.
                                </>
                            ) : (
                                <>
                                    <strong>{totalSemana}</strong> publicaciones activas esta semana
                                    · <strong>{upcoming.length}</strong> lanzamientos próximos
                                    <br />
                                    Sincronizado con AniList, MangaDex y MangaUpdates.
                                </>
                            )}
                        </p>
                    </div>

                    {/* Ficha: lo próximo en salir */}
                    <aside className="ml-ficha-lista" aria-label="Lo próximo en salir">
                        <div className="ml-ficha-lista-cuerpo">
                            <span className="ml-label mb-2">
                                {isNovel ? 'Próximo volumen en salir' : 'Lo próximo en salir'}
                            </span>
                            {isNovel ? (
                                siguienteNovela ? (
                                    <div
                                        className="cal-siguiente cal-siguiente-interactive"
                                        onClick={() => openDetail(siguienteNovela.item)}
                                        role="button"
                                        tabIndex={0}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter' || e.key === ' ') {
                                                e.preventDefault()
                                                openDetail(siguienteNovela.item)
                                            }
                                        }}
                                        title="Haz clic para ver detalles de la novela"
                                    >
                                        <img
                                            src={siguienteNovela.item.image_url}
                                            alt=""
                                            onError={alFallarPoster}
                                        />
                                        <div style={{ minWidth: 0 }}>
                                            <div className="ml-ficha-porcentaje cal-cuenta">
                                                {daysUntilLabel(siguienteNovela.item.release_date)}
                                            </div>
                                            <div className="cal-siguiente-titulo">
                                                {siguienteNovela.item.title}
                                            </div>
                                            <div className="small">
                                                {siguienteNovela.item.volume_label} ·{' '}
                                                {siguienteNovela.item.release_day}{' '}
                                                {siguienteNovela.mes.short_label}
                                            </div>
                                        </div>
                                    </div>
                                ) : (
                                    <p className="small mb-0">
                                        {cargando
                                            ? 'Cargando…'
                                            : 'No hay volúmenes próximos registrados.'}
                                    </p>
                                )
                            ) : siguienteManga ? (
                                <div
                                    className="cal-siguiente cal-siguiente-interactive"
                                    onClick={() => openDetail(siguienteManga.item)}
                                    role="button"
                                    tabIndex={0}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter' || e.key === ' ') {
                                            e.preventDefault()
                                            openDetail(siguienteManga.item)
                                        }
                                    }}
                                    title="Haz clic para ver detalles y evaluar agregar a Mi Lista"
                                >
                                    <img
                                        src={siguienteManga.item.image_url}
                                        alt=""
                                        onError={alFallarPoster}
                                    />
                                    <div style={{ minWidth: 0 }}>
                                        <div className="ml-ficha-porcentaje cal-cuenta">
                                            {siguienteManga.item.latest_chapter
                                                ? `Cap. ${siguienteManga.item.latest_chapter}`
                                                : DIAS_NOMBRE[siguienteManga.dia.fecha.getDay()]}
                                        </div>
                                        <div className="cal-siguiente-titulo">
                                            {siguienteManga.item.title}
                                        </div>
                                        <div className="small">
                                            {siguienteManga.item.subtype_display} ·{' '}
                                            {siguienteManga.item.score
                                                ? `★ ${Number(siguienteManga.item.score).toFixed(2)}`
                                                : 'En publicación'}
                                        </div>
                                    </div>
                                </div>
                            ) : (
                                <p className="small mb-0">
                                    {cargando
                                        ? 'Cargando…'
                                        : 'No hay publicaciones activas registradas.'}
                                </p>
                            )}
                        </div>
                        <span className="ml-lomo" lang="ja" aria-hidden="true">
                            {isNovel ? '小説表' : '連載表'}
                        </span>
                    </aside>

                    <div className="ml-header-tabs">
                        <div className="ml-tabs" role="tablist" aria-label="Secciones del calendario">
                            <button
                                type="button"
                                role="tab"
                                className="ml-tab"
                                aria-selected={pestana === 'semana'}
                                onClick={() => setPestana('semana')}
                            >
                                <CalendarDays size={15} />{' '}
                                {isNovel ? 'Por mes' : 'Esta semana'}{' '}
                                <span className="ml-tab-num">
                                    {isNovel ? totalVolumenesMeses : totalSemana}
                                </span>
                            </button>
                            <button
                                type="button"
                                role="tab"
                                className="ml-tab"
                                aria-selected={pestana === 'lanzamientos'}
                                onClick={() => setPestana('lanzamientos')}
                            >
                                <Clapperboard size={15} />{' '}
                                {isNovel ? 'Próximos 6 meses' : 'Próximos lanzamientos'}{' '}
                                <span className="ml-tab-num">
                                    {isNovel ? mesesNovela.length : upcoming.length}
                                </span>
                            </button>
                        </div>
                    </div>
                </header>

                {/* =========================================================
                    MODO NOVELAS LIGERAS: CALENDARIO MENSUAL DE VOLÚMENES
                   ========================================================= */}
                {isNovel ? (
                    pestana === 'semana' ? (
                        <div className="ml-panel">
                            {cargando && (
                                <div
                                    className="tb-esqueleto"
                                    style={{ height: 260 }}
                                    aria-label="Cargando calendario mensual"
                                />
                            )}
                            {error && !cargando && (
                                <div className="ml-vacio">
                                    <div className="ml-kaomoji">(´・ω・`)</div>
                                    No pudimos cargar el calendario de volúmenes. Inténtalo en un
                                    rato.
                                </div>
                            )}

                            {!cargando && !error && (
                                <>
                                    {/* Tira de 6 meses (mismo estilo visual .cal-tira que la tira de días) */}
                                    <div
                                        className="cal-tira"
                                        style={{ gridTemplateColumns: 'repeat(6, minmax(0, 1fr))' }}
                                        role="tablist"
                                        aria-label="Meses de lanzamiento"
                                    >
                                        {mesesNovela.map((mes) => {
                                            const filtrados = filtrar(mes.items)
                                            return (
                                                <button
                                                    key={mes.month_key}
                                                    type="button"
                                                    role="tab"
                                                    className="cal-dia"
                                                    aria-selected={
                                                        mes.month_key === mesActual?.month_key
                                                    }
                                                    onClick={() => setMesElegido(mes.month_key)}
                                                >
                                                    <span className="cal-dia-kanji" lang="ja">
                                                        {mes.kanji}
                                                    </span>
                                                    <span className="cal-dia-nombre">
                                                        {mes.short_label}
                                                    </span>
                                                    <span className="cal-dia-num">{mes.year}</span>
                                                    <span className="cal-dia-cuenta">
                                                        {filtrados.length} vol.
                                                    </span>
                                                    <span
                                                        className="cal-dia-portadas"
                                                        aria-hidden="true"
                                                    >
                                                        {filtrados.slice(0, 3).map((m) => (
                                                            <img
                                                                key={m.id || m.anilist_id}
                                                                src={m.image_url}
                                                                alt=""
                                                                loading="lazy"
                                                            />
                                                        ))}
                                                    </span>
                                                </button>
                                            )
                                        })}
                                    </div>

                                    {/* Controles Lista / Individual + Solo de mi lista */}
                                    <div className="cal-controles mt-3">
                                        <div
                                            className="ml-segmentado"
                                            role="group"
                                            aria-label="Modo de visualización"
                                        >
                                            <button
                                                type="button"
                                                aria-pressed={vista === 'lista'}
                                                onClick={() => setVista('lista')}
                                            >
                                                <LayoutList size={14} /> Lista
                                            </button>
                                            <button
                                                type="button"
                                                aria-pressed={vista === 'individual'}
                                                onClick={() => setVista('individual')}
                                            >
                                                <Square size={14} /> Individual
                                            </button>
                                        </div>

                                        <button
                                            type="button"
                                            className="ml-chip"
                                            aria-pressed={soloMiLista}
                                            onClick={() => setSoloMiLista(!soloMiLista)}
                                        >
                                            <BookmarkCheck size={14} /> Solo de mi lista
                                        </button>
                                    </div>

                                    {mesActual && (
                                        <h2 className="cal-dia-titulo">
                                            <span lang="ja">{mesActual.kanji}</span>{' '}
                                            {mesActual.label}
                                            <span>
                                                {listaMes.length}{' '}
                                                {listaMes.length === 1 ? 'volumen' : 'volúmenes'}
                                            </span>
                                        </h2>
                                    )}

                                    {listaMes.length === 0 ? (
                                        <div className="ml-vacio py-4">
                                            <div className="ml-kaomoji">( ˘ω˘ )</div>
                                            {soloMiLista
                                                ? 'Ninguna novela ligera de tu lista tiene volumen programado este mes.'
                                                : 'No hay volúmenes programados para este mes.'}
                                        </div>
                                    ) : vista === 'lista' ? (
                                        <ol className="cal-lanzamientos">
                                            {listaMes.map((m) =>
                                                renderNovelReleaseRow(
                                                    m,
                                                    mesActual?.short_label || ''
                                                )
                                            )}
                                        </ol>
                                    ) : (
                                        (() => {
                                            const itemActual = listaMes[indiceSeguro]
                                            if (!itemActual) return null
                                            const mio = isEnMiLista(itemActual)
                                            const relDate = parseIsoLocalDate(
                                                itemActual.release_date
                                            )
                                            return (
                                                <div
                                                    className="cal-individual-wrap"
                                                    onMouseEnter={() => setPausadoHover(true)}
                                                    onMouseLeave={() => setPausadoHover(false)}
                                                >
                                                    <article
                                                        key={itemActual.id || itemActual.anilist_id}
                                                        className={`cal-individual-card ${
                                                            mio ? 'cal-mia' : ''
                                                        }`}
                                                    >
                                                        {listaMes.length > 1 && (
                                                            <div
                                                                className="cal-ind-progress-track"
                                                                aria-hidden="true"
                                                            >
                                                                <div
                                                                    key={`${itemActual.id}-${indiceSeguro}-${
                                                                        pausadoManual ? 'p' : 'r'
                                                                    }`}
                                                                    className={`cal-ind-progress-fill ${
                                                                        estaPausado
                                                                            ? 'is-paused'
                                                                            : ''
                                                                    }`}
                                                                />
                                                            </div>
                                                        )}

                                                        <div className="cal-ind-body">
                                                            <div
                                                                className="cal-ind-poster-wrap"
                                                                onClick={() =>
                                                                    openDetail(itemActual)
                                                                }
                                                                role="button"
                                                                tabIndex={0}
                                                            >
                                                                <img
                                                                    src={itemActual.image_url}
                                                                    alt={itemActual.title}
                                                                    className="cal-ind-poster"
                                                                    onError={alFallarPoster}
                                                                />
                                                            </div>

                                                            <div className="cal-ind-info">
                                                                <div className="cal-ind-badges">
                                                                    <span className="cal-ind-counter">
                                                                        {indiceSeguro + 1} /{' '}
                                                                        {listaMes.length}
                                                                    </span>
                                                                    <span className="cal-hito">
                                                                        {itemActual.volume_label}
                                                                    </span>
                                                                    {mio && (
                                                                        <span className="cal-tuya">
                                                                            <BookmarkCheck
                                                                                size={12}
                                                                            />{' '}
                                                                            En tu lista
                                                                        </span>
                                                                    )}
                                                                </div>

                                                                <h3
                                                                    className="cal-ind-title"
                                                                    onClick={() =>
                                                                        openDetail(itemActual)
                                                                    }
                                                                >
                                                                    {itemActual.title}
                                                                </h3>

                                                                <div className="cal-ind-meta-grid">
                                                                    <div className="cal-ind-meta-box">
                                                                        <span className="cal-ind-meta-label">
                                                                            Fecha de salida
                                                                        </span>
                                                                        <strong
                                                                            className="cal-ind-meta-val"
                                                                            style={{
                                                                                textTransform:
                                                                                    'capitalize',
                                                                            }}
                                                                        >
                                                                            {fmtFullDate.format(
                                                                                relDate
                                                                            )}
                                                                        </strong>
                                                                    </div>
                                                                    <div className="cal-ind-meta-box">
                                                                        <span className="cal-ind-meta-label">
                                                                            Cuenta regresiva
                                                                        </span>
                                                                        <strong className="cal-ind-meta-val">
                                                                            <Clock size={13} />{' '}
                                                                            {daysUntilLabel(
                                                                                itemActual.release_date
                                                                            )}
                                                                        </strong>
                                                                    </div>
                                                                    <div className="cal-ind-meta-box">
                                                                        <span className="cal-ind-meta-label">
                                                                            Puntuación
                                                                        </span>
                                                                        <strong className="cal-ind-meta-val">
                                                                            {itemActual.score
                                                                                ? `★ ${Number(itemActual.score).toFixed(2)}`
                                                                                : 'N/A'}
                                                                        </strong>
                                                                    </div>
                                                                </div>

                                                                <div className="cal-ind-cta-row">
                                                                    <button
                                                                        type="button"
                                                                        className="ml-btn ml-btn-acento ml-btn-sm"
                                                                        onClick={() =>
                                                                            openDetail(itemActual)
                                                                        }
                                                                    >
                                                                        <Sparkles size={14} /> Ver
                                                                        ficha y detalles
                                                                    </button>
                                                                </div>
                                                            </div>
                                                        </div>

                                                        <footer className="cal-ind-footer">
                                                            <div className="cal-ind-nav-group">
                                                                <button
                                                                    type="button"
                                                                    className="cal-ind-ctrl-btn"
                                                                    onClick={irAnterior}
                                                                    disabled={listaMes.length <= 1}
                                                                >
                                                                    <ChevronLeft size={16} />
                                                                    <span>Anterior</span>
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    className="cal-ind-ctrl-btn is-icon"
                                                                    onClick={() =>
                                                                        setPausadoManual((p) => !p)
                                                                    }
                                                                    disabled={listaMes.length <= 1}
                                                                >
                                                                    {pausadoManual ? (
                                                                        <Play size={14} />
                                                                    ) : (
                                                                        <Pause size={14} />
                                                                    )}
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    className="cal-ind-ctrl-btn"
                                                                    onClick={irSiguiente}
                                                                    disabled={listaMes.length <= 1}
                                                                >
                                                                    <span>Siguiente</span>
                                                                    <ChevronRight size={16} />
                                                                </button>
                                                            </div>

                                                            <div className="cal-ind-dots">
                                                                {listaMes
                                                                    .slice(0, 14)
                                                                    .map((item, idx) => (
                                                                        <button
                                                                            key={
                                                                                item.id ||
                                                                                item.anilist_id
                                                                            }
                                                                            type="button"
                                                                            aria-selected={
                                                                                idx === indiceSeguro
                                                                            }
                                                                            className={`cal-ind-dot ${
                                                                                idx === indiceSeguro
                                                                                    ? 'is-active'
                                                                                    : ''
                                                                            }`}
                                                                            onClick={() =>
                                                                                setIndiceActual(idx)
                                                                            }
                                                                        />
                                                                    ))}
                                                            </div>

                                                            <span className="cal-ind-auto-hint">
                                                                {listaMes.length <= 1
                                                                    ? '1 volumen este mes'
                                                                    : estaPausado
                                                                      ? 'Pausado'
                                                                      : 'Siguiente en 10s'}
                                                            </span>
                                                        </footer>
                                                    </article>
                                                </div>
                                            )
                                        })()
                                    )}
                                </>
                            )}
                        </div>
                    ) : (
                        /* Pestaña 2 en Novelas: Todos los 6 meses agrupados (idéntico a ProximosLanzamientos.tsx) */
                        <div className="ml-panel">
                            {cargando ? (
                                <div className="tb-esqueleto" style={{ height: 260 }} />
                            ) : mesesNovela.length === 0 ? (
                                <div className="ml-vacio">
                                    No hay volúmenes programados por ahora.
                                </div>
                            ) : (
                                mesesNovela.map((mes) => {
                                    const itemsMes = filtrar(mes.items)
                                    if (itemsMes.length === 0) return null
                                    return (
                                        <section key={mes.month_key} className="cal-mes">
                                            <h2 className="cal-mes-titulo">{mes.label}</h2>
                                            <ol className="cal-lanzamientos">
                                                {itemsMes.map((m) =>
                                                    renderNovelReleaseRow(m, mes.short_label)
                                                )}
                                            </ol>
                                        </section>
                                    )
                                })
                            )}
                        </div>
                    )
                ) : (
                    /* =========================================================
                        MODO MANGA / MANHWA / MANHUA: CALENDARIO SEMANAL
                       ========================================================= */
                    <>
                        {pestana === 'semana' && (
                            <div className="ml-panel">
                                {cargando && (
                                    <div
                                        className="tb-esqueleto"
                                        style={{ height: 260 }}
                                        aria-label="Cargando horario"
                                    />
                                )}
                                {error && !cargando && (
                                    <div className="ml-vacio">
                                        <div className="ml-kaomoji">(´・ω・`)</div>
                                        No pudimos cargar el horario de publicaciones. Inténtalo en
                                        un rato.
                                    </div>
                                )}

                                {!cargando && !error && (
                                    <>
                                        <div
                                            className="cal-tira"
                                            role="tablist"
                                            aria-label="Días de la semana"
                                        >
                                            {diasSemana.map((d, i) => {
                                                const filtrados = filtrar(d.items)
                                                return (
                                                    <button
                                                        key={d.clave}
                                                        type="button"
                                                        role="tab"
                                                        className="cal-dia"
                                                        aria-selected={d.clave === diaActual.clave}
                                                        onClick={() => setElegido(d.clave)}
                                                    >
                                                        <span className="cal-dia-kanji" lang="ja">
                                                            {DIAS_KANJI[d.fecha.getDay()]}
                                                        </span>
                                                        <span className="cal-dia-nombre">
                                                            {i === 0
                                                                ? 'Hoy'
                                                                : DIAS_NOMBRE[
                                                                      d.fecha.getDay()
                                                                  ].slice(0, 3)}
                                                        </span>
                                                        <span className="cal-dia-num">
                                                            {d.fecha.getDate()}
                                                        </span>
                                                        <span className="cal-dia-cuenta">
                                                            {filtrados.length} pub.
                                                        </span>
                                                        <span
                                                            className="cal-dia-portadas"
                                                            aria-hidden="true"
                                                        >
                                                            {filtrados.slice(0, 3).map((m) => (
                                                                <img
                                                                    key={m.id || m.anilist_id}
                                                                    src={m.image_url}
                                                                    alt=""
                                                                    loading="lazy"
                                                                />
                                                            ))}
                                                        </span>
                                                    </button>
                                                )
                                            })}
                                        </div>

                                        <div className="cal-controles mt-3">
                                            <div className="d-flex flex-wrap align-items-center gap-2">
                                                <div
                                                    className="ml-segmentado"
                                                    role="group"
                                                    aria-label="Modo de visualización"
                                                >
                                                    <button
                                                        type="button"
                                                        aria-pressed={vista === 'lista'}
                                                        onClick={() => setVista('lista')}
                                                    >
                                                        <LayoutList size={14} /> Lista
                                                    </button>
                                                    <button
                                                        type="button"
                                                        aria-pressed={vista === 'individual'}
                                                        onClick={() => setVista('individual')}
                                                    >
                                                        <Square size={14} /> Individual
                                                    </button>
                                                </div>

                                                <button
                                                    type="button"
                                                    className="ml-chip"
                                                    aria-pressed={soloMiLista}
                                                    onClick={() => setSoloMiLista(!soloMiLista)}
                                                >
                                                    <BookmarkCheck size={14} /> Solo de mi lista
                                                </button>
                                            </div>

                                            <div className="ml-chips" role="group" aria-label="Filtrar por formato">
                                                {FORMAT_FILTERS.map((f) => (
                                                    <button
                                                        key={f.id || 'all'}
                                                        type="button"
                                                        className="ml-chip"
                                                        aria-pressed={formato === f.id}
                                                        onClick={() => setFormato(f.id)}
                                                    >
                                                        {f.label}
                                                    </button>
                                                ))}
                                            </div>
                                        </div>

                                        <h2 className="cal-dia-titulo">
                                            <span lang="ja">
                                                {DIAS_KANJI[diaActual.fecha.getDay()]}曜日
                                            </span>{' '}
                                            {DIAS_NOMBRE[diaActual.fecha.getDay()]}{' '}
                                            {diaActual.fecha.getDate()}
                                            <span>
                                                {listaSemana.length}{' '}
                                                {listaSemana.length === 1
                                                    ? 'publicación'
                                                    : 'publicaciones'}
                                            </span>
                                        </h2>

                                        {listaSemana.length === 0 ? (
                                            <div className="ml-vacio py-4">
                                                <div className="ml-kaomoji">( ˘ω˘ )</div>
                                                {soloMiLista
                                                    ? 'Ninguna obra de tu lista se publica este día.'
                                                    : 'No hay publicaciones registradas este día.'}
                                            </div>
                                        ) : vista === 'lista' ? (
                                            <ol className="cal-emisiones">
                                                {listaSemana.map((m) => {
                                                    const mio = isEnMiLista(m)
                                                    return (
                                                        <li
                                                            key={m.id || m.anilist_id}
                                                            className={`cal-emision cal-emision-interactive ${
                                                                mio ? 'cal-mia' : ''
                                                            }`}
                                                            onClick={() => openDetail(m)}
                                                            role="button"
                                                            tabIndex={0}
                                                            onKeyDown={(evt) => {
                                                                if (
                                                                    evt.key === 'Enter' ||
                                                                    evt.key === ' '
                                                                ) {
                                                                    evt.preventDefault()
                                                                    openDetail(m)
                                                                }
                                                            }}
                                                        >
                                                            <time className="cal-hora">
                                                                <strong>
                                                                    {m.latest_chapter
                                                                        ? `Cap. ${m.latest_chapter}`
                                                                        : m.rank
                                                                          ? `#${m.rank}`
                                                                          : 'Activo'}
                                                                </strong>
                                                                <span>{m.subtype_display}</span>
                                                            </time>
                                                            <img
                                                                className="cal-poster"
                                                                src={m.image_url}
                                                                alt=""
                                                                loading="lazy"
                                                                onError={alFallarPoster}
                                                            />
                                                            <div className="cal-info">
                                                                <span className="cal-titulo">
                                                                    {m.title}
                                                                </span>
                                                                <span className="cal-meta">
                                                                    {m.chapters
                                                                        ? `${m.chapters} capítulos`
                                                                        : m.latest_chapter
                                                                          ? `Último: Cap. ${m.latest_chapter}`
                                                                          : 'En publicación'}
                                                                    {m.authors_data?.[0]?.name && (
                                                                        <span>
                                                                            {' '}
                                                                            ·{' '}
                                                                            {
                                                                                m.authors_data[0]
                                                                                    .name
                                                                            }
                                                                        </span>
                                                                    )}
                                                                    {mio && (
                                                                        <span className="cal-tuya">
                                                                            <BookmarkCheck
                                                                                size={12}
                                                                            />{' '}
                                                                            En tu lista
                                                                        </span>
                                                                    )}
                                                                </span>
                                                            </div>
                                                            <span className="cal-estado">
                                                                {m.score ? (
                                                                    <>
                                                                        <Star
                                                                            size={12}
                                                                            fill="#facc15"
                                                                            color="#facc15"
                                                                        />{' '}
                                                                        {Number(m.score).toFixed(2)}
                                                                    </>
                                                                ) : (
                                                                    <>
                                                                        <Clock size={12} /> En curso
                                                                    </>
                                                                )}
                                                            </span>
                                                        </li>
                                                    )
                                                })}
                                            </ol>
                                        ) : (
                                            (() => {
                                                const itemActual = listaSemana[indiceSeguro]
                                                if (!itemActual) return null
                                                const mio = isEnMiLista(itemActual)
                                                return (
                                                    <div
                                                        className="cal-individual-wrap"
                                                        onMouseEnter={() => setPausadoHover(true)}
                                                        onMouseLeave={() => setPausadoHover(false)}
                                                    >
                                                        <article
                                                            key={
                                                                itemActual.id ||
                                                                itemActual.anilist_id
                                                            }
                                                            className={`cal-individual-card ${
                                                                mio ? 'cal-mia' : ''
                                                            }`}
                                                        >
                                                            {listaSemana.length > 1 && (
                                                                <div
                                                                    className="cal-ind-progress-track"
                                                                    aria-hidden="true"
                                                                >
                                                                    <div
                                                                        key={`${itemActual.id}-${indiceSeguro}-${
                                                                            pausadoManual
                                                                                ? 'p'
                                                                                : 'r'
                                                                        }`}
                                                                        className={`cal-ind-progress-fill ${
                                                                            estaPausado
                                                                                ? 'is-paused'
                                                                                : ''
                                                                        }`}
                                                                    />
                                                                </div>
                                                            )}

                                                            <div className="cal-ind-body">
                                                                <div
                                                                    className="cal-ind-poster-wrap"
                                                                    onClick={() =>
                                                                        openDetail(itemActual)
                                                                    }
                                                                    role="button"
                                                                    tabIndex={0}
                                                                >
                                                                    <img
                                                                        src={itemActual.image_url}
                                                                        alt={itemActual.title}
                                                                        className="cal-ind-poster"
                                                                        onError={alFallarPoster}
                                                                    />
                                                                </div>

                                                                <div className="cal-ind-info">
                                                                    <div className="cal-ind-badges">
                                                                        <span className="cal-ind-counter">
                                                                            {indiceSeguro + 1} /{' '}
                                                                            {listaSemana.length}
                                                                        </span>
                                                                        <span className="cal-hito">
                                                                            {
                                                                                itemActual.subtype_display
                                                                            }
                                                                        </span>
                                                                        {mio && (
                                                                            <span className="cal-tuya">
                                                                                <BookmarkCheck
                                                                                    size={12}
                                                                                />{' '}
                                                                                En tu lista
                                                                            </span>
                                                                        )}
                                                                    </div>

                                                                    <h3
                                                                        className="cal-ind-title"
                                                                        onClick={() =>
                                                                            openDetail(itemActual)
                                                                        }
                                                                    >
                                                                        {itemActual.title}
                                                                    </h3>

                                                                    <div className="cal-ind-meta-grid">
                                                                        <div className="cal-ind-meta-box">
                                                                            <span className="cal-ind-meta-label">
                                                                                Último capítulo
                                                                            </span>
                                                                            <strong className="cal-ind-meta-val">
                                                                                {itemActual.latest_chapter
                                                                                    ? `Cap. ${itemActual.latest_chapter}`
                                                                                    : itemActual.chapters
                                                                                      ? `${itemActual.chapters} caps`
                                                                                      : 'En curso'}
                                                                            </strong>
                                                                        </div>
                                                                        <div className="cal-ind-meta-box">
                                                                            <span className="cal-ind-meta-label">
                                                                                Puntuación
                                                                            </span>
                                                                            <strong className="cal-ind-meta-val">
                                                                                {itemActual.score
                                                                                    ? `★ ${Number(itemActual.score).toFixed(2)}`
                                                                                    : 'N/A'}
                                                                            </strong>
                                                                        </div>
                                                                        <div className="cal-ind-meta-box">
                                                                            <span className="cal-ind-meta-label">
                                                                                Autor
                                                                            </span>
                                                                            <strong className="cal-ind-meta-val">
                                                                                {itemActual
                                                                                    .authors_data?.[0]
                                                                                    ?.name ||
                                                                                    itemActual.subtype_display}
                                                                            </strong>
                                                                        </div>
                                                                    </div>

                                                                    <div className="cal-ind-cta-row">
                                                                        <button
                                                                            type="button"
                                                                            className="ml-btn ml-btn-acento ml-btn-sm"
                                                                            onClick={() =>
                                                                                openDetail(
                                                                                    itemActual
                                                                                )
                                                                            }
                                                                        >
                                                                            <Sparkles size={14} />{' '}
                                                                            Ver ficha y detalles
                                                                        </button>
                                                                    </div>
                                                                </div>
                                                            </div>

                                                            <footer className="cal-ind-footer">
                                                                <div className="cal-ind-nav-group">
                                                                    <button
                                                                        type="button"
                                                                        className="cal-ind-ctrl-btn"
                                                                        onClick={irAnterior}
                                                                        disabled={
                                                                            listaSemana.length <= 1
                                                                        }
                                                                    >
                                                                        <ChevronLeft size={16} />
                                                                        <span>Anterior</span>
                                                                    </button>
                                                                    <button
                                                                        type="button"
                                                                        className="cal-ind-ctrl-btn is-icon"
                                                                        onClick={() =>
                                                                            setPausadoManual(
                                                                                (p) => !p
                                                                            )
                                                                        }
                                                                        disabled={
                                                                            listaSemana.length <= 1
                                                                        }
                                                                    >
                                                                        {pausadoManual ? (
                                                                            <Play size={14} />
                                                                        ) : (
                                                                            <Pause size={14} />
                                                                        )}
                                                                    </button>
                                                                    <button
                                                                        type="button"
                                                                        className="cal-ind-ctrl-btn"
                                                                        onClick={irSiguiente}
                                                                        disabled={
                                                                            listaSemana.length <= 1
                                                                        }
                                                                    >
                                                                        <span>Siguiente</span>
                                                                        <ChevronRight size={16} />
                                                                    </button>
                                                                </div>

                                                                <div className="cal-ind-dots">
                                                                    {listaSemana
                                                                        .slice(0, 14)
                                                                        .map((item, idx) => (
                                                                            <button
                                                                                key={
                                                                                    item.id ||
                                                                                    item.anilist_id
                                                                                }
                                                                                type="button"
                                                                                aria-selected={
                                                                                    idx ===
                                                                                    indiceSeguro
                                                                                }
                                                                                className={`cal-ind-dot ${
                                                                                    idx ===
                                                                                    indiceSeguro
                                                                                        ? 'is-active'
                                                                                        : ''
                                                                                }`}
                                                                                onClick={() =>
                                                                                    setIndiceActual(
                                                                                        idx
                                                                                    )
                                                                                }
                                                                            />
                                                                        ))}
                                                                </div>

                                                                <span className="cal-ind-auto-hint">
                                                                    {listaSemana.length <= 1
                                                                        ? '1 publicación hoy'
                                                                        : estaPausado
                                                                          ? 'Pausado'
                                                                          : 'Siguiente en 10s'}
                                                                </span>
                                                            </footer>
                                                        </article>
                                                    </div>
                                                )
                                            })()
                                        )}
                                    </>
                                )}
                            </div>
                        )}

                        {pestana === 'lanzamientos' && (
                            <div className="ml-panel">
                                {cargando ? (
                                    <div className="tb-esqueleto" style={{ height: 260 }} />
                                ) : upcoming.length === 0 ? (
                                    <div className="ml-vacio">
                                        <div className="ml-kaomoji">( ˘ω˘ )</div>
                                        No hay lanzamientos próximos confirmados por ahora.
                                    </div>
                                ) : (
                                    <section className="cal-mes">
                                        <h2 className="cal-mes-titulo">Próximos estrenos</h2>
                                        <ol className="cal-lanzamientos">
                                            {upcoming.map((m) => {
                                                const esperando = isEsperando(m)
                                                const mio = isEnMiLista(m)
                                                return (
                                                    <li
                                                        key={m.id || m.anilist_id}
                                                        className={`cal-lanzamiento cal-lanzamiento-interactive ${
                                                            esperando
                                                                ? 'cal-lanzamiento-esperando'
                                                                : ''
                                                        }`}
                                                        onClick={() => openDetail(m)}
                                                        role="button"
                                                        tabIndex={0}
                                                    >
                                                        <div
                                                            className="cal-himekuri"
                                                            aria-hidden="true"
                                                        >
                                                            <span className="cal-himekuri-mes">
                                                                Pronto
                                                            </span>
                                                            <span className="cal-himekuri-dia">
                                                                {m.start_year || '—'}
                                                            </span>
                                                            <span
                                                                className="cal-himekuri-kanji"
                                                                lang="ja"
                                                            >
                                                                新
                                                            </span>
                                                        </div>

                                                        <img
                                                            className="cal-poster"
                                                            src={m.image_url}
                                                            alt=""
                                                            loading="lazy"
                                                            onError={alFallarPoster}
                                                        />

                                                        <div className="cal-info">
                                                            <span className="cal-titulo">
                                                                {m.title}
                                                            </span>
                                                            <span className="cal-meta">
                                                                <span className="cal-formato">
                                                                    {m.subtype_display}
                                                                </span>
                                                                {m.authors_data?.[0]?.name && (
                                                                    <span>
                                                                        {m.authors_data[0].name}
                                                                    </span>
                                                                )}
                                                                {(m.genres || [])
                                                                    .slice(0, 2)
                                                                    .map((g) => (
                                                                        <span key={g}>{g}</span>
                                                                    ))}
                                                                {mio && (
                                                                    <span className="cal-tuya">
                                                                        <BookmarkCheck size={12} />
                                                                        {esperando
                                                                            ? 'Esperando estreno'
                                                                            : 'En tu lista'}
                                                                    </span>
                                                                )}
                                                            </span>
                                                        </div>

                                                        <div className="cal-lanzamiento-acciones">
                                                            <button
                                                                type="button"
                                                                className={`cal-btn-esperar ${
                                                                    esperando
                                                                        ? 'cal-btn-esperando-activo'
                                                                        : ''
                                                                }`}
                                                                onClick={(e) => {
                                                                    e.stopPropagation()
                                                                    handleMarcarEsperando(m)
                                                                }}
                                                            >
                                                                {esperando ? (
                                                                    <>
                                                                        <Clock size={13} />
                                                                        <span>Esperando</span>
                                                                    </>
                                                                ) : (
                                                                    <>
                                                                        <Bell size={13} />
                                                                        <span>Esperar estreno</span>
                                                                    </>
                                                                )}
                                                            </button>
                                                        </div>
                                                    </li>
                                                )
                                            })}
                                        </ol>
                                    </section>
                                )}
                            </div>
                        )}
                    </>
                )}
            </div>
        </section>
    )
}
