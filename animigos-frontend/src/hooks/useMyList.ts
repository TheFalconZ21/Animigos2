/**
 * Hook Reactivo para Gestión de Mi Lista (Pilar 1.2 y 4.3 de la Directiva de Arquitectura).
 * Orquesta la sincronización en segundo plano, deduplicación de consultas,
 * actualizaciones optimistas con rollback automático e invalidación de caché con TanStack Query.
 */

import { useState, useMemo } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '../context/AuthContext'
import {
    fetchMyList,
    addAnimeToMyList,
    deleteMyListEntry,
    createMyListFolder,
    renameMyListFolder,
    deleteMyListFolder,
    type MyListApiResponse,
    type ApiAnimeData,
    type ApiUserFolder,
    type ApiTagCount,
    type ApiUserListEntry,
    type AddAnimePayload,
    type UpdateAnimePayload,
} from '../services/userListApi'
import {
    enqueueEntryUpdate,
    cancelPendingEntryUpdate,
    hasPendingEntryUpdates,
    promoteTempEntryId,
    isTempEntryId,
} from '../utils/entryUpdateQueue'
import {
    apiEntryToFila,
    type FilaLista,
    type Carpeta,
    type EntradaLista,
} from '../components/mi-lista/mi-lista-data'

export function useMyList() {
    const { user, isAuthenticated } = useAuth()
    const queryClient = useQueryClient()
    const queryKey = ['my-list', user?.id ?? 'guest']
    const [tagsLocales, setTagsLocales] = useState<string[]>([])

    // 1. Consulta Reactiva con TanStack Query
    const {
        data,
        isLoading,
        isError,
        error,
        refetch,
    } = useQuery<MyListApiResponse, Error>({
        queryKey,
        queryFn: fetchMyList,
        enabled: Boolean(user && isAuthenticated),
        staleTime: 1000 * 60 * 3, // 3 minutos de caché activa
    })

    // Mapeo derivado seguro (memoizado para evitar re-renders infinitos en efectos dependientes)
    const filas: FilaLista[] = useMemo(
        () => (data?.entries ?? []).map(apiEntryToFila),
        [data?.entries]
    )
    const carpetas: Carpeta[] = useMemo(
        () =>
            (data?.folders ?? []).map((f: ApiUserFolder) => ({
                id: f.id,
                nombre: f.name,
            })),
        [data?.folders]
    )
    const serverTags: string[] = useMemo(
        () => (data?.tags ?? []).map((t: ApiTagCount) => t.tag.replace(/^#/, '')),
        [data?.tags]
    )

    const tags: string[] = useMemo(() => {
        const set = new Set([...serverTags, ...tagsLocales])
        return Array.from(set)
    }, [serverTags, tagsLocales])

    // 2. Mutación: Agregar Anime (con Actualización Optimista y promoción segura de ID temporal)
    const addMutation = useMutation({
        mutationFn: (payload: AddAnimePayload) => addAnimeToMyList(payload),
        onMutate: async (newPayload: AddAnimePayload) => {
            void queryClient.cancelQueries({ queryKey })
            const previousData = queryClient.getQueryData<MyListApiResponse>(queryKey)
            const tempId = `temp-${newPayload.mal_id}-${Date.now()}`

            if (previousData) {
                // Inserción preliminar optimista
                queryClient.setQueryData<MyListApiResponse>(queryKey, {
                    ...previousData,
                    entries: [
                        {
                            id: tempId,
                            mal_id: newPayload.mal_id,
                            status: newPayload.status ?? 'pendiente',
                            score: newPayload.score ?? null,
                            episodes_watched: newPayload.episodes_watched ?? 0,
                            is_favorite: newPayload.is_favorite ?? false,
                            folder_id: newPayload.folder_id ?? null,
                            folder_name: null,
                            tags: newPayload.tags ?? [],
                            notes: newPayload.notes ?? '',
                            anime: {
                                mal_id: newPayload.mal_id,
                                title: newPayload.title || 'Guardando...',
                                image_url: newPayload.image_url || '',
                                episodes: newPayload.episodes ?? null,
                                genres: [],
                            },
                            created_at: new Date().toISOString(),
                            updated_at: new Date().toISOString(),
                        },
                        ...previousData.entries.filter((e: ApiUserListEntry) => e.mal_id !== newPayload.mal_id),
                    ],
                })
            }

            return { previousData, tempId }
        },
        onSuccess: (createdEntry, _vars, context) => {
            const tempId = context?.tempId
            // Reemplazar el ID temporal por el ID real en caché conservando cualquier edición
            // optimista que el usuario haya hecho mientras se creaba la entrada
            queryClient.setQueryData<MyListApiResponse>(queryKey, (current) => {
                if (!current) return current
                const existingTemp = tempId
                    ? current.entries.find((e) => e.id === tempId)
                    : current.entries.find((e) => Number(e.mal_id) === Number(createdEntry.mal_id))

                const mergedEntry: ApiUserListEntry = existingTemp
                    ? {
                          ...createdEntry,
                          id: createdEntry.id,
                          status: existingTemp.status,
                          score: existingTemp.score,
                          episodes_watched: existingTemp.episodes_watched,
                          is_favorite: existingTemp.is_favorite,
                          folder_id: existingTemp.folder_id,
                          tags: existingTemp.tags,
                          notes: existingTemp.notes,
                      }
                    : createdEntry

                const filtered = current.entries.filter(
                    (e) =>
                        e.id !== tempId &&
                        e.id !== createdEntry.id &&
                        Number(e.mal_id) !== Number(createdEntry.mal_id)
                )
                return {
                    ...current,
                    entries: [mergedEntry, ...filtered],
                }
            })

            // Promover cualquier PATCH encolado bajo `tempId` al ID real del servidor
            if (tempId) {
                promoteTempEntryId(tempId, createdEntry.id)
            }
        },
        onError: (err, _vars, context) => {
            if (context?.tempId) {
                cancelPendingEntryUpdate(context.tempId, err)
            }
            if (context?.previousData && !hasPendingEntryUpdates()) {
                queryClient.setQueryData(queryKey, context.previousData)
            }
        },
        onSettled: () => {
            // No invalidar si el usuario ya encoló cambios (ej. cambió el estado justo tras añadir)
            if (!hasPendingEntryUpdates()) {
                queryClient.invalidateQueries({ queryKey })
                queryClient.invalidateQueries({ queryKey: ['user-agenda'] })
            }
        },
    })

    // 3. Actualización optimista sincrónica + cola serializada por entryId
    // Evita retrocesos por invalidaciones intermedias o PATCH concurrentes desordenados
    const applyOptimisticEntryUpdate = (entryId: string, payload: UpdateAnimePayload) => {
        // Cancelar cualquier refetch en vuelo sin bloquear la actualización optimista
        void queryClient.cancelQueries({ queryKey })
        void queryClient.cancelQueries({ queryKey: ['user-agenda'] })

        queryClient.setQueryData<MyListApiResponse>(queryKey, (current) => {
            if (!current) return current
            return {
                ...current,
                entries: current.entries.map((entry: ApiUserListEntry) => {
                    if (entry.id !== entryId) return entry
                    return {
                        ...entry,
                        status: payload.status ?? entry.status,
                        score: payload.score !== undefined ? payload.score : entry.score,
                        episodes_watched:
                            payload.episodes_watched !== undefined
                                ? payload.episodes_watched
                                : entry.episodes_watched,
                        is_favorite:
                            payload.is_favorite !== undefined
                                ? payload.is_favorite
                                : entry.is_favorite,
                        folder_id:
                            payload.folder_id !== undefined
                                ? payload.folder_id
                                : entry.folder_id,
                        tags: payload.tags ?? entry.tags,
                        notes: payload.notes !== undefined ? payload.notes : entry.notes,
                        updated_at: new Date().toISOString(),
                    }
                }),
            }
        })
    }

    // 4. Mutación: Eliminar Anime (con Remoción Optimista)
    const deleteMutation = useMutation({
        mutationFn: (entryId: string) => {
            cancelPendingEntryUpdate(entryId)
            return deleteMyListEntry(entryId)
        },
        onMutate: async (entryId: string) => {
            cancelPendingEntryUpdate(entryId)
            await queryClient.cancelQueries({ queryKey })
            const previousData = queryClient.getQueryData<MyListApiResponse>(queryKey)

            if (previousData) {
                queryClient.setQueryData<MyListApiResponse>(queryKey, {
                    ...previousData,
                    entries: previousData.entries.filter((e: ApiUserListEntry) => e.id !== entryId),
                })
            }

            return { previousData }
        },
        onError: (_err, _vars, context) => {
            if (context?.previousData && !hasPendingEntryUpdates()) {
                queryClient.setQueryData(queryKey, context.previousData)
            }
        },
        onSettled: () => {
            if (!hasPendingEntryUpdates()) {
                queryClient.invalidateQueries({ queryKey })
                queryClient.invalidateQueries({ queryKey: ['user-agenda'] })
            }
        },
    })

    // 5. Mutaciones de Carpetas
    const createFolderMutation = useMutation({
        mutationFn: (nombre: string) => createMyListFolder(nombre),
        onSettled: () => queryClient.invalidateQueries({ queryKey }),
    })

    const renameFolderMutation = useMutation({
        mutationFn: ({ id, nombre }: { id: string; nombre: string }) =>
            renameMyListFolder(id, nombre),
        onSettled: () => queryClient.invalidateQueries({ queryKey }),
    })

    const deleteFolderMutation = useMutation({
        mutationFn: (id: string) => deleteMyListFolder(id),
        onSettled: () => queryClient.invalidateQueries({ queryKey }),
    })

    // Funciones de acción de negocio simplificadas para la UI
    const actualizar = async (malId: number, cambios: Partial<EntradaLista>) => {
        // Leer siempre la entrada más reciente desde la caché para evitar closures viejos en clics rápidos
        const cached = queryClient.getQueryData<MyListApiResponse>(queryKey)
        const cachedEntry = cached?.entries.find((e) => Number(e.mal_id) === Number(malId))
        const entryId = cachedEntry?.id ?? filas.find((f) => Number(f.malId) === Number(malId))?.id
        if (!entryId) return

        const payload: UpdateAnimePayload = {}
        if (cambios.estado !== undefined) payload.status = cambios.estado
        if (cambios.nota !== undefined) payload.score = cambios.nota
        if (cambios.episodiosVistos !== undefined) payload.episodes_watched = Math.max(0, cambios.episodiosVistos)
        if (cambios.favorito !== undefined) payload.is_favorite = cambios.favorito
        if (cambios.carpetaId !== undefined) payload.folder_id = cambios.carpetaId || null
        if (cambios.tags !== undefined) payload.tags = cambios.tags
        if (cambios.comentario !== undefined) payload.notes = cambios.comentario

        // 1. Actualización optimista inmediata (sincrónica)
        applyOptimisticEntryUpdate(entryId, payload)

        // 2. Encolar PATCH serializado y consolidado; invalidar solo cuando termine la ráfaga
        try {
            await enqueueEntryUpdate(entryId, payload, () => {
                queryClient.invalidateQueries({ queryKey })
                queryClient.invalidateQueries({ queryKey: ['user-agenda'] })
            })
        } catch (err) {
            if (!hasPendingEntryUpdates()) {
                queryClient.invalidateQueries({ queryKey })
                queryClient.invalidateQueries({ queryKey: ['user-agenda'] })
            }
            throw err
        }
    }

    const quitar = async (malId: number) => {
        const cached = queryClient.getQueryData<MyListApiResponse>(queryKey)
        const cachedEntry = cached?.entries.find((e) => Number(e.mal_id) === Number(malId))
        const entryId = cachedEntry?.id ?? filas.find((f) => Number(f.malId) === Number(malId))?.id
        if (!entryId || isTempEntryId(entryId)) return
        await deleteMutation.mutateAsync(entryId)
    }

    const agregarAnime = async (nuevaEntrada: EntradaLista, animeData?: ApiAnimeData) => {
        await addMutation.mutateAsync({
            mal_id: nuevaEntrada.malId,
            status: nuevaEntrada.estado,
            score: nuevaEntrada.nota,
            episodes_watched: nuevaEntrada.episodiosVistos,
            is_favorite: nuevaEntrada.favorito,
            folder_id: nuevaEntrada.carpetaId || null,
            tags: nuevaEntrada.tags,
            notes: nuevaEntrada.comentario || '',
            title: animeData?.title,
            image_url: animeData?.image_url,
            episodes: animeData?.episodes,
        })
    }

    const crearCarpeta = async (nombre: string) => {
        await createFolderMutation.mutateAsync(nombre)
    }

    const renombrarCarpeta = async (id: string, nombre: string) => {
        await renameFolderMutation.mutateAsync({ id, nombre })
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
        const entradasConTag = filas.filter((f) => f.tags.includes(tagToRemove))
        for (const fila of entradasConTag) {
            const nuevosTags = fila.tags.filter((t) => t !== tagToRemove)
            await actualizar(fila.malId, { tags: nuevosTags })
        }
    }

    return {
        filas,
        carpetas,
        tags,
        stats: data?.stats,
        cargando: isLoading,
        errorCarga: isError ? error.message : null,
        refetch,
        actualizar,
        quitar,
        agregarAnime,
        crearCarpeta,
        renombrarCarpeta,
        eliminarCarpeta,
        crearTag,
        eliminarTag,
    }
}
