/**
 * Hook del Tablón Social.
 * Reúne feed (amigos / comunidad), actividad "viendo/leyendo ahora", noticias y salas
 * con TanStack Query y expone mutaciones para publicar recomendaciones, pedidos,
 * encuestas, colecciones, metas grupales e hitos.
 */

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '../context/AuthContext'
import {
    fetchFeed,
    fetchFriendsWatching,
    publicarRecomendacion,
    publicarBusqueda,
    publicarEncuesta,
    publicarColeccion,
    importarColeccion,
    publicarMetaAmigos,
    actualizarMetaAmigos,
    publicarHito,
    votarEncuesta,
    alternarAgradecimiento,
    type Actividad,
    type AmigoActivoAhora,
    type AnimeResumen,
    type AutorActividad,
    type ColeccionItem,
    type FeedScope,
    type MediaKind,
    type NuevaRecomendacion,
} from '../services/feedApi'
import { fetchNews, type Noticia } from '../services/newsApi'
import { fetchAllRooms, type RoomSummary } from '../services/watchPartyApi'
import { searchCatalogAnimes } from '../services/userListApi'
import { fetchCatalogMangas, getMangaDisplayTitle } from '../services/mangaApi'

const CLAVE_FEED_BASE = ['tablon', 'feed']

// Búsqueda en el catálogo real de Anime o Manga/Novela
export function useBuscarObrasCatalogo(texto: string, mediaKind: MediaKind = 'anime') {
    const q = texto.trim()
    return useQuery<AnimeResumen[], Error>({
        queryKey: ['tablon', 'buscar', mediaKind, q],
        enabled: q.length >= 2,
        staleTime: 1000 * 60 * 5,
        queryFn: async () => {
            if (mediaKind === 'anime') {
                const list = await searchCatalogAnimes(q, 8)
                return list.map((a) => ({
                    malId: a.mal_id,
                    titulo: a.title,
                    imagenUrl: a.image_url,
                    nota: a.score === null || a.score === undefined ? null : Number(a.score),
                    generos: a.genres ?? [],
                    mediaKind: 'anime' as const,
                }))
            }
            const res = await fetchCatalogMangas({
                q,
                formato: mediaKind === 'novel' ? 'NOVEL' : undefined,
                page: 1,
                page_size: 8,
                ordering: 'popularity',
            })
            return (res.results ?? []).map((m) => ({
                malId: m.anilist_id || m.id || 0,
                anilistId: m.anilist_id || m.id || 0,
                titulo: getMangaDisplayTitle(m),
                imagenUrl: m.image_url || '',
                nota: m.score === null || m.score === undefined ? null : Number(m.score),
                generos: m.genres ?? [],
                mediaKind: (m.format || '').toUpperCase() === 'NOVEL' ? 'novel' : 'manga',
            }))
        },
    })
}

export function useBuscarAnimes(texto: string) {
    return useBuscarObrasCatalogo(texto, 'anime')
}

export function useTablon(scope: FeedScope = 'friends') {
    const { user, isAuthenticated } = useAuth()
    const queryClient = useQueryClient()

    const feed = useQuery<Actividad[], Error>({
        queryKey: [...CLAVE_FEED_BASE, scope],
        queryFn: () => fetchFeed(scope),
        staleTime: 1000 * 30,
    })

    const friendsWatching = useQuery<{ friends_count: number; items: AmigoActivoAhora[] }, Error>({
        queryKey: ['tablon', 'friends-watching'],
        queryFn: fetchFriendsWatching,
        enabled: isAuthenticated,
        staleTime: 1000 * 45,
    })

    const noticias = useQuery<Noticia[], Error>({
        queryKey: ['tablon', 'noticias'],
        queryFn: fetchNews,
        staleTime: 1000 * 60 * 15,
    })

    const salas = useQuery<RoomSummary[], Error>({
        queryKey: ['salas'],
        queryFn: () => fetchAllRooms(),
        staleTime: 1000 * 60,
    })

    const autor: AutorActividad = {
        id: String(user?.id ?? 'invitado'),
        nombre: user?.display_name || user?.username || 'Tú',
        usuario: user?.username ?? 'invitado',
        avatarUrl: user?.avatar_url || '',
    }

    const refrescarFeed = () => queryClient.invalidateQueries({ queryKey: CLAVE_FEED_BASE })

    const recomendar = useMutation({
        mutationFn: (datos: NuevaRecomendacion) => publicarRecomendacion(autor, datos),
        onSettled: refrescarFeed,
    })
    const buscar = useMutation({
        mutationFn: ({
            pedido,
            referencia,
            generos,
            tags,
            referenciasAnimes,
            mediaKind,
        }: {
            pedido: string
            referencia?: string
            generos?: string[]
            tags?: string[]
            referenciasAnimes?: AnimeResumen[]
            mediaKind?: MediaKind
        }) => publicarBusqueda(autor, pedido, referencia, generos, tags, referenciasAnimes, mediaKind || 'anime'),
        onSettled: refrescarFeed,
    })
    const encuesta = useMutation({
        mutationFn: ({ pregunta, opciones }: { pregunta: string; opciones: AnimeResumen[] }) =>
            publicarEncuesta(autor, pregunta, opciones),
        onSettled: refrescarFeed,
    })
    const coleccion = useMutation({
        mutationFn: (datos: { titulo: string; descripcion?: string; mediaKind: MediaKind; items: ColeccionItem[] }) =>
            publicarColeccion(autor, datos),
        onSettled: refrescarFeed,
    })
    const importarCol = useMutation({
        mutationFn: (actividadId: string) => importarColeccion(actividadId),
        onSettled: () => {
            refrescarFeed()
            queryClient.invalidateQueries({ queryKey: ['my-list'] })
            queryClient.invalidateQueries({ queryKey: ['my-manga-list'] })
        },
    })
    const meta = useMutation({
        mutationFn: (datos: {
            titulo: string
            descripcion?: string
            mediaKind: MediaKind
            mediaId?: number | null
            imagenUrl?: string
            obraTitulo?: string
            meta: number
            unidad: string
            progresoInicial?: number
        }) => publicarMetaAmigos(autor, datos),
        onSettled: refrescarFeed,
    })
    const actualizarMeta = useMutation({
        mutationFn: ({ actividadId, delta, progreso }: { actividadId: string; delta?: number; progreso?: number }) =>
            actualizarMetaAmigos(actividadId, { delta, progreso }),
        onSettled: refrescarFeed,
    })
    const hito = useMutation({
        mutationFn: (datos: { titulo: string; descripcion: string; icono?: 'trofeo' | 'amistad' | 'estrella' }) =>
            publicarHito(autor, datos),
        onSettled: refrescarFeed,
    })
    const votar = useMutation({
        mutationFn: ({ actividadId, opcionId }: { actividadId: string; opcionId: string }) =>
            votarEncuesta(actividadId, opcionId),
        onSettled: refrescarFeed,
    })
    const agradecer = useMutation({
        mutationFn: (actividadId: string) => alternarAgradecimiento(actividadId),
        onSettled: refrescarFeed,
    })

    return {
        autor,
        actividades: feed.data ?? [],
        cargandoFeed: feed.isLoading,
        errorFeed: feed.isError ? feed.error.message : null,
        amigosActivos: friendsWatching.data?.items ?? [],
        amigosCount: friendsWatching.data?.friends_count ?? 0,
        cargandoAmigosActivos: friendsWatching.isLoading,
        noticias: noticias.data ?? [],
        cargandoNoticias: noticias.isLoading,
        errorNoticias: noticias.isError ? noticias.error.message : null,
        refrescarNoticias: () => noticias.refetch(),
        actualizandoNoticias: noticias.isFetching,
        salas: salas.data ?? [],
        cargandoSalas: salas.isLoading,
        errorSalas: salas.isError ? salas.error.message : null,
        publicarRecomendacion: recomendar.mutateAsync,
        publicarBusqueda: buscar.mutateAsync,
        publicarEncuesta: encuesta.mutateAsync,
        publicarColeccion: coleccion.mutateAsync,
        importarColeccion: importarCol.mutateAsync,
        publicarMetaAmigos: meta.mutateAsync,
        actualizarMetaAmigos: actualizarMeta.mutateAsync,
        publicarHito: hito.mutateAsync,
        votarEncuesta: (actividadId: string, opcionId: string) => votar.mutate({ actividadId, opcionId }),
        agradecer: (actividadId: string) => agradecer.mutate(actividadId),
    }
}
