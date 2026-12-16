/**
 * Hooks Reactivos de Catálogo y Fichas de Manga (TanStack Query v5)
 */

import { useQuery } from '@tanstack/react-query'
import {
    fetchCatalogMangas,
    fetchMangaById,
    fetchMangaSimilarRecommendations,
    fetchMangaTaxonomies,
    type MangaFilterParams,
    type MangaPaginatedResponse,
    type ApiMangaDetailData,
    type MangaSimilarItem,
    type MangaTaxonomiesResponse,
} from '../services/mangaApi'

export function useMangaCatalogQuery(params: MangaFilterParams = {}) {
    return useQuery<MangaPaginatedResponse, Error>({
        queryKey: ['mangas', 'catalog', params],
        queryFn: () => fetchCatalogMangas(params),
        placeholderData: (previousData) => previousData,
        staleTime: 1000 * 60 * 5,
    })
}

export function useMangaDetailQuery(mangaId: number | null, byMal = false) {
    return useQuery<ApiMangaDetailData, Error>({
        queryKey: ['mangas', 'detail', mangaId, byMal],
        queryFn: () => fetchMangaById(mangaId as number, byMal),
        enabled: Boolean(mangaId && mangaId > 0),
        staleTime: 1000 * 60 * 10,
    })
}

export function useMangaTaxonomiesQuery(formato = '') {
    return useQuery<MangaTaxonomiesResponse, Error>({
        queryKey: ['mangas', 'taxonomies', formato],
        queryFn: () => fetchMangaTaxonomies(formato),
        staleTime: 1000 * 60 * 60,
    })
}

export function useMangaSimilarRecommendationsQuery(mangaId: number | null) {
    return useQuery<MangaSimilarItem[], Error>({
        queryKey: ['mangas', 'similar-recs', mangaId],
        queryFn: () => fetchMangaSimilarRecommendations(mangaId as number),
        enabled: Boolean(mangaId && mangaId > 0),
        staleTime: 1000 * 60 * 30,
    })
}
