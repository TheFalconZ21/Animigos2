/**
 * Hook de configuración local por usuario para Suwayomi-Server.
 * Persiste exclusivamente en `localStorage` del navegador (nunca se envía al backend de Animigos)
 * para proteger la URL privada de red local/VPS y las credenciales personales del usuario.
 */

import { useCallback, useEffect, useState } from 'react'
import { useAuth } from '../context/AuthContext'

export type SuwayomiAuthMode = 'none' | 'basic' | 'simple_login'

export interface SuwayomiConfig {
    enabled: boolean
    serverUrl: string
    authMode: SuwayomiAuthMode
    username: string
    password: string
    syncReadBack: boolean
}

export const DEFAULT_SUWAYOMI_CONFIG: SuwayomiConfig = {
    enabled: false,
    serverUrl: 'http://127.0.0.1:4567',
    authMode: 'none',
    username: '',
    password: '',
    syncReadBack: true,
}

const STORAGE_EVENT_NAME = 'animigos:suwayomi-config-updated'

function storageKeyForUser(userId?: number | string | null): string {
    return `animigos_suwayomi_cfg_${userId ?? 'guest'}`
}

export function readSuwayomiConfigSnapshot(userId?: number | string | null): SuwayomiConfig {
    if (typeof window === 'undefined') return DEFAULT_SUWAYOMI_CONFIG
    try {
        const raw = window.localStorage.getItem(storageKeyForUser(userId))
        if (!raw) return DEFAULT_SUWAYOMI_CONFIG
        const parsed = JSON.parse(raw) as Partial<SuwayomiConfig>
        if (!parsed || typeof parsed !== 'object') return DEFAULT_SUWAYOMI_CONFIG
        const mode: SuwayomiAuthMode =
            parsed.authMode === 'basic' || parsed.authMode === 'simple_login'
                ? parsed.authMode
                : 'none'
        return {
            enabled: Boolean(parsed.enabled),
            serverUrl: (parsed.serverUrl || DEFAULT_SUWAYOMI_CONFIG.serverUrl).trim().replace(/\/+$/, ''),
            authMode: mode,
            username: typeof parsed.username === 'string' ? parsed.username : '',
            password: typeof parsed.password === 'string' ? parsed.password : '',
            syncReadBack: parsed.syncReadBack !== false,
        }
    } catch {
        return DEFAULT_SUWAYOMI_CONFIG
    }
}

export function useSuwayomiConfig() {
    const { user } = useAuth()
    const uid = user?.id ?? 'guest'

    const [config, setConfigState] = useState<SuwayomiConfig>(() =>
        readSuwayomiConfigSnapshot(uid)
    )

    useEffect(() => {
        setConfigState(readSuwayomiConfigSnapshot(uid))
    }, [uid])

    useEffect(() => {
        const handleSync = () => {
            setConfigState(readSuwayomiConfigSnapshot(uid))
        }
        window.addEventListener('storage', handleSync)
        window.addEventListener(STORAGE_EVENT_NAME, handleSync)
        return () => {
            window.removeEventListener('storage', handleSync)
            window.removeEventListener(STORAGE_EVENT_NAME, handleSync)
        }
    }, [uid])

    const saveConfig = useCallback(
        (updates: Partial<SuwayomiConfig>) => {
            setConfigState((prev) => {
                const merged: SuwayomiConfig = {
                    ...prev,
                    ...updates,
                    serverUrl: (
                        updates.serverUrl !== undefined ? updates.serverUrl : prev.serverUrl
                    )
                        .trim()
                        .replace(/\/+$/, '') || DEFAULT_SUWAYOMI_CONFIG.serverUrl,
                }
                try {
                    window.localStorage.setItem(storageKeyForUser(uid), JSON.stringify(merged))
                    window.dispatchEvent(new CustomEvent(STORAGE_EVENT_NAME))
                } catch {
                    // Ignorar si localStorage está restringido
                }
                return merged
            })
        },
        [uid]
    )

    const resetConfig = useCallback(() => {
        try {
            window.localStorage.removeItem(storageKeyForUser(uid))
            window.dispatchEvent(new CustomEvent(STORAGE_EVENT_NAME))
        } catch {
            // ignore
        }
        setConfigState(DEFAULT_SUWAYOMI_CONFIG)
    }, [uid])

    return {
        config,
        saveConfig,
        resetConfig,
    }
}
