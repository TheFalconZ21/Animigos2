/**
 * Hooks Reactivos de Catálogo y Fichas de Manga (TanStack Query v5)
 */

import { useQuery } from '@tanstack/react-query'
import {
    fetchCatalogMangas,
    fetchMangaById,
    fetchMangaTaxonomies,
    type MangaFilterParams,
    type MangaPaginatedResponse,
    type ApiMangaDetailData,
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

export function useMangaTaxonomiesQuery() {
    return useQuery<MangaTaxonomiesResponse, Error>({
        queryKey: ['mangas', 'taxonomies'],
        queryFn: fetchMangaTaxonomies,
        staleTime: 1000 * 60 * 60,
    })
}
