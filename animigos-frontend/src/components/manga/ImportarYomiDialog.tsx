import React, { useState } from 'react'
import { CheckCircle2, FileUp, Loader2, Server, AlertCircle } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { Dialogo } from '../mi-lista/piezas'
import {
    importYomiBackupFile,
    importYomiItemsBatch,
    type YomiImportItem,
    type YomiImportResult,
} from '../../services/mangaApi'
import { useSuwayomiConfig } from '../../hooks/useSuwayomiConfig'
import { executeSuwayomiGraphQL } from './reader/suwayomiClient'

interface ImportarYomiDialogProps {
    abierto: boolean
    onCerrar: () => void
    onImported: (result: YomiImportResult) => void
}

type ImportTab = 'file' | 'suwayomi'

const SUWAYOMI_LIBRARY_QUERY = `
query LibraryMangasForImport {
  mangas(condition: { inLibrary: true }) {
    nodes {
      id
      title
      chapters {
        totalCount
      }
      categories {
        nodes {
          name
        }
      }
      trackRecords {
        nodes {
          trackerId
          remoteId
          lastChapterRead
          score
        }
      }
    }
  }
}
`

export const ImportarYomiDialog: React.FC<ImportarYomiDialogProps> = ({
    abierto,
    onCerrar,
    onImported,
}) => {
    const queryClient = useQueryClient()
    const { config: suwayomiConfig } = useSuwayomiConfig()
    const [tab, setTab] = useState<ImportTab>('file')
    const [selectedFile, setSelectedFile] = useState<File | null>(null)
    const [allowRemoteLookup, setAllowRemoteLookup] = useState(true)
    const [loading, setLoading] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [result, setResult] = useState<YomiImportResult | null>(null)

    const resetAndClose = () => {
        setError(null)
        setResult(null)
        setSelectedFile(null)
        onCerrar()
    }

    const finalize = (res: YomiImportResult) => {
        setResult(res)
        queryClient.invalidateQueries({ queryKey: ['my-manga-list'] })
        onImported(res)
    }

    const handleImportFile = async (e: React.FormEvent) => {
        e.preventDefault()
        if (!selectedFile || loading) return
        setLoading(true)
        setError(null)
        setResult(null)
        try {
            const res = await importYomiBackupFile(selectedFile, allowRemoteLookup)
            finalize(res)
        } catch (err) {
            setError(err instanceof Error ? err.message : 'No se pudo importar el archivo.')
        } finally {
            setLoading(false)
        }
    }

    const handleImportSuwayomi = async () => {
        if (loading) return
        if (!suwayomiConfig.enabled || !suwayomiConfig.serverUrl) {
            setError('Configura y activa Suwayomi-Server primero en Perfil → Integraciones.')
            return
        }
        setLoading(true)
        setError(null)
        setResult(null)
        try {
            const gql = await executeSuwayomiGraphQL<{
                mangas?: {
                    nodes?: Array<{
                        title?: string
                        chapters?: { totalCount?: number }
                        categories?: { nodes?: Array<{ name?: string }> }
                        trackRecords?: {
                            nodes?: Array<{
                                trackerId?: number
                                remoteId?: number | string
                                lastChapterRead?: number
                                score?: number
                            }>
                        }
                    }>
                }
            }>(suwayomiConfig, SUWAYOMI_LIBRARY_QUERY)

            const nodes = gql.data?.mangas?.nodes ?? []
            if (nodes.length === 0) {
                throw new Error('No se encontraron obras en tu biblioteca de Suwayomi.')
            }

            const items: YomiImportItem[] = nodes.map((n) => {
                const tracks = n.trackRecords?.nodes ?? []
                let anilistId: number | null = null
                let malId: number | null = null
                let maxCh = 0
                let score: number | null = null

                for (const t of tracks) {
                    const rid = Number(t.remoteId || 0)
                    if (t.trackerId === 2 && rid > 0) anilistId = rid
                    if (t.trackerId === 1 && rid > 0) malId = rid
                    if (t.lastChapterRead && t.lastChapterRead > maxCh) {
                        maxCh = Math.floor(t.lastChapterRead)
                    }
                    if (!score && t.score && t.score > 0) {
                        score = t.score > 10 ? Math.round(t.score / 10) : Math.round(t.score)
                    }
                }

                const folderName = n.categories?.nodes?.[0]?.name || ''
                return {
                    title: n.title || '',
                    anilist_id: anilistId,
                    mal_id: malId,
                    chapters_read: maxCh,
                    total_chapters: n.chapters?.totalCount || 0,
                    score,
                    folder_name: folderName,
                }
            })

            const res = await importYomiItemsBatch(items, allowRemoteLookup)
            finalize(res)
        } catch (err) {
            setError(err instanceof Error ? err.message : 'No se pudo leer la biblioteca de Suwayomi.')
        } finally {
            setLoading(false)
        }
    }

    return (
        <Dialogo
            abierto={abierto}
            onCerrar={resetAndClose}
            etiqueta="Importar biblioteca Mihon / Komikku / Suwayomi"
            ancho={560}
            tieneCambiosSinGuardar={Boolean(selectedFile && !result)}
        >
            <div className="ml-dialog-cuerpo d-flex flex-column gap-3">
                <div>
                    <span className="ml-eyebrow">IMPORTADOR YOMI</span>
                    <h2 className="h4 mt-1 mb-1 pe-5">Importar desde Mihon, Komikku o Suwayomi</h2>
                    <p className="small text-secondary mb-0">
                        Puebla tu lista de lectura y carpetas automáticamente para que el recomendador aprenda tus gustos.
                    </p>
                </div>

                <div className="ml-segmentado" role="group" aria-label="Origen de importación">
                    <button type="button" aria-pressed={tab === 'file'} onClick={() => { setTab('file'); setError(null) }}>
                        <FileUp size={14} /> Archivo .tachibk / .json
                    </button>
                    <button type="button" aria-pressed={tab === 'suwayomi'} onClick={() => { setTab('suwayomi'); setError(null) }}>
                        <Server size={14} /> Biblioteca Suwayomi
                    </button>
                </div>

                {tab === 'file' ? (
                    <form onSubmit={handleImportFile} className="d-flex flex-column gap-3">
                        <div>
                            <label className="ml-label" htmlFor="yomi-backup-file">
                                Respaldo (.tachibk, .proto.gz o .json)
                            </label>
                            <input
                                id="yomi-backup-file"
                                type="file"
                                accept=".tachibk,.proto.gz,.gz,.json"
                                className="ml-input w-100"
                                onChange={(e) => {
                                    setSelectedFile(e.target.files?.[0] ?? null)
                                    setError(null)
                                    setResult(null)
                                }}
                            />
                            {selectedFile && (
                                <p className="small text-secondary mt-1 mb-0">
                                    Archivo seleccionado: <strong className="text-white">{selectedFile.name}</strong> ({(selectedFile.size / 1024).toFixed(1)} KB)
                                </p>
                            )}
                        </div>

                        <label className="d-flex align-items-center gap-2 small text-secondary" style={{ cursor: 'pointer' }}>
                            <input
                                type="checkbox"
                                checked={allowRemoteLookup}
                                onChange={(e) => setAllowRemoteLookup(e.target.checked)}
                            />
                            <span>Buscar en AniList hasta 20 títulos que aún no estén en la BD local</span>
                        </label>

                        <div className="d-flex justify-content-end gap-2">
                            <button type="button" className="ml-btn ml-btn-fantasma" onClick={resetAndClose} disabled={loading}>
                                Cerrar
                            </button>
                            <button type="submit" className="ml-btn ml-btn-acento" disabled={!selectedFile || loading}>
                                {loading ? <Loader2 size={15} style={{ animation: 'spin 1s linear infinite' }} /> : <FileUp size={15} />}
                                <span>{loading ? 'Importando…' : 'Importar respaldo'}</span>
                            </button>
                        </div>
                    </form>
                ) : (
                    <div className="d-flex flex-column gap-3">
                        <div className="p-3 rounded-3" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.08)' }}>
                            <div className="small text-secondary">Servidor configurado:</div>
                            <div className="fw-semibold text-white">
                                {suwayomiConfig.enabled && suwayomiConfig.serverUrl
                                    ? suwayomiConfig.serverUrl
                                    : 'No configurado (ve a Perfil → Integraciones)'}
                            </div>
                        </div>

                        <label className="d-flex align-items-center gap-2 small text-secondary" style={{ cursor: 'pointer' }}>
                            <input
                                type="checkbox"
                                checked={allowRemoteLookup}
                                onChange={(e) => setAllowRemoteLookup(e.target.checked)}
                            />
                            <span>Buscar en AniList hasta 20 títulos que aún no estén en la BD local</span>
                        </label>

                        <div className="d-flex justify-content-end gap-2">
                            <button type="button" className="ml-btn ml-btn-fantasma" onClick={resetAndClose} disabled={loading}>
                                Cerrar
                            </button>
                            <button
                                type="button"
                                className="ml-btn ml-btn-acento"
                                onClick={handleImportSuwayomi}
                                disabled={loading || !suwayomiConfig.enabled}
                            >
                                {loading ? <Loader2 size={15} style={{ animation: 'spin 1s linear infinite' }} /> : <Server size={15} />}
                                <span>{loading ? 'Leyendo biblioteca…' : 'Importar desde Suwayomi'}</span>
                            </button>
                        </div>
                    </div>
                )}

                {error && (
                    <div className="small text-danger d-flex align-items-center gap-1.5" role="alert">
                        <AlertCircle size={14} />
                        <span>{error}</span>
                    </div>
                )}

                {result && (
                    <div className="p-3 rounded-3" style={{ background: 'rgba(52, 211, 153, 0.08)', border: '1px solid rgba(52, 211, 153, 0.3)' }}>
                        <div className="d-flex align-items-center gap-2 fw-semibold text-white small mb-1">
                            <CheckCircle2 size={16} className="text-success" />
                            <span>{result.message}</span>
                        </div>
                        {result.not_found_sample.length > 0 && (
                            <p className="small text-secondary mb-0 mt-1">
                                Sin coincidencia ({result.not_found_count}): {result.not_found_sample.slice(0, 6).join(', ')}
                            </p>
                        )}
                    </div>
                )}
            </div>
        </Dialogo>
    )
}
