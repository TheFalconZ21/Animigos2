import { useEffect, useState } from 'react'
import { Loader2, Plus, Search } from 'lucide-react'
import { useMangaCatalogQuery } from '../../hooks/useManga'
import type { ApiMangaData } from '../../services/mangaApi'
import {
    ESTADOS_MANGA,
    type AddMangaPayload,
    type EstadoMangaLista,
} from '../../services/mangaListApi'
import { ESCALA_NOTAS, alFallarPoster, type Carpeta } from './mi-lista-data'
import { Dialogo } from './piezas'

export function AgregarMangaDialog({
    abierto,
    idsEnLista,
    carpetas,
    onCerrar,
    onAgregar,
}: {
    abierto: boolean
    idsEnLista: number[]
    carpetas: Carpeta[]
    onCerrar: () => void
    onAgregar: (payload: AddMangaPayload) => void
}) {
    return (
        <Dialogo abierto={abierto} onCerrar={onCerrar} etiqueta="Agregar Manga o Novela a Mi Lista" ancho={560}>
            {abierto && <Contenido idsEnLista={idsEnLista} carpetas={carpetas} onAgregar={onAgregar} />}
        </Dialogo>
    )
}

function Contenido({
    idsEnLista,
    carpetas,
    onAgregar,
}: {
    idsEnLista: number[]
    carpetas: Carpeta[]
    onAgregar: (payload: AddMangaPayload) => void
}) {
    const [busqueda, setBusqueda] = useState('')
    const [debounced, setDebounced] = useState('')
    const [elegido, setElegido] = useState<number | null>(null)
    const [estado, setEstado] = useState<EstadoMangaLista>('pendiente')
    const [nota, setNota] = useState<number | null>(null)
    const [carpetaId, setCarpetaId] = useState('')

    useEffect(() => {
        const t = window.setTimeout(() => setDebounced(busqueda.trim()), 280)
        return () => window.clearTimeout(t)
    }, [busqueda])

    const { data, isFetching: buscando } = useMangaCatalogQuery({
        q: debounced || undefined,
        page_size: 15,
    })

    const catalogo: ApiMangaData[] = data?.results || []
    const resultados = catalogo.filter((m) => !idsEnLista.includes(m.anilist_id))
    const manga = catalogo.find((m) => m.anilist_id === elegido)

    return (
        <form
            onSubmit={(e) => {
                e.preventDefault()
                if (!manga) return
                onAgregar({
                    anilist_id: manga.anilist_id,
                    mal_id: manga.mal_id ?? null,
                    status: estado,
                    score: estado === 'pendiente' ? null : nota,
                    chapters_read: estado === 'leido' && manga.chapters ? manga.chapters : 0,
                    volumes_read: estado === 'leido' && manga.volumes ? manga.volumes : 0,
                    folder_id: carpetaId || null,
                    title: manga.title,
                    image_url: manga.image_url,
                    chapters: manga.chapters ?? null,
                    volumes: manga.volumes ?? null,
                    format: manga.format,
                    country_of_origin: manga.country_of_origin,
                    manga,
                })
            }}
        >
            <div className="ml-dialog-cuerpo">
                <span className="ml-eyebrow">Mi Lista · Manga y Novelas</span>
                <h2 className="h3 mt-1 mb-3">Agregar manga o novela ligera</h2>

                <div className="ml-buscador position-relative">
                    <Search size={16} />
                    <input
                        data-autofocus
                        className="ml-input"
                        placeholder="Busca manga, manhwa o novela ligera (ej: Berserk, Solo Leveling)…"
                        value={busqueda}
                        onChange={(e) => setBusqueda(e.target.value)}
                    />
                    {buscando && (
                        <span
                            className="position-absolute end-0 me-3 text-secondary"
                            style={{ top: '50%', transform: 'translateY(-50%)' }}
                        >
                            <Loader2 size={15} style={{ animation: 'spin 1s linear infinite' }} />
                        </span>
                    )}
                </div>

                <div className="ml-resultados mt-2">
                    {resultados.map((m) => {
                        const scoreDisplay = m.score ? Number(m.score).toFixed(1) : 'S/P'
                        return (
                            <button
                                key={m.anilist_id}
                                type="button"
                                className="ml-resultado"
                                aria-pressed={elegido === m.anilist_id}
                                onClick={() => setElegido(m.anilist_id)}
                            >
                                <img src={m.image_url} alt="" loading="lazy" onError={alFallarPoster} />
                                <span style={{ minWidth: 0 }}>
                                    <span className="d-block fw-semibold text-truncate">{m.title}</span>
                                    <span className="small text-secondary">
                                        {m.subtype_display} · {m.start_year || '—'} · ★ {scoreDisplay}
                                    </span>
                                </span>
                            </button>
                        )
                    })}
                    {!buscando && resultados.length === 0 && (
                        <div className="ml-vacio py-4">
                            <div className="ml-kaomoji">(・_・;)</div>
                            No encontramos obras disponibles con esa búsqueda.
                        </div>
                    )}
                </div>

                {manga && (
                    <div className="row g-3 mt-2">
                        <div className="col-12 col-sm-4">
                            <label className="ml-label" htmlFor="ml-mg-estado">
                                Estado
                            </label>
                            <select
                                id="ml-mg-estado"
                                className="ml-select w-100"
                                value={estado}
                                onChange={(e) => setEstado(e.target.value as EstadoMangaLista)}
                            >
                                {ESTADOS_MANGA.map((st) => (
                                    <option key={st.id} value={st.id}>
                                        {st.label}
                                    </option>
                                ))}
                            </select>
                        </div>
                        <div className="col-12 col-sm-4">
                            <label className="ml-label" htmlFor="ml-mg-nota">
                                Tu nota
                            </label>
                            <select
                                id="ml-mg-nota"
                                className="ml-select w-100"
                                value={nota ?? ''}
                                disabled={estado === 'pendiente'}
                                onChange={(e) =>
                                    setNota(e.target.value === '' ? null : Number(e.target.value))
                                }
                            >
                                <option value="">Sin nota</option>
                                {Object.entries(ESCALA_NOTAS)
                                    .reverse()
                                    .map(([v, n]) => (
                                        <option key={v} value={v}>
                                            {v} · {n}
                                        </option>
                                    ))}
                            </select>
                        </div>
                        <div className="col-12 col-sm-4">
                            <label className="ml-label" htmlFor="ml-mg-carpeta">
                                Carpeta
                            </label>
                            <select
                                id="ml-mg-carpeta"
                                className="ml-select w-100"
                                value={carpetaId}
                                onChange={(e) => setCarpetaId(e.target.value)}
                            >
                                <option value="">Ninguna</option>
                                {carpetas.map((c) => (
                                    <option key={c.id} value={c.id}>
                                        {c.nombre}
                                    </option>
                                ))}
                            </select>
                        </div>
                    </div>
                )}
            </div>

            <footer className="ml-dialog-pie">
                <button type="submit" className="ml-btn ml-btn-acento" disabled={!manga}>
                    <Plus size={16} />{' '}
                    {manga
                        ? `Agregar ${manga.title.length > 26 ? 'a la lista' : manga.title}`
                        : 'Elige una obra'}
                </button>
            </footer>
        </form>
    )
}
