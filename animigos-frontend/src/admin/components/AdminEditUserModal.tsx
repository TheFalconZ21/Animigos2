import React, { useEffect, useRef, useState } from 'react'
import {
    X,
    UserCog,
    Upload,
    RotateCcw,
    Image as ImageIcon,
    Shield,
    Globe,
    Sliders,
    User,
    Lock,
    Loader2,
} from 'lucide-react'
import {
    getAdminUserDetail,
    updateAdminUser,
    type AdminUpdateUserPayload,
    type AdminUserItem,
} from '../services/adminApi'
import { getAuthHeaders } from '../../services/authApi'

interface AdminEditUserModalProps {
    user: AdminUserItem | null
    onClose: () => void
    onSaved: (updated: AdminUserItem, message: string) => void
}

type EditTab = 'identity' | 'demographics' | 'account' | 'preferences'

const DEFAULT_AVATAR = '/media/avatars/crunchyroll_classic_collection/classic-hime-avatar-1.webp'

const rawApi = (import.meta.env.VITE_API_URL || '/api').trim().replace(/\/+$/, '')
const API_BASE_URL = rawApi.endsWith('/api') ? rawApi : `${rawApi}/api`

interface FormState {
    name: string
    last_name: string
    username: string
    email: string
    bio: string
    avatar_url: string
    country: string
    region: string
    city: string
    timezone_name: string
    birth_year: string
    gender: string
    role: 'admin' | 'user'
    status: 'active' | 'warned' | 'suspended'
    warnings: number
    reason: string
    experience_level: 'beginner' | 'intermediate' | 'expert'
    preferred_duration: string
    onboarding_completed: boolean
    favorite_genres_text: string
    disliked_genres_text: string
}

function buildFormFromUser(u: AdminUserItem): FormState {
    const exp = (u.experience_level || 'intermediate') as 'beginner' | 'intermediate' | 'expert'
    return {
        name: u.name || '',
        last_name: u.last_name || '',
        username: (u.username || '').replace(/^@/, ''),
        email: u.email || '',
        bio: u.bio || '',
        avatar_url: u.avatar_url || '',
        country: u.country || '',
        region: u.region || '',
        city: u.city || '',
        timezone_name: u.timezone_name || '',
        birth_year: u.birth_year ? String(u.birth_year) : '',
        gender: u.gender || '',
        role: u.role === 'owner' ? 'admin' : 'user',
        status: u.status || 'active',
        warnings: Number(u.warnings || 0),
        reason: u.reason || '',
        experience_level: ['beginner', 'intermediate', 'expert'].includes(exp) ? exp : 'intermediate',
        preferred_duration: u.preferred_duration || '12-24',
        onboarding_completed: Boolean(u.onboarding_completed),
        favorite_genres_text: Array.isArray(u.favorite_genres) ? u.favorite_genres.join(', ') : '',
        disliked_genres_text: Array.isArray(u.disliked_genres) ? u.disliked_genres.join(', ') : '',
    }
}

function resizeImageToDataUrl(file: File, maxSize = 512): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onerror = () => reject(new Error('No se pudo leer el archivo de imagen.'))
        reader.onload = () => {
            const img = new Image()
            img.onerror = () => reject(new Error('El archivo seleccionado no es una imagen válida.'))
            img.onload = () => {
                const scale = Math.min(1, maxSize / Math.max(img.width, img.height))
                const width = Math.max(1, Math.round(img.width * scale))
                const height = Math.max(1, Math.round(img.height * scale))
                const canvas = document.createElement('canvas')
                canvas.width = width
                canvas.height = height
                const ctx = canvas.getContext('2d')
                if (!ctx) {
                    resolve(String(reader.result || ''))
                    return
                }
                ctx.drawImage(img, 0, 0, width, height)
                resolve(canvas.toDataURL('image/jpeg', 0.86))
            }
            img.src = String(reader.result || '')
        }
        reader.readAsDataURL(file)
    })
}

export function AdminEditUserModal({ user, onClose, onSaved }: AdminEditUserModalProps) {
    const [activeTab, setActiveTab] = useState<EditTab>('identity')
    const [resolvedUser, setResolvedUser] = useState<AdminUserItem | null>(null)
    const [form, setForm] = useState<FormState>(() => (user ? buildFormFromUser(user) : buildFormFromUser({} as AdminUserItem)))
    const [initialSnapshot, setInitialSnapshot] = useState<string>('')
    const [isLoadingDetail, setIsLoadingDetail] = useState(false)
    const [isSaving, setIsSaving] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [showPresets, setShowPresets] = useState(false)
    const [presetAvatars, setPresetAvatars] = useState<string[]>([])
    const [loadingPresets, setLoadingPresets] = useState(false)
    const fileInputRef = useRef<HTMLInputElement | null>(null)

    useEffect(() => {
        if (!user) {
            setResolvedUser(null)
            return
        }
        let cancelled = false
        setActiveTab('identity')
        setError(null)
        setShowPresets(false)
        setResolvedUser(user)
        const baseForm = buildFormFromUser(user)
        setForm(baseForm)
        setInitialSnapshot(JSON.stringify(baseForm))

        if (user.user_type === 'registered') {
            setIsLoadingDetail(true)
            getAdminUserDetail(user.id)
                .then((res) => {
                    if (cancelled || !res?.user) return
                    const merged: AdminUserItem = { ...user, ...res.user }
                    setResolvedUser(merged)
                    const freshForm = buildFormFromUser(merged)
                    setForm(freshForm)
                    setInitialSnapshot(JSON.stringify(freshForm))
                })
                .catch(() => {})
                .finally(() => {
                    if (!cancelled) setIsLoadingDetail(false)
                })
        }

        return () => {
            cancelled = true
        }
    }, [user])

    const isDirty = Boolean(user) && JSON.stringify(form) !== initialSnapshot

    useEffect(() => {
        if (!user) return
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                e.preventDefault()
                if (isSaving) return
                if (!isDirty || window.confirm('Hay cambios sin guardar en el perfil del usuario. ¿Descartar y cerrar?')) {
                    onClose()
                }
            }
        }
        window.addEventListener('keydown', onKeyDown)
        return () => window.removeEventListener('keydown', onKeyDown)
    }, [user, isDirty, isSaving, onClose])

    const handleTogglePresets = async () => {
        const next = !showPresets
        setShowPresets(next)
        if (next && presetAvatars.length === 0) {
            setLoadingPresets(true)
            try {
                const res = await fetch(`${API_BASE_URL}/users/preset-avatars/`, {
                    headers: getAuthHeaders(),
                    credentials: 'include',
                })
                if (res.ok) {
                    const data = await res.json()
                    const flat: string[] = []
                    if (Array.isArray(data?.collections)) {
                        for (const col of data.collections) {
                            if (Array.isArray(col?.avatars)) {
                                for (const av of col.avatars) {
                                    if (typeof av === 'string') flat.push(av)
                                    else if (av?.url) flat.push(av.url)
                                }
                            }
                        }
                    } else if (Array.isArray(data?.avatars)) {
                        for (const av of data.avatars) {
                            if (typeof av === 'string') flat.push(av)
                            else if (av?.url) flat.push(av.url)
                        }
                    }
                    setPresetAvatars(flat.slice(0, 36))
                }
            } catch {
                // ignore
            } finally {
                setLoadingPresets(false)
            }
        }
    }

    const handleAvatarFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0]
        if (!file) return
        setError(null)
        try {
            const dataUrl = await resizeImageToDataUrl(file, 512)
            setForm((prev) => ({ ...prev, avatar_url: dataUrl }))
        } catch (err: any) {
            setError(err?.message || 'Error al procesar la imagen seleccionada.')
        } finally {
            if (fileInputRef.current) fileInputRef.current.value = ''
        }
    }

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        if (!resolvedUser) return
        setIsSaving(true)
        setError(null)
        try {
            const isRegistered = resolvedUser.user_type === 'registered'
            const payload: AdminUpdateUserPayload = isRegistered
                ? {
                      name: form.name.trim(),
                      last_name: form.last_name.trim(),
                      username: form.username.trim().replace(/^@/, ''),
                      email: form.email.trim(),
                      bio: form.bio.trim(),
                      avatar_url: form.avatar_url.trim(),
                      country: form.country.trim(),
                      region: form.region.trim(),
                      city: form.city.trim(),
                      timezone_name: form.timezone_name.trim(),
                      birth_year: form.birth_year.trim() ? Number(form.birth_year.trim()) : null,
                      gender: form.gender,
                      role: form.role,
                      status: form.status,
                      warnings: Math.max(0, Number(form.warnings) || 0),
                      reason: form.reason.trim(),
                      experience_level: form.experience_level,
                      preferred_duration: form.preferred_duration,
                      onboarding_completed: form.onboarding_completed,
                      favorite_genres: form.favorite_genres_text
                          .split(',')
                          .map((g) => g.trim())
                          .filter(Boolean),
                      disliked_genres: form.disliked_genres_text
                          .split(',')
                          .map((g) => g.trim())
                          .filter(Boolean),
                  }
                : {
                      name: form.name.trim(),
                  }

            const res = await updateAdminUser(resolvedUser.id, payload)
            const mergedUser: AdminUserItem = res.user
                ? { ...resolvedUser, ...res.user }
                : {
                      ...resolvedUser,
                      name: form.name.trim() || resolvedUser.name,
                  }
            onSaved(mergedUser, res.message || 'Usuario actualizado correctamente.')
            onClose()
        } catch (err: any) {
            setError(err?.message || 'Error al guardar los cambios del usuario.')
        } finally {
            setIsSaving(false)
        }
    }

    if (!user || !resolvedUser) return null

    const isRegistered = resolvedUser.user_type === 'registered'
    const inputStyle: React.CSSProperties = {
        backgroundColor: 'var(--admin-surface-2)',
        border: '1px solid var(--admin-border)',
        color: '#ffffff',
        fontSize: '0.84rem',
    }

    return (
        <div
            className="position-fixed top-0 start-0 w-100 h-100 d-flex align-items-center justify-content-center p-3"
            style={{ backgroundColor: 'rgba(5, 7, 12, 0.8)', backdropFilter: 'blur(6px)', zIndex: 1060 }}
        >
            <div
                className="admin-card w-100 d-flex flex-column"
                style={{
                    maxWidth: 740,
                    maxHeight: '90vh',
                    border: '1px solid var(--admin-border)',
                    overflow: 'hidden',
                    padding: 0,
                }}
                onClick={(e) => e.stopPropagation()}
            >
                {/* Header */}
                <div
                    className="d-flex align-items-center justify-content-between px-4 py-3 border-bottom"
                    style={{ borderColor: 'var(--admin-border-subtle)' }}
                >
                    <div className="d-flex align-items-center gap-2.5">
                        <div
                            className="d-flex align-items-center justify-content-center rounded-3"
                            style={{
                                width: 36,
                                height: 36,
                                backgroundColor: 'rgba(167, 139, 250, 0.14)',
                                color: 'var(--admin-focus)',
                            }}
                        >
                            <UserCog size={18} />
                        </div>
                        <div>
                            <h3 className="admin-title mb-0" style={{ fontSize: '1.05rem' }}>
                                Editar Usuario — {resolvedUser.name}
                            </h3>
                            <span className="admin-subtitle font-mono" style={{ fontSize: '0.75rem' }}>
                                {resolvedUser.username} {isRegistered ? `• ${resolvedUser.email || 'Sin correo'}` : '• Cuenta Invitado'}
                            </span>
                        </div>
                    </div>
                    <button
                        type="button"
                        className="admin-btn admin-btn-secondary p-1.5"
                        onClick={() => {
                            if (isSaving) return
                            if (!isDirty || window.confirm('Hay cambios sin guardar. ¿Cerrar igualmente?')) {
                                onClose()
                            }
                        }}
                        title="Cerrar"
                    >
                        <X size={16} />
                    </button>
                </div>

                {/* Tabs (solo para usuarios registrados) */}
                {isRegistered && (
                    <div
                        className="d-flex flex-wrap gap-1.5 px-4 py-2.5 border-bottom"
                        style={{ borderColor: 'var(--admin-border-subtle)', backgroundColor: 'rgba(255,255,255,0.015)' }}
                    >
                        {(
                            [
                                { id: 'identity', label: 'Identidad & Avatar', icon: User },
                                { id: 'demographics', label: 'Ubicación & Demografía', icon: Globe },
                                { id: 'account', label: 'Rol & Moderación', icon: Shield },
                                { id: 'preferences', label: 'Preferencias', icon: Sliders },
                            ] as Array<{ id: EditTab; label: string; icon: React.ComponentType<{ size?: number }> }>
                        ).map((tab) => {
                            const Icon = tab.icon
                            const active = activeTab === tab.id
                            return (
                                <button
                                    key={tab.id}
                                    type="button"
                                    onClick={() => setActiveTab(tab.id)}
                                    className="admin-btn d-inline-flex align-items-center gap-1.5"
                                    style={{
                                        backgroundColor: active ? 'var(--admin-focus)' : 'var(--admin-surface-2)',
                                        color: active ? '#090B10' : 'var(--admin-text-secondary)',
                                        fontWeight: active ? 700 : 500,
                                        fontSize: '0.78rem',
                                        padding: '0.36rem 0.75rem',
                                    }}
                                >
                                    <Icon size={13} />
                                    <span>{tab.label}</span>
                                </button>
                            )
                        })}
                        {isLoadingDetail && (
                            <span className="ms-auto d-inline-flex align-items-center gap-1 small text-secondary">
                                <Loader2 size={13} className="spin" /> Cargando perfil completo...
                            </span>
                        )}
                    </div>
                )}

                {/* Body */}
                <form onSubmit={handleSubmit} className="d-flex flex-column flex-grow-1" style={{ overflowY: 'auto' }}>
                    <div className="p-4 d-flex flex-column gap-3">
                        {error && (
                            <div
                                className="p-2.5 rounded-2 small"
                                style={{
                                    backgroundColor: 'rgba(244, 63, 94, 0.14)',
                                    border: '1px solid rgba(244, 63, 94, 0.4)',
                                    color: '#fda4af',
                                }}
                            >
                                {error}
                            </div>
                        )}

                        {!isRegistered ? (
                            <div>
                                <label className="admin-kpi-kicker d-block mb-1">Nombre del Invitado</label>
                                <input
                                    type="text"
                                    required
                                    value={form.name}
                                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                                    className="form-control"
                                    style={inputStyle}
                                />
                            </div>
                        ) : (
                            <>
                                {/* TAB 1: IDENTIDAD & AVATAR */}
                                {activeTab === 'identity' && (
                                    <div className="d-flex flex-column gap-3">
                                        {/* Avatar editor */}
                                        <div
                                            className="p-3 rounded-3 d-flex flex-column gap-3"
                                            style={{ backgroundColor: 'rgba(255,255,255,0.025)', border: '1px solid var(--admin-border-subtle)' }}
                                        >
                                            <div className="d-flex flex-wrap align-items-center gap-3">
                                                <img
                                                    src={form.avatar_url || DEFAULT_AVATAR}
                                                    alt={form.name || 'Avatar'}
                                                    style={{
                                                        width: 68,
                                                        height: 68,
                                                        borderRadius: '50%',
                                                        objectFit: 'cover',
                                                        border: '2px solid var(--admin-border)',
                                                        backgroundColor: '#18181f',
                                                    }}
                                                    onError={(e) => {
                                                        ;(e.currentTarget as HTMLImageElement).src = DEFAULT_AVATAR
                                                    }}
                                                />
                                                <div className="flex-grow-1" style={{ minWidth: 220 }}>
                                                    <div className="text-white fw-semibold small mb-1.5">Imagen de Perfil (Avatar)</div>
                                                    <div className="d-flex flex-wrap gap-1.5">
                                                        <input
                                                            ref={fileInputRef}
                                                            type="file"
                                                            accept="image/*"
                                                            className="d-none"
                                                            onChange={handleAvatarFileChange}
                                                        />
                                                        <button
                                                            type="button"
                                                            className="admin-btn admin-btn-secondary d-inline-flex align-items-center gap-1"
                                                            style={{ fontSize: '0.76rem' }}
                                                            onClick={() => fileInputRef.current?.click()}
                                                        >
                                                            <Upload size={12} />
                                                            <span>Subir imagen</span>
                                                        </button>
                                                        <button
                                                            type="button"
                                                            className="admin-btn admin-btn-secondary d-inline-flex align-items-center gap-1"
                                                            style={{ fontSize: '0.76rem' }}
                                                            onClick={handleTogglePresets}
                                                        >
                                                            <ImageIcon size={12} />
                                                            <span>{showPresets ? 'Ocultar galería' : 'Avatares predefinidos'}</span>
                                                        </button>
                                                        <button
                                                            type="button"
                                                            className="admin-btn admin-btn-secondary d-inline-flex align-items-center gap-1"
                                                            style={{ fontSize: '0.76rem' }}
                                                            onClick={() => setForm({ ...form, avatar_url: DEFAULT_AVATAR })}
                                                        >
                                                            <RotateCcw size={12} />
                                                            <span>Restablecer</span>
                                                        </button>
                                                    </div>
                                                </div>
                                            </div>

                                            <div>
                                                <label className="admin-kpi-kicker d-block mb-1">URL de imagen (o Data URL)</label>
                                                <input
                                                    type="text"
                                                    value={form.avatar_url}
                                                    onChange={(e) => setForm({ ...form, avatar_url: e.target.value })}
                                                    className="form-control"
                                                    style={inputStyle}
                                                    placeholder="https://... o /media/avatars/..."
                                                />
                                            </div>

                                            {showPresets && (
                                                <div>
                                                    {loadingPresets ? (
                                                        <div className="small text-secondary py-2">Cargando galería de avatares...</div>
                                                    ) : presetAvatars.length === 0 ? (
                                                        <div className="small text-secondary py-1">No hay avatares predefinidos disponibles.</div>
                                                    ) : (
                                                        <div
                                                            className="d-flex flex-wrap gap-2 p-2 rounded-2"
                                                            style={{ maxHeight: 160, overflowY: 'auto', backgroundColor: 'rgba(0,0,0,0.28)' }}
                                                        >
                                                            {presetAvatars.map((url) => {
                                                                const selected = form.avatar_url === url
                                                                return (
                                                                    <button
                                                                        key={url}
                                                                        type="button"
                                                                        onClick={() => setForm({ ...form, avatar_url: url })}
                                                                        style={{
                                                                            padding: 2,
                                                                            borderRadius: '50%',
                                                                            border: selected ? '2px solid var(--admin-focus)' : '2px solid transparent',
                                                                            background: 'transparent',
                                                                            cursor: 'pointer',
                                                                        }}
                                                                    >
                                                                        <img
                                                                            src={url}
                                                                            alt="Avatar predefinido"
                                                                            style={{ width: 40, height: 40, borderRadius: '50%', objectFit: 'cover', display: 'block' }}
                                                                        />
                                                                    </button>
                                                                )
                                                            })}
                                                        </div>
                                                    )}
                                                </div>
                                            )}
                                        </div>

                                        <div className="row g-3">
                                            <div className="col-12 col-md-6">
                                                <label className="admin-kpi-kicker d-block mb-1">Nombre Visible</label>
                                                <input
                                                    type="text"
                                                    required
                                                    value={form.name}
                                                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                                                    className="form-control"
                                                    style={inputStyle}
                                                />
                                            </div>
                                            <div className="col-12 col-md-6">
                                                <label className="admin-kpi-kicker d-block mb-1">Apellido</label>
                                                <input
                                                    type="text"
                                                    value={form.last_name}
                                                    onChange={(e) => setForm({ ...form, last_name: e.target.value })}
                                                    className="form-control"
                                                    style={inputStyle}
                                                    placeholder="Opcional"
                                                />
                                            </div>
                                            <div className="col-12 col-md-6">
                                                <label className="admin-kpi-kicker d-block mb-1">Username (sin @)</label>
                                                <input
                                                    type="text"
                                                    required
                                                    value={form.username}
                                                    onChange={(e) => setForm({ ...form, username: e.target.value.replace(/^@/, '') })}
                                                    className="form-control font-mono"
                                                    style={inputStyle}
                                                />
                                            </div>
                                            <div className="col-12 col-md-6">
                                                <label className="admin-kpi-kicker d-block mb-1">Correo Electrónico</label>
                                                <input
                                                    type="email"
                                                    value={form.email}
                                                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                                                    className="form-control"
                                                    style={inputStyle}
                                                    placeholder="usuario@ejemplo.com"
                                                />
                                            </div>
                                            <div className="col-12">
                                                <label className="admin-kpi-kicker d-block mb-1">Biografía ({form.bio.length}/600)</label>
                                                <textarea
                                                    rows={3}
                                                    maxLength={600}
                                                    value={form.bio}
                                                    onChange={(e) => setForm({ ...form, bio: e.target.value })}
                                                    className="form-control"
                                                    style={inputStyle}
                                                    placeholder="Descripción del perfil..."
                                                />
                                            </div>
                                        </div>
                                    </div>
                                )}

                                {/* TAB 2: UBICACIÓN & DEMOGRAFÍA */}
                                {activeTab === 'demographics' && (
                                    <div className="row g-3">
                                        <div className="col-12 col-md-6">
                                            <label className="admin-kpi-kicker d-block mb-1">País</label>
                                            <input
                                                type="text"
                                                value={form.country}
                                                onChange={(e) => setForm({ ...form, country: e.target.value })}
                                                className="form-control"
                                                style={inputStyle}
                                                placeholder="Ej: Chile"
                                            />
                                        </div>
                                        <div className="col-12 col-md-6">
                                            <label className="admin-kpi-kicker d-block mb-1">Región / Estado</label>
                                            <input
                                                type="text"
                                                value={form.region}
                                                onChange={(e) => setForm({ ...form, region: e.target.value })}
                                                className="form-control"
                                                style={inputStyle}
                                                placeholder="Ej: Región Metropolitana"
                                            />
                                        </div>
                                        <div className="col-12 col-md-6">
                                            <label className="admin-kpi-kicker d-block mb-1">Ciudad</label>
                                            <input
                                                type="text"
                                                value={form.city}
                                                onChange={(e) => setForm({ ...form, city: e.target.value })}
                                                className="form-control"
                                                style={inputStyle}
                                                placeholder="Ej: Santiago"
                                            />
                                        </div>
                                        <div className="col-12 col-md-6">
                                            <label className="admin-kpi-kicker d-block mb-1">Zona Horaria</label>
                                            <input
                                                type="text"
                                                value={form.timezone_name}
                                                onChange={(e) => setForm({ ...form, timezone_name: e.target.value })}
                                                className="form-control font-mono"
                                                style={inputStyle}
                                                placeholder="Ej: America/Santiago"
                                            />
                                        </div>
                                        <div className="col-12 col-md-6">
                                            <label className="admin-kpi-kicker d-block mb-1">Año de Nacimiento</label>
                                            <input
                                                type="number"
                                                min={1920}
                                                max={new Date().getFullYear()}
                                                value={form.birth_year}
                                                onChange={(e) => setForm({ ...form, birth_year: e.target.value })}
                                                className="form-control"
                                                style={inputStyle}
                                                placeholder="Ej: 2001"
                                            />
                                        </div>
                                        <div className="col-12 col-md-6">
                                            <label className="admin-kpi-kicker d-block mb-1">Género</label>
                                            <select
                                                value={form.gender}
                                                onChange={(e) => setForm({ ...form, gender: e.target.value })}
                                                className="form-select"
                                                style={inputStyle}
                                            >
                                                <option value="">Sin especificar</option>
                                                <option value="male">Masculino</option>
                                                <option value="female">Femenino</option>
                                                <option value="non_binary">No binario</option>
                                                <option value="prefer_not_to_say">Prefiero no decir</option>
                                            </select>
                                        </div>
                                    </div>
                                )}

                                {/* TAB 3: ROL & MODERACIÓN */}
                                {activeTab === 'account' && (
                                    <div className="row g-3">
                                        <div className="col-12 col-md-6">
                                            <label className="admin-kpi-kicker d-block mb-1">Rol de Acceso</label>
                                            <select
                                                value={form.role}
                                                onChange={(e) => setForm({ ...form, role: e.target.value as 'admin' | 'user' })}
                                                className="form-select"
                                                style={inputStyle}
                                            >
                                                <option value="user">Miembro (Estándar)</option>
                                                <option value="admin">Administrador (Staff)</option>
                                            </select>
                                        </div>
                                        <div className="col-12 col-md-6">
                                            <label className="admin-kpi-kicker d-block mb-1">Estado de la Cuenta</label>
                                            <select
                                                value={form.status}
                                                onChange={(e) =>
                                                    setForm({ ...form, status: e.target.value as 'active' | 'warned' | 'suspended' })
                                                }
                                                className="form-select"
                                                style={inputStyle}
                                            >
                                                <option value="active">Activa</option>
                                                <option value="warned">Advertida</option>
                                                <option value="suspended">Suspendida (Bloqueada)</option>
                                            </select>
                                        </div>
                                        <div className="col-12 col-md-4">
                                            <label className="admin-kpi-kicker d-block mb-1">Contador de Advertencias</label>
                                            <input
                                                type="number"
                                                min={0}
                                                value={form.warnings}
                                                onChange={(e) => setForm({ ...form, warnings: Math.max(0, Number(e.target.value) || 0) })}
                                                className="form-control"
                                                style={inputStyle}
                                            />
                                        </div>
                                        <div className="col-12 col-md-8">
                                            <label className="admin-kpi-kicker d-block mb-1">Nota / Motivo de Moderación</label>
                                            <input
                                                type="text"
                                                value={form.reason}
                                                onChange={(e) => setForm({ ...form, reason: e.target.value })}
                                                className="form-control"
                                                style={inputStyle}
                                                placeholder="Opcional (visible en registros de moderación)"
                                            />
                                        </div>
                                    </div>
                                )}

                                {/* TAB 4: PREFERENCIAS */}
                                {activeTab === 'preferences' && (
                                    <div className="row g-3">
                                        <div className="col-12 col-md-6">
                                            <label className="admin-kpi-kicker d-block mb-1">Nivel de Experiencia</label>
                                            <select
                                                value={form.experience_level}
                                                onChange={(e) =>
                                                    setForm({
                                                        ...form,
                                                        experience_level: e.target.value as 'beginner' | 'intermediate' | 'expert',
                                                    })
                                                }
                                                className="form-select"
                                                style={inputStyle}
                                            >
                                                <option value="beginner">Principiante</option>
                                                <option value="intermediate">Intermedio</option>
                                                <option value="expert">Otaku Experto</option>
                                            </select>
                                        </div>
                                        <div className="col-12 col-md-6">
                                            <label className="admin-kpi-kicker d-block mb-1">Duración Preferida</label>
                                            <select
                                                value={form.preferred_duration}
                                                onChange={(e) => setForm({ ...form, preferred_duration: e.target.value })}
                                                className="form-select"
                                                style={inputStyle}
                                            >
                                                <option value="12">Cortos (~12 eps)</option>
                                                <option value="12-24">Estándar (12–24 eps)</option>
                                                <option value="peliculas">Películas</option>
                                                <option value="largos">Series largas (25+ eps)</option>
                                            </select>
                                        </div>
                                        <div className="col-12">
                                            <label className="admin-kpi-kicker d-block mb-1">Géneros Favoritos (separados por coma)</label>
                                            <input
                                                type="text"
                                                value={form.favorite_genres_text}
                                                onChange={(e) => setForm({ ...form, favorite_genres_text: e.target.value })}
                                                className="form-control"
                                                style={inputStyle}
                                                placeholder="Ej: Action, Fantasy, Sci-Fi"
                                            />
                                        </div>
                                        <div className="col-12">
                                            <label className="admin-kpi-kicker d-block mb-1">Géneros Vetados / Excluidos (separados por coma)</label>
                                            <input
                                                type="text"
                                                value={form.disliked_genres_text}
                                                onChange={(e) => setForm({ ...form, disliked_genres_text: e.target.value })}
                                                className="form-control"
                                                style={inputStyle}
                                                placeholder="Ej: Ecchi, Horror"
                                            />
                                        </div>
                                        <div className="col-12">
                                            <label className="d-inline-flex align-items-center gap-2 text-white small" style={{ cursor: 'pointer' }}>
                                                <input
                                                    type="checkbox"
                                                    checked={form.onboarding_completed}
                                                    onChange={(e) => setForm({ ...form, onboarding_completed: e.target.checked })}
                                                />
                                                <span>Onboarding inicial completado</span>
                                            </label>
                                        </div>
                                    </div>
                                )}

                                {/* Aviso de seguridad sobre contraseñas */}
                                <div
                                    className="d-flex align-items-center gap-2 px-3 py-2 rounded-2 mt-1"
                                    style={{
                                        backgroundColor: 'rgba(255, 255, 255, 0.03)',
                                        border: '1px solid var(--admin-border-subtle)',
                                        fontSize: '0.75rem',
                                        color: 'var(--admin-text-muted)',
                                    }}
                                >
                                    <Lock size={13} className="flex-shrink-0" />
                                    <span>Por seguridad, las contraseñas no pueden verse ni modificarse desde el panel de administración.</span>
                                </div>
                            </>
                        )}
                    </div>

                    {/* Footer */}
                    <div
                        className="d-flex justify-content-end gap-2 px-4 py-3 border-top mt-auto"
                        style={{ borderColor: 'var(--admin-border-subtle)' }}
                    >
                        <button
                            type="button"
                            className="admin-btn admin-btn-secondary"
                            disabled={isSaving}
                            onClick={() => {
                                if (!isDirty || window.confirm('Hay cambios sin guardar. ¿Cerrar igualmente?')) {
                                    onClose()
                                }
                            }}
                        >
                            Cancelar
                        </button>
                        <button
                            type="submit"
                            className="admin-btn"
                            disabled={isSaving}
                            style={{
                                backgroundColor: 'var(--admin-focus)',
                                color: '#090B10',
                                fontWeight: 700,
                            }}
                        >
                            {isSaving ? 'Guardando...' : 'Guardar Cambios'}
                        </button>
                    </div>
                </form>
            </div>
        </div>
    )
}
