import React, { createContext, useContext, useEffect, useState } from 'react'
import {
    getCurrentUser,
    loginUser,
    loginWithGoogleApi,
    logoutUser,
    registerUser,
    type UserProfile,
} from '../services/authApi'
import { queryClient } from '../shared/queryClient'

interface AuthContextType {
    user: UserProfile | null
    isAuthenticated: boolean
    loading: boolean
    pendingDemographicsOnboarding: boolean
    login: (usernameOrEmail: string, password: string) => Promise<UserProfile>
    loginWithGoogle: (credential: string) => Promise<{ user: UserProfile; isNewUser: boolean }>
    register: (payload: { username: string; email: string; password: string; display_name?: string }) => Promise<void>
    logout: () => Promise<void>
    refreshUser: () => Promise<void>
    completeDemographicsOnboarding: (updatedUser?: UserProfile) => void
}

const AuthContext = createContext<AuthContextType | undefined>(undefined)

const UI_USER_CACHE_KEY = 'animigos_ui_user_cache'

function readCachedUiUser(): UserProfile | null {
    if (typeof window === 'undefined') return null
    try {
        const raw = window.localStorage.getItem(UI_USER_CACHE_KEY)
        if (!raw) return null
        const parsed = JSON.parse(raw)
        if (parsed && typeof parsed.id === 'number' && typeof parsed.username === 'string') {
            return parsed as UserProfile
        }
    } catch {
        // Ignorar errores de almacenamiento
    }
    return null
}

function writeCachedUiUser(u: UserProfile | null): void {
    if (typeof window === 'undefined') return
    try {
        if (!u) {
            window.localStorage.removeItem(UI_USER_CACHE_KEY)
            return
        }
        // Solo datos de presentación no sensibles para hidratar Sidebar/Navbar sin parpadeo
        const snapshot: Partial<UserProfile> = {
            id: u.id,
            username: u.username,
            display_name: u.display_name,
            avatar_url: u.avatar_url,
            is_staff: u.is_staff,
            is_superuser: u.is_superuser,
        }
        window.localStorage.setItem(UI_USER_CACHE_KEY, JSON.stringify(snapshot))
    } catch {
        // Ignorar errores de cuota/privacidad
    }
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const [initialCachedUser] = useState<UserProfile | null>(() => readCachedUiUser())
    const [user, setUser] = useState<UserProfile | null>(initialCachedUser)
    const [isAuthenticated, setIsAuthenticated] = useState<boolean>(Boolean(initialCachedUser))
    const [loading, setLoading] = useState<boolean>(!initialCachedUser)
    const [pendingDemographicsOnboarding, setPendingDemographicsOnboarding] = useState<boolean>(false)

    const refreshUser = async () => {
        try {
            const data = await getCurrentUser()
            if (data.authenticated && data.user) {
                setUser(data.user)
                setIsAuthenticated(true)
                writeCachedUiUser(data.user)
            } else {
                setUser(null)
                setIsAuthenticated(false)
                writeCachedUiUser(null)
            }
        } catch (error) {
            console.error('Error al verificar sesión activa:', error)
            setUser(null)
            setIsAuthenticated(false)
            writeCachedUiUser(null)
        } finally {
            setLoading(false)
        }
    }

    const invalidateUserScopedQueries = () => {
        queryClient.invalidateQueries({ queryKey: ['my-list'] })
        queryClient.invalidateQueries({ queryKey: ['user-agenda'] })
    }

    const clearUserScopedQueries = async () => {
        await Promise.all([
            queryClient.cancelQueries({ queryKey: ['my-list'] }),
            queryClient.cancelQueries({ queryKey: ['user-agenda'] }),
        ])
        queryClient.removeQueries({ queryKey: ['my-list'] })
        queryClient.removeQueries({ queryKey: ['user-agenda'] })
    }

    useEffect(() => {
        refreshUser()

        const handleAuthExpired = () => {
            setUser(null)
            setIsAuthenticated(false)
            writeCachedUiUser(null)
            void clearUserScopedQueries()
        }
        window.addEventListener('animigos-auth-expired', handleAuthExpired)
        return () => window.removeEventListener('animigos-auth-expired', handleAuthExpired)
    }, [])

    const handleLogin = async (usernameOrEmail: string, password: string): Promise<UserProfile> => {
        const res = await loginUser(usernameOrEmail, password)
        setUser(res.user)
        setIsAuthenticated(true)
        writeCachedUiUser(res.user)
        invalidateUserScopedQueries()
        return res.user
    }

    const handleLoginWithGoogle = async (
        credential: string
    ): Promise<{ user: UserProfile; isNewUser: boolean }> => {
        const res = await loginWithGoogleApi(credential)
        setUser(res.user)
        setIsAuthenticated(true)
        writeCachedUiUser(res.user)
        invalidateUserScopedQueries()
        const isNewUser = Boolean(res.is_new_user)
        if (isNewUser && !res.user.demographics_prompted) {
            setPendingDemographicsOnboarding(true)
        }
        return { user: res.user, isNewUser }
    }

    const handleRegister = async (payload: { username: string; email: string; password: string; display_name?: string }) => {
        const res = await registerUser(payload)
        setUser(res.user)
        setIsAuthenticated(true)
        writeCachedUiUser(res.user)
        invalidateUserScopedQueries()
        if (!res.user.demographics_prompted) {
            setPendingDemographicsOnboarding(true)
        }
    }

    const completeDemographicsOnboarding = (updatedUser?: UserProfile) => {
        if (updatedUser) {
            setUser(updatedUser)
            writeCachedUiUser(updatedUser)
        }
        setPendingDemographicsOnboarding(false)
    }

    const handleLogout = async () => {
        await queryClient.cancelQueries({ queryKey: ['my-list'] })
        await queryClient.cancelQueries({ queryKey: ['user-agenda'] })
        await logoutUser()
        setUser(null)
        setIsAuthenticated(false)
        writeCachedUiUser(null)
        setPendingDemographicsOnboarding(false)
        queryClient.removeQueries({ queryKey: ['my-list'] })
        queryClient.removeQueries({ queryKey: ['user-agenda'] })
    }

    return (
        <AuthContext.Provider
            value={{
                user,
                isAuthenticated,
                loading,
                pendingDemographicsOnboarding,
                login: handleLogin,
                loginWithGoogle: handleLoginWithGoogle,
                register: handleRegister,
                logout: handleLogout,
                refreshUser,
                completeDemographicsOnboarding,
            }}
        >
            {children}
        </AuthContext.Provider>
    )
}

export function useAuth(): AuthContextType {
    const context = useContext(AuthContext)
    if (!context) {
        throw new Error('useAuth debe ser utilizado dentro de un AuthProvider')
    }
    return context
}
