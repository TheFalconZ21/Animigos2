/**
 * Hook de Agenda de Tareas Pendientes (Pilar 1.2 y 4.3 de AGENTS.md).
 * Orquesta la sincronización reactiva, mutaciones optimistas para el contador de capítulos
 * y la persistencia de progreso en Mi Lista.
 */

import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { fetchAgenda, type AgendaApiResponse, type AgendaItem } from '../services/agendaApi'
import { addAnimeToMyList } from '../services/userListApi'
import { useAuth } from '../context/AuthContext'
import { enqueueEntryUpdate, hasPendingEntryUpdates } from '../utils/entryUpdateQueue'

export function useAgenda() {
    const { user, isAuthenticated } = useAuth()
    const queryClient = useQueryClient()
    const queryKey = ['user-agenda', user?.id ?? 'guest']
    const [isUpdating, setIsUpdating] = useState(false)

    const {
        data,
        isLoading,
        isError,
        error,
        refetch,
    } = useQuery<AgendaApiResponse, Error>({
        queryKey,
        queryFn: fetchAgenda,
        staleTime: 1000 * 60 * 5, // 5 minutos de caché activa
    })

    // Actualización optimista sincrónica + cola serializada compartida por entryId
    const updateEpisodeQueued = (entryId: string, episodesWatched: number) => {
        const safeWatched = Math.max(0, episodesWatched)

        void queryClient.cancelQueries({ queryKey })
        void queryClient.cancelQueries({ queryKey: ['my-list'] })

        queryClient.setQueryData<AgendaApiResponse>(queryKey, (previousData) => {
            if (!previousData) return previousData
            const newItems = previousData.items
                .filter((item) => item.user_status === 'viendo')
                .map((item) => {
                    if (item.entry_id === entryId) {
                        const newBehind = Math.max(0, item.latest_episode - safeWatched)
                        const newPct =
                            item.latest_episode > 0
                                ? Math.min(100, Math.round((safeWatched / item.latest_episode) * 100))
                                : 100
                        return {
                            ...item,
                            episodes_watched: safeWatched,
                            episodes_behind: newBehind,
                            is_up_to_date: newBehind === 0,
                            progress_percent: newPct,
                        }
                    }
                    return item
                })

            const totalBehind = newItems.reduce((acc, it) => acc + it.episodes_behind, 0)
            const upToDate = newItems.filter((it) => it.is_up_to_date).length
            const behindCount = newItems.filter((it) => !it.is_up_to_date).length
            const estMin = newItems.reduce((acc, it) => acc + it.episodes_behind * (it.duration || 24), 0)

            return {
                ...previousData,
                summary: {
                    total_series: newItems.length,
                    total_episodes_behind: totalBehind,
                    up_to_date_count: upToDate,
                    behind_count: behindCount,
                    estimated_minutes: estMin,
                },
                items: newItems,
            }
        })

        setIsUpdating(true)
        enqueueEntryUpdate(entryId, { episodes_watched: safeWatched }, () => {
            setIsUpdating(false)
            queryClient.invalidateQueries({ queryKey })
            queryClient.invalidateQueries({ queryKey: ['my-list'] })
        }).catch(() => {
            if (!hasPendingEntryUpdates()) {
                setIsUpdating(false)
                queryClient.invalidateQueries({ queryKey })
                queryClient.invalidateQueries({ queryKey: ['my-list'] })
            }
        })
    }

    // Mutación para agregar anime sugerido a la agenda
    const addSuggestedMutation = useMutation({
        mutationFn: async (malId: number) => {
            return addAnimeToMyList({
                mal_id: malId,
                status: 'viendo',
                episodes_watched: 0,
            })
        },
        onSettled: () => {
            queryClient.invalidateQueries({ queryKey })
            queryClient.invalidateQueries({ queryKey: ['my-list'] })
        },
    })

    const getLatestWatched = (item: AgendaItem): number => {
        const cached = queryClient.getQueryData<AgendaApiResponse>(queryKey)
        const latest = cached?.items.find((it) => it.entry_id === item.entry_id)
        return latest ? latest.episodes_watched : item.episodes_watched
    }

    // Funciones convenientes para la interfaz de usuario
    const incrementEpisode = (item: AgendaItem) => {
        const nextWatched = getLatestWatched(item) + 1
        updateEpisodeQueued(item.entry_id, nextWatched)
    }

    const decrementEpisode = (item: AgendaItem) => {
        const current = getLatestWatched(item)
        if (current <= 0) return
        updateEpisodeQueued(item.entry_id, current - 1)
    }

    const markSetUpToDate = (item: AgendaItem) => {
        updateEpisodeQueued(item.entry_id, item.latest_episode)
    }

    const setExactEpisode = (item: AgendaItem, episode: number) => {
        updateEpisodeQueued(item.entry_id, Math.max(0, episode))
    }

    const addAnimeToAgenda = (malId: number) => {
        return addSuggestedMutation.mutateAsync(malId)
    }

    return {
        summary: data?.summary ?? { total_series: 0, total_episodes_behind: 0, up_to_date_count: 0, behind_count: 0, estimated_minutes: 0 },
        items: (data?.items ?? []).filter((it) => it.user_status === 'viendo'),
        suggestedAiring: data?.suggested_airing ?? [],
        isAuthenticated: Boolean(data?.is_authenticated ?? isAuthenticated),
        isLoading,
        isError,
        error: isError ? error.message : null,
        refetch,
        incrementEpisode,
        decrementEpisode,
        markSetUpToDate,
        setExactEpisode,
        addAnimeToAgenda,
        isUpdating,
        isAdding: addSuggestedMutation.isPending,
    }
}

