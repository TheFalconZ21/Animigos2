/**
 * Hook Reactivo para Gestión de Mi Lista de Manga y Novelas Ligeras.
 * Orquesta consultas, actualizaciones optimistas e invalidación de caché (incluyendo Ranking).
 */

import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '../context/AuthContext'
import {
    addMangaToMyList,
    createMyMangaFolder,
    deleteMyMangaEntry,
    deleteMyMangaFolder,
    fetchMyMangaList,
    renameMyMangaFolder,
    updateMyMangaEntry,
    type AddMangaPayload,
    type ApiUserMangaEntry,
    type MyMangaListApiResponse,
    type UpdateMangaPayload,
} from '../services/mangaListApi'
import type { Carpeta } from '../components/mi-lista/mi-lista-data'

export function useMyMangaList() {
    const { user, isAuthenticated } = useAuth()
    const queryClient = useQueryClient()
    const queryKey = ['my-manga-list', user?.id ?? 'guest']
    const [tagsLocales, setTagsLocales] = useState<string[]>([])

    const {
        data,
        isLoading,
        isError,
        error,
        refetch,
    } = useQuery<MyMangaListApiResponse, Error>({
        queryKey,
        queryFn: fetchMyMangaList,
        enabled: Boolean(user && isAuthenticated),
        staleTime: 1000 * 60 * 3,
    })

    const entries = useMemo(() => data?.entries ?? [], [data?.entries])

    const entriesByAnilistId = useMemo(() => {
        const map = new Map<number, ApiUserMangaEntry>()
        for (const e of entries) {
            if (e.anilist_id) map.set(Number(e.anilist_id), e)
        }
        return map
    }, [entries])

    const entriesByMalId = useMemo(() => {
        const map = new Map<number, ApiUserMangaEntry>()
        for (const e of entries) {
            if (e.mal_id) map.set(Number(e.mal_id), e)
        }
        return map
    }, [entries])

    const carpetas: Carpeta[] = useMemo(
        () => (data?.folders ?? []).map((f) => ({ id: f.id, nombre: f.name })),
        [data?.folders]
    )

    const serverTags: string[] = useMemo(
        () => (data?.tags ?? []).map((t) => t.tag.replace(/^#/, '')),
        [data?.tags]
    )

    const tags: string[] = useMemo(
        () => Array.from(new Set([...serverTags, ...tagsLocales])),
        [serverTags, tagsLocales]
    )

    const addMutation = useMutation({
        mutationFn: (payload: AddMangaPayload) => addMangaToMyList(payload),
        onMutate: async (newPayload: AddMangaPayload) => {
            await queryClient.cancelQueries({ queryKey })
            const previousData = queryClient.getQueryData<MyMangaListApiResponse>(queryKey)

            if (previousData) {
                const nowIso = new Date().toISOString()
                const subtype =
                    newPayload.format === 'NOVEL'
                        ? 'NOVEL'
                        : newPayload.format === 'ONE_SHOT'
                          ? 'ONE_SHOT'
                          : newPayload.country_of_origin === 'KR'
                            ? 'MANHWA'
                            : newPayload.country_of_origin === 'CN'
                              ? 'MANHUA'
                              : 'MANGA'
                const optimistic: ApiUserMangaEntry = {
                    id: `temp-manga-${Date.now()}`,
                    anilist_id: newPayload.anilist_id,
                    mal_id: newPayload.mal_id ?? null,
                    status: newPayload.status ?? 'pendiente',
                    score: newPayload.score ?? null,
                    chapters_read: newPayload.chapters_read ?? 0,
                    volumes_read: newPayload.volumes_read ?? 0,
                    is_favorite: newPayload.is_favorite ?? false,
                    folder_id: newPayload.folder_id ?? null,
                    folder_name: null,
                    tags: newPayload.tags ?? [],
                    notes: newPayload.notes ?? '',
                    manga: {
                        anilist_id: newPayload.anilist_id,
                        mal_id: newPayload.mal_id ?? null,
                        title: newPayload.title || newPayload.manga?.title || 'Guardando...',
                        synopsis: newPayload.manga?.synopsis || '',
                        image_url: newPayload.image_url || newPayload.manga?.image_url || '',
                        popularity: newPayload.manga?.popularity || 0,
                        favourites: newPayload.manga?.favourites || 0,
                        trending: newPayload.manga?.trending || 0,
                        format: newPayload.format || newPayload.manga?.format || 'MANGA',
                        country_of_origin: newPayload.country_of_origin || newPayload.manga?.country_of_origin || 'JP',
                        subtype,
                        subtype_display: newPayload.manga?.subtype_display || 'Manga',
                        status: newPayload.manga?.status || 'RELEASING',
                        status_display: newPayload.manga?.status_display || 'En publicación',
                        chapters: newPayload.chapters ?? newPayload.manga?.chapters ?? null,
                        volumes: newPayload.volumes ?? newPayload.manga?.volumes ?? null,
                        start_year: newPayload.manga?.start_year ?? null,
                        genres: newPayload.manga?.genres || [],
                        score: newPayload.manga?.score ?? null,
                    },
                    created_at: nowIso,
                    updated_at: nowIso,
                }
                queryClient.setQueryData<MyMangaListApiResponse>(queryKey, {
                    ...previousData,
                    entries: [
                        optimistic,
                        ...previousData.entries.filter((e) => e.anilist_id !== newPayload.anilist_id),
                    ],
                })
            }

            return { previousData }
        },
        onError: (_err, _vars, context) => {
            if (context?.previousData) {
                queryClient.setQueryData(queryKey, context.previousData)
            }
        },
        onSettled: () => {
            queryClient.invalidateQueries({ queryKey })
            queryClient.invalidateQueries({ queryKey: ['user-ranking'] })
        },
    })

    const updateMutation = useMutation({
        mutationFn: ({ entryId, payload }: { entryId: string; payload: UpdateMangaPayload }) =>
            updateMyMangaEntry(entryId, payload),
        onMutate: async ({ entryId, payload }) => {
            await queryClient.cancelQueries({ queryKey })
            const previousData = queryClient.getQueryData<MyMangaListApiResponse>(queryKey)

            if (previousData) {
                queryClient.setQueryData<MyMangaListApiResponse>(queryKey, {
                    ...previousData,
                    entries: previousData.entries.map((entry) =>
                        entry.id === entryId
                            ? {
                                  ...entry,
                                  status: payload.status ?? entry.status,
                                  score: payload.score !== undefined ? payload.score : entry.score,
                                  chapters_read:
                                      payload.chapters_read !== undefined ? payload.chapters_read : entry.chapters_read,
                                  volumes_read:
                                      payload.volumes_read !== undefined ? payload.volumes_read : entry.volumes_read,
                                  is_favorite:
                                      payload.is_favorite !== undefined ? payload.is_favorite : entry.is_favorite,
                                  folder_id:
                                      payload.folder_id !== undefined ? payload.folder_id : entry.folder_id,
                                  tags: payload.tags ?? entry.tags,
                                  notes: payload.notes !== undefined ? payload.notes : entry.notes,
                                  updated_at: new Date().toISOString(),
                              }
                            : entry
                    ),
                })
            }

            return { previousData }
        },
        onError: (_err, _vars, context) => {
            if (context?.previousData) {
                queryClient.setQueryData(queryKey, context.previousData)
            }
        },
        onSettled: () => {
            queryClient.invalidateQueries({ queryKey })
            queryClient.invalidateQueries({ queryKey: ['user-ranking'] })
        },
    })

    const deleteMutation = useMutation({
        mutationFn: (entryId: string) => deleteMyMangaEntry(entryId),
        onMutate: async (entryId: string) => {
            await queryClient.cancelQueries({ queryKey })
            const previousData = queryClient.getQueryData<MyMangaListApiResponse>(queryKey)

            if (previousData) {
                queryClient.setQueryData<MyMangaListApiResponse>(queryKey, {
                    ...previousData,
                    entries: previousData.entries.filter((e) => e.id !== entryId),
                })
            }

            return { previousData }
        },
        onError: (_err, _vars, context) => {
            if (context?.previousData) {
                queryClient.setQueryData(queryKey, context.previousData)
            }
        },
        onSettled: () => {
            queryClient.invalidateQueries({ queryKey })
            queryClient.invalidateQueries({ queryKey: ['user-ranking'] })
        },
    })

    const createFolderMutation = useMutation({
        mutationFn: (name: string) => createMyMangaFolder(name),
        onSettled: () => queryClient.invalidateQueries({ queryKey }),
    })

    const renameFolderMutation = useMutation({
        mutationFn: ({ id, name }: { id: string; name: string }) => renameMyMangaFolder(id, name),
        onSettled: () => queryClient.invalidateQueries({ queryKey }),
    })

    const deleteFolderMutation = useMutation({
        mutationFn: (id: string) => deleteMyMangaFolder(id),
        onSettled: () => queryClient.invalidateQueries({ queryKey }),
    })

    const agregarManga = async (payload: AddMangaPayload) => {
        return addMutation.mutateAsync(payload)
    }

    const actualizarManga = async (anilistId: number, payload: UpdateMangaPayload) => {
        const entry = entriesByAnilistId.get(Number(anilistId))
        if (!entry) return
        await updateMutation.mutateAsync({ entryId: entry.id, payload })
    }

    const quitarManga = async (anilistId: number) => {
        const entry = entriesByAnilistId.get(Number(anilistId))
        if (!entry) return
        await deleteMutation.mutateAsync(entry.id)
    }

    const incrementarCapitulo = async (anilistId: number, step = 1) => {
        const entry = entriesByAnilistId.get(Number(anilistId))
        if (!entry) return
        const maxCh = entry.manga.chapters || 99999
        const nextCh = Math.max(0, Math.min(maxCh, (entry.chapters_read || 0) + step))
        const completed = Boolean(entry.manga.chapters && nextCh >= entry.manga.chapters)
        const nextStatus = completed
            ? 'leido'
            : entry.status === 'pendiente' && nextCh > 0
              ? 'leyendo'
              : entry.status
        await updateMutation.mutateAsync({
            entryId: entry.id,
            payload: { chapters_read: nextCh, status: nextStatus },
        })
    }

    const crearCarpeta = async (nombre: string) => {
        await createFolderMutation.mutateAsync(nombre)
    }

    const renombrarCarpeta = async (id: string, nombre: string) => {
        await renameFolderMutation.mutateAsync({ id, name: nombre })
    }

    const eliminarCarpeta = async (id: string) => {
        await deleteFolderMutation.mutateAsync(id)
    }

    const crearTag = (nuevoTag: string) => {
        const limpio = nuevoTag.replace(/^#/, '').trim()
        if (limpio && !tags.includes(limpio)) {
            setTagsLocales((prev) => [...prev, limpio])
        }
    }

    const eliminarTag = async (tagToRemove: string) => {
        setTagsLocales((prev) => prev.filter((t) => t !== tagToRemove))
        const conTag = entries.filter((e) => (e.tags || []).includes(tagToRemove))
        for (const e of conTag) {
            await updateMutation.mutateAsync({
                entryId: e.id,
                payload: { tags: (e.tags || []).filter((t) => t !== tagToRemove) },
            })
        }
    }

    return {
        entries,
        entriesByAnilistId,
        entriesByMalId,
        carpetas,
        tags,
        stats: data?.stats,
        cargando: isLoading,
        errorCarga: isError ? error.message : null,
        refetch,
        agregarManga,
        actualizarManga,
        quitarManga,
        incrementarCapitulo,
        crearCarpeta,
        renombrarCarpeta,
        eliminarCarpeta,
        crearTag,
        eliminarTag,
    }
}
