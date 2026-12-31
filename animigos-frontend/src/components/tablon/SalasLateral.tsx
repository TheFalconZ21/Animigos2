import { AlertCircle, ArrowRight, CheckCircle2, Plus, Tv, Users, Vote } from 'lucide-react'
import type { RoomSummary } from '../../services/watchPartyApi'
import { useAuth } from '../../context/AuthContext'
import { handleSpaLinkClick } from '../../utils/navigation'

const ESTADO_SALA: Record<RoomSummary['status'], string> = {
    deciding: 'Decidiendo',
    candidates: 'Candidatos abiertos',
    voting: 'Votación en curso',
    selected: 'Anime elegido',
    watching: 'Viendo juntos',
    completed: 'Terminada',
}

function limpiarNombre(raw: string): string {
    if (!raw) return ''
    try {
        return decodeURIComponent(raw.replace(/\+/g, ' ')).trim().toLowerCase()
    } catch {
        return raw.replace(/\+/g, ' ').trim().toLowerCase()
    }
}

// El candidato que va ganando en fase de votación (sin NaN)
function liderVotacion(sala: RoomSummary) {
    const candidatos = Array.isArray(sala.candidates) ? sala.candidates : []
    if (candidatos.length === 0) return null
    const mejor = [...candidatos].sort(
        (a, b) =>
            (b.happiness_result?.final_score ?? b.avg_interest ?? 0) -
            (a.happiness_result?.final_score ?? a.avg_interest ?? 0),
    )[0]
    if (!mejor) return null
    const titulo = mejor.title || (mejor as any).anime?.title || ''
    if (!titulo) return null
    const rawScore = mejor.happiness_result?.interest_mean ?? mejor.avg_interest
    const puntaje = rawScore !== null && rawScore !== undefined && Number.isFinite(Number(rawScore))
        ? Number(rawScore)
        : null
    return { titulo, puntaje }
}

// Columna lateral: salas grupales activas (datos reales del backend)
export function SalasLateral({ salas, cargando, error, onEntrar }: {
    salas: RoomSummary[]
    cargando: boolean
    error: string | null
    onEntrar: (codigo?: string) => void
}) {
    const { user } = useAuth()
    const userToken = user ? `user_${user.id}` : ''
    const userNames = [
        limpiarNombre(user?.display_name || ''),
        limpiarNombre(user?.username || ''),
    ].filter(Boolean)

    const activas = salas.filter((s) => s.status !== 'completed')

    return (
        <aside className="tb-lateral" aria-label="Tus salas grupales">
            <header className="tb-lateral-cabecera">
                <h2 className="tb-lateral-titulo"><Users size={16} /> Salas activas</h2>
                {activas.length > 0 && (
                    <a
                        href="/listas"
                        className="ml-link text-decoration-none"
                        onClick={(e) => handleSpaLinkClick(e, () => onEntrar())}
                    >
                        Ver todas
                    </a>
                )}
            </header>

            {cargando && <div className="tb-esqueleto" aria-label="Cargando salas" />}

            {error && !cargando && (
                <p className="small mb-0">No pudimos cargar las salas. ¿Está encendido el backend?</p>
            )}

            {!cargando && !error && activas.length === 0 && (
                <div className="ml-vacio py-3">
                    <div className="ml-kaomoji">( ´ ▽ ` )ﾉ</div>
                    <p className="small">Todavía no hay salas. Crea una para decidir qué ver con tus animigos.</p>
                    <a
                        href="/listas"
                        className="ml-btn ml-btn-sm text-decoration-none"
                        onClick={(e) => handleSpaLinkClick(e, () => onEntrar())}
                    >
                        <Plus size={14} /> Crear sala
                    </a>
                </div>
            )}

            <div className="d-flex flex-column gap-2">
                {activas.slice(0, 4).map((s) => {
                    const watchingActivos = (s.watching_animes || []).filter((w) => w.is_active)
                    const activeWatch = watchingActivos[0] || null
                    const viendo = s.status === 'watching' || watchingActivos.length > 0
                    const votando = !viendo && (s.status === 'voting' || s.status === 'candidates' || s.status === 'deciding')
                    const top = !viendo ? liderVotacion(s) : null

                    // Progreso del usuario actual en el anime que se está viendo en grupo
                    let watchTitle = activeWatch?.anime?.title || s.selected_anime_detail?.title || ''
                    const targetEp = activeWatch?.current_episode || s.current_episode || 1
                    const myPart = activeWatch?.participations?.find((p) => {
                        if (userToken && p.guest_token && p.guest_token === userToken) return true
                        const pn = limpiarNombre(p.guest_name)
                        return pn && userNames.includes(pn)
                    })
                    const myEp = myPart?.episodes_watched ?? 0
                    const isParticipating = Boolean(myPart?.is_participating)
                    const behind = Math.max(0, targetEp - myEp)

                    return (
                        <div key={s.id} className={`tb-sala ${votando ? 'tb-sala-votando' : ''}`}>
                            <div className="d-flex justify-content-between align-items-center gap-2">
                                <span className="tb-sala-estado">{ESTADO_SALA[s.status] || (viendo ? 'Viendo juntos' : 'Decidiendo')}</span>
                                <span className="small"><Users size={12} /> {s.members_count}</span>
                            </div>
                            <h3 className="tb-sala-nombre">{s.name}</h3>

                            {viendo && watchTitle ? (
                                <div className="d-flex flex-column gap-1 mb-1">
                                    <p className="tb-sala-lider mb-0 d-flex align-items-center gap-1.5">
                                        <Tv size={12} className="flex-shrink-0" style={{ color: '#34d399' }} />
                                        <span className="text-truncate">
                                            Viendo: <strong className="text-white">{watchTitle}</strong>
                                            {watchingActivos.length > 1 && ` (+${watchingActivos.length - 1})`}
                                        </span>
                                    </p>
                                    {isParticipating ? (
                                        behind > 0 ? (
                                            <div className="d-flex align-items-center gap-1 small" style={{ color: '#fbbf24', fontSize: '0.75rem', fontWeight: 600 }}>
                                                <AlertCircle size={12} className="flex-shrink-0" />
                                                <span>
                                                    Vas {behind} {behind === 1 ? 'capítulo atrasado' : 'capítulos atrasados'} (Cap {myEp}/{targetEp})
                                                </span>
                                            </div>
                                        ) : (
                                            <div className="d-flex align-items-center gap-1 small" style={{ color: '#34d399', fontSize: '0.75rem', fontWeight: 600 }}>
                                                <CheckCircle2 size={12} className="flex-shrink-0" />
                                                <span>Al día con el grupo (Cap {myEp}/{targetEp})</span>
                                            </div>
                                        )
                                    ) : (
                                        <div className="small text-secondary" style={{ fontSize: '0.74rem' }}>
                                            Meta grupal: Cap {targetEp} · Puedes sumarte
                                        </div>
                                    )}
                                </div>
                            ) : top ? (
                                <p className="tb-sala-lider">
                                    Va ganando <strong>{top.titulo}</strong>
                                    {top.puntaje !== null && top.puntaje > 0 && <span> · {top.puntaje.toFixed(1)}/10</span>}
                                </p>
                            ) : (
                                <p className="tb-sala-lider text-secondary">
                                    {s.candidates?.length ? `${s.candidates.length} candidatos en votación` : 'Sin candidatos aún'}
                                </p>
                            )}

                            <a
                                href={`/sala/${encodeURIComponent(s.invite_code)}`}
                                className={`ml-btn ml-btn-sm w-100 text-decoration-none ${votando ? 'ml-btn-acento' : ''}`}
                                onClick={(e) => handleSpaLinkClick(e, () => onEntrar(s.invite_code))}
                            >
                                {votando ? <><Vote size={14} /> Ir a votar</> : <>Entrar a la sala <ArrowRight size={14} /></>}
                            </a>
                        </div>
                    )
                })}
            </div>
        </aside>
    )
}
