/**
 * Cola serializada y con coalescing (fusión de cambios rápidos) por entryId
 * para actualizaciones de Mi Lista y Agenda.
 *
 * Resuelve 3 race conditions cuando el usuario hace múltiples clics seguidos:
 * 1. Evita PATCH concurrentes que lleguen desordenados al backend y pisen valores nuevos con viejos.
 * 2. Fusiona cambios rápidos (ej: +1, +1, +1, cambio de estado) en un único PATCH consolidado.
 * 3. Solo dispara `onAllSettled` (invalidación de caché) cuando NO quedan cambios pendientes ni en vuelo,
 *    evitando que un GET intermedio haga retroceder el contador en pantalla.
 */

import { updateMyListEntry, type UpdateAnimePayload, type ApiUserListEntry } from '../services/userListApi'

interface PendingResolvers {
    resolve: (entry: ApiUserListEntry) => void
    reject: (err: unknown) => void
}

const COALESCE_DELAY_MS = 220

const pendingPayloads = new Map<string, UpdateAnimePayload>()
const pendingResolvers = new Map<string, PendingResolvers[]>()
const debounceTimers = new Map<string, ReturnType<typeof setTimeout>>()
const inFlightEntries = new Set<string>()
const settledCallbacks = new Set<() => void>()

export function hasPendingEntryUpdates(): boolean {
    return pendingPayloads.size > 0 || debounceTimers.size > 0 || inFlightEntries.size > 0
}

function notifyIfAllSettled() {
    if (!hasPendingEntryUpdates()) {
        const callbacks = Array.from(settledCallbacks)
        settledCallbacks.clear()
        for (const cb of callbacks) {
            try {
                cb()
            } catch {
                // Ignorar errores en callbacks de invalidación
            }
        }
    }
}

async function flushEntry(entryId: string): Promise<void> {
    if (inFlightEntries.has(entryId)) return
    const payload = pendingPayloads.get(entryId)
    if (!payload) {
        notifyIfAllSettled()
        return
    }

    pendingPayloads.delete(entryId)
    const resolvers = pendingResolvers.get(entryId) ?? []
    pendingResolvers.delete(entryId)

    inFlightEntries.add(entryId)
    try {
        const updated = await updateMyListEntry(entryId, payload)
        for (const r of resolvers) r.resolve(updated)
    } catch (err) {
        for (const r of resolvers) r.reject(err)
    } finally {
        inFlightEntries.delete(entryId)
        // Si llegaron nuevos cambios mientras este PATCH estaba en vuelo, enviar el siguiente de inmediato
        if (pendingPayloads.has(entryId)) {
            const existingTimer = debounceTimers.get(entryId)
            if (existingTimer) {
                clearTimeout(existingTimer)
                debounceTimers.delete(entryId)
            }
            void flushEntry(entryId)
        } else {
            notifyIfAllSettled()
        }
    }
}

/**
 * Encola una actualización parcial para `entryId`.
 * Si llegan múltiples cambios rápidos para el mismo `entryId`, se fusionan y se envían en orden estricto.
 */
export function enqueueEntryUpdate(
    entryId: string,
    payload: UpdateAnimePayload,
    onAllSettled?: () => void
): Promise<ApiUserListEntry> {
    if (onAllSettled) {
        settledCallbacks.add(onAllSettled)
    }

    const prev = pendingPayloads.get(entryId) || {}
    pendingPayloads.set(entryId, { ...prev, ...payload })

    return new Promise<ApiUserListEntry>((resolve, reject) => {
        const list = pendingResolvers.get(entryId) ?? []
        list.push({ resolve, reject })
        pendingResolvers.set(entryId, list)

        // Si ya hay un PATCH en vuelo para este entryId, flushEntry lo recogerá al terminar
        if (inFlightEntries.has(entryId)) {
            return
        }

        const existingTimer = debounceTimers.get(entryId)
        if (existingTimer) {
            clearTimeout(existingTimer)
        }

        const timer = setTimeout(() => {
            debounceTimers.delete(entryId)
            void flushEntry(entryId)
        }, COALESCE_DELAY_MS)

        debounceTimers.set(entryId, timer)
    })
}

/**
 * Cancela cualquier actualización pendiente para un entryId (útil antes de eliminar la entrada).
 */
export function cancelPendingEntryUpdate(entryId: string): void {
    const existingTimer = debounceTimers.get(entryId)
    if (existingTimer) {
        clearTimeout(existingTimer)
        debounceTimers.delete(entryId)
    }
    pendingPayloads.delete(entryId)
    pendingResolvers.delete(entryId)
}
