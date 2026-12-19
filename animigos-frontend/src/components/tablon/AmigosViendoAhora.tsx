import { BookmarkCheck, BookmarkPlus, BookOpen, Tv, Users } from 'lucide-react'
import type { AmigoActivoAhora } from '../../services/feedApi'
import { alFallarPoster } from '../mi-lista/mi-lista-data'
import { navigate } from '../../utils/navigation'

interface AmigosViendoAhoraProps {
    items: AmigoActivoAhora[]
    friendsCount: number
    cargando: boolean
    enListaAnime: (malId: number) => boolean
    enListaManga: (anilistId: number) => boolean
    onGuardar: (item: AmigoActivoAhora) => void
}

function getRutaObra(item: AmigoActivoAhora): string {
    if (item.mediaKind === 'novel') return `/novela/${item.mediaId}`
    if (item.mediaKind === 'manga') return `/manga/${item.mediaId}`
    return `/anime/${item.mediaId}`
}

export function AmigosViendoAhora({
    items,
    friendsCount,
    cargando,
    enListaAnime,
    enListaManga,
    onGuardar,
}: AmigosViendoAhoraProps) {
    if (cargando) {
        return (
            <div className="tb-activos-ahora mb-3">
                <div className="tb-activos-head">
                    <span className="tb-activos-title">
                        <Users size={15} /> Qué están viendo y leyendo tus amigos
                    </span>
                </div>
                <div className="tb-esqueleto" style={{ height: 92, borderRadius: 12 }} />
            </div>
        )
    }

    if (items.length === 0) {
        return (
            <div className="tb-activos-ahora mb-3">
                <div className="tb-activos-head">
                    <span className="tb-activos-title">
                        <Users size={15} /> Qué están viendo y leyendo tus amigos
                    </span>
                </div>
                <p className="small text-secondary mb-0">
                    {friendsCount === 0
                        ? 'Agrega amigos desde tu perfil o comunidad para ver aquí qué animes, mangas y novelas están siguiendo.'
                        : 'Tus amigos aún no tienen obras en “Viendo” o “Leyendo” por ahora.'}
                </p>
            </div>
        )
    }

    return (
        <section className="tb-activos-ahora mb-3" aria-label="Qué están viendo y leyendo tus amigos ahora">
            <div className="tb-activos-head">
                <span className="tb-activos-title">
                    <Users size={15} /> Qué están viendo y leyendo ahora
                </span>
                <span className="small text-secondary">{items.length} en curso</span>
            </div>

            <div className="tb-activos-scroll">
                {items.map((item) => {
                    const isAnime = item.mediaKind === 'anime'
                    const enLista = isAnime ? enListaAnime(item.mediaId) : enListaManga(item.mediaId)
                    const progressText = item.total
                        ? `${item.progress}/${item.total} ${item.unitLabel}`
                        : `${item.progress} ${item.unitLabel}`

                    return (
                        <article key={item.id} className="tb-activo-card">
                            <button
                                type="button"
                                className="tb-activo-poster-btn"
                                onClick={() => navigate(getRutaObra(item))}
                                title={`Abrir ficha de ${item.title}`}
                            >
                                <img src={item.imageUrl} alt={item.title} loading="lazy" onError={alFallarPoster} />
                                <span className={`tb-activo-kind ${isAnime ? 'is-anime' : 'is-manga'}`}>
                                    {isAnime ? <Tv size={10} /> : <BookOpen size={10} />}
                                    {item.mediaKind === 'novel' ? 'NL' : isAnime ? 'Anime' : 'Manga'}
                                </span>
                            </button>

                            <div className="tb-activo-body">
                                <div className="tb-activo-user">
                                    {item.user.avatarUrl ? (
                                        <img src={item.user.avatarUrl} alt="" className="tb-activo-avatar" loading="lazy" />
                                    ) : (
                                        <span className="tb-activo-avatar tb-avatar-inicial">
                                            {(item.user.nombre || item.user.usuario || '?').charAt(0).toUpperCase()}
                                        </span>
                                    )}
                                    <span className="text-truncate">{item.user.nombre || item.user.usuario}</span>
                                </div>

                                <button
                                    type="button"
                                    className="tb-activo-titulo"
                                    onClick={() => navigate(getRutaObra(item))}
                                    title={item.title}
                                >
                                    {item.title}
                                </button>

                                <div className="tb-activo-meta">
                                    <strong>{progressText}</strong>
                                    <span>· {item.creadoHace}</span>
                                </div>

                                <button
                                    type="button"
                                    className={`tb-activo-save ${enLista ? 'is-saved' : ''}`}
                                    disabled={enLista}
                                    onClick={() => onGuardar(item)}
                                >
                                    {enLista ? (
                                        <>
                                            <BookmarkCheck size={12} /> En tu lista
                                        </>
                                    ) : (
                                        <>
                                            <BookmarkPlus size={12} /> Añadir
                                        </>
                                    )}
                                </button>
                            </div>
                        </article>
                    )
                })}
            </div>
        </section>
    )
}
