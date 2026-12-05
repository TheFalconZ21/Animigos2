/**
 * Lector local en cliente (Zero-Server, sin scrapers ni dependencias externas) para:
 * - Archivos de cómic/manga `.cbz` y `.zip` (imágenes ordenadas naturalmente, agrupadas por carpetas si existen)
 * - Novelas ligeras `.epub`, `.txt` y `.md` (extracción segura de capítulos y párrafos vía DOMParser + DecompressionStream)
 */

export interface LocalComicChapter {
    id: string
    title: string
    chapterNumber: number
    pageUrls: string[]
}

export interface LocalNovelChapter {
    id: string
    title: string
    chapterNumber: number
    paragraphs: string[]
}

interface RawZipEntry {
    name: string
    compressionMethod: number
    compressedSize: number
    localHeaderOffset: number
}

async function inflateRaw(compressed: Uint8Array): Promise<Uint8Array> {
    if (typeof DecompressionStream === 'undefined') {
        throw new Error('Tu navegador no soporta DecompressionStream para descomprimir archivos ZIP/CBZ/EPUB.')
    }
    const ds = new DecompressionStream('deflate-raw')
    const blob = new Blob([compressed as unknown as BlobPart])
    const decompressedStream = blob.stream().pipeThrough(ds)
    const ab = await new Response(decompressedStream).arrayBuffer()
    return new Uint8Array(ab)
}

export async function readZipArchive(buffer: ArrayBuffer): Promise<Map<string, Uint8Array>> {
    const view = new DataView(buffer)
    const bytes = new Uint8Array(buffer)
    const minEocdSize = 22
    const maxComment = 65535
    const searchStart = Math.max(0, buffer.byteLength - minEocdSize - maxComment)

    let eocdOffset = -1
    for (let i = buffer.byteLength - minEocdSize; i >= searchStart; i--) {
        if (view.getUint32(i, true) === 0x06054b50) {
            eocdOffset = i
            break
        }
    }

    if (eocdOffset < 0) {
        throw new Error('El archivo seleccionado no es un contenedor ZIP / CBZ / EPUB válido.')
    }

    const totalEntries = view.getUint16(eocdOffset + 10, true)
    const cdOffset = view.getUint32(eocdOffset + 16, true)
    const decoder = new TextDecoder('utf-8')

    const entries: RawZipEntry[] = []
    let ptr = cdOffset
    for (let idx = 0; idx < totalEntries && ptr + 46 <= buffer.byteLength; idx++) {
        const sig = view.getUint32(ptr, true)
        if (sig !== 0x02014b50) break

        const compressionMethod = view.getUint16(ptr + 10, true)
        const compressedSize = view.getUint32(ptr + 20, true)
        const nameLen = view.getUint16(ptr + 28, true)
        const extraLen = view.getUint16(ptr + 30, true)
        const commentLen = view.getUint16(ptr + 32, true)
        const localHeaderOffset = view.getUint32(ptr + 42, true)

        const nameBytes = bytes.subarray(ptr + 46, ptr + 46 + nameLen)
        const name = decoder.decode(nameBytes)

        if (!name.endsWith('/') && !name.startsWith('__MACOSX/')) {
            entries.push({
                name,
                compressionMethod,
                compressedSize,
                localHeaderOffset,
            })
        }

        ptr += 46 + nameLen + extraLen + commentLen
    }

    const extracted = new Map<string, Uint8Array>()
    for (const entry of entries) {
        const lh = entry.localHeaderOffset
        if (lh + 30 > buffer.byteLength) continue
        if (view.getUint32(lh, true) !== 0x04034b50) continue

        const lNameLen = view.getUint16(lh + 26, true)
        const lExtraLen = view.getUint16(lh + 28, true)
        const dataStart = lh + 30 + lNameLen + lExtraLen
        const dataEnd = Math.min(buffer.byteLength, dataStart + entry.compressedSize)
        const slice = bytes.subarray(dataStart, dataEnd)

        if (entry.compressionMethod === 0) {
            extracted.set(entry.name, slice)
        } else if (entry.compressionMethod === 8) {
            const out = await inflateRaw(slice)
            extracted.set(entry.name, out)
        }
    }

    return extracted
}

function guessChapterNumber(label: string, fallback: number): number {
    const match = label.match(/(?:cap[íi]tulo|cap\.?|ch(?:apter)?\.?|ep\.?|#|\b)(\d{1,4})(?:\b|\D)/i)
    if (match && match[1]) {
        const parsed = parseInt(match[1], 10)
        if (Number.isFinite(parsed) && parsed > 0) return parsed
    }
    return fallback
}

function mimeForImage(name: string): string {
    const lower = name.toLowerCase()
    if (lower.endsWith('.png')) return 'image/png'
    if (lower.endsWith('.webp')) return 'image/webp'
    if (lower.endsWith('.gif')) return 'image/gif'
    if (lower.endsWith('.avif')) return 'image/avif'
    return 'image/jpeg'
}

export async function parseLocalComicFiles(
    files: FileList | File[],
    baseChapter = 1
): Promise<LocalComicChapter[]> {
    const list = Array.from(files)
    if (list.length === 0) return []

    // Caso 1: Selección directa de imágenes sueltas
    const directImages = list.filter((f) => /\.(jpe?g|png|webp|gif|avif)$/i.test(f.name))
    if (directImages.length > 0 && directImages.length === list.length) {
        directImages.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))
        return [
            {
                id: `local-imgs-${Date.now()}`,
                title: `Capítulo ${baseChapter}`,
                chapterNumber: baseChapter,
                pageUrls: directImages.map((img) => URL.createObjectURL(img)),
            },
        ]
    }

    // Caso 2: Uno o varios archivos .cbz / .zip
    const chapters: LocalComicChapter[] = []
    let runningChapter = baseChapter

    for (const file of list) {
        if (!/\.(cbz|zip)$/i.test(file.name)) continue
        const buffer = await file.arrayBuffer()
        const archive = await readZipArchive(buffer)
        const imageEntries = Array.from(archive.entries())
            .filter(([name]) => /\.(jpe?g|png|webp|gif|avif)$/i.test(name))
            .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))

        if (imageEntries.length === 0) continue

        // Agrupar por subcarpeta si el ZIP contiene varios capítulos
        const byFolder = new Map<string, [string, Uint8Array][]>()
        for (const item of imageEntries) {
            const parts = item[0].split('/').filter(Boolean)
            const folder = parts.length > 1 ? parts.slice(0, -1).join(' / ') : ''
            const arr = byFolder.get(folder) ?? []
            arr.push(item)
            byFolder.set(folder, arr)
        }

        const cleanFileBase = file.name.replace(/\.(cbz|zip)$/i, '')
        if (byFolder.size <= 1) {
            const chNum = guessChapterNumber(cleanFileBase, runningChapter)
            const urls = imageEntries.map(
                ([name, data]) => URL.createObjectURL(new Blob([data as unknown as BlobPart], { type: mimeForImage(name) }))
            )
            chapters.push({
                id: `cbz-${file.name}-${chNum}`,
                title: cleanFileBase || `Capítulo ${chNum}`,
                chapterNumber: chNum,
                pageUrls: urls,
            })
            runningChapter = chNum + 1
        } else {
            for (const [folder, items] of byFolder.entries()) {
                const label = folder || cleanFileBase
                const chNum = guessChapterNumber(label, runningChapter)
                const urls = items.map(
                    ([name, data]) => URL.createObjectURL(new Blob([data as unknown as BlobPart], { type: mimeForImage(name) }))
                )
                chapters.push({
                    id: `cbz-${file.name}-${label}`,
                    title: label,
                    chapterNumber: chNum,
                    pageUrls: urls,
                })
                runningChapter = chNum + 1
            }
        }
    }

    return chapters
}

function resolveRelativePath(baseFile: string, href: string): string {
    const cleanHref = href.split('#')[0].split('?')[0]
    const baseParts = baseFile.split('/').slice(0, -1)
    for (const seg of cleanHref.split('/')) {
        if (!seg || seg === '.') continue
        if (seg === '..') baseParts.pop()
        else baseParts.push(seg)
    }
    return baseParts.join('/')
}

export async function parseLocalNovelFile(
    file: File,
    baseChapter = 1
): Promise<LocalNovelChapter[]> {
    const lower = file.name.toLowerCase()

    // Caso 1: Texto plano o Markdown (.txt / .md)
    if (lower.endsWith('.txt') || lower.endsWith('.md')) {
        const rawText = await file.text()
        const lines = rawText.replace(/\r\n/g, '\n').split('\n')
        const chapters: LocalNovelChapter[] = []
        let currentTitle = file.name.replace(/\.(txt|md)$/i, '')
        let currentParas: string[] = []
        let buffer: string[] = []
        const headingRegex = /^(?:#{1,3}\s+(.+)|((?:cap[íi]tulo|chapter|pr[óo]logo|ep[íi]logo|volumen|parte)\s+[\w\d.: -]+))$/i

        const flushPara = () => {
            if (buffer.length > 0) {
                const joined = buffer.join(' ').trim()
                if (joined) currentParas.push(joined)
                buffer = []
            }
        }

        const flushChapter = () => {
            flushPara()
            if (currentParas.length > 0) {
                const idx = chapters.length
                const chNum = guessChapterNumber(currentTitle, baseChapter + idx)
                chapters.push({
                    id: `txt-ch-${idx}`,
                    title: currentTitle,
                    chapterNumber: chNum,
                    paragraphs: currentParas,
                })
                currentParas = []
            }
        }

        for (const line of lines) {
            const trimmed = line.trim()
            if (!trimmed) {
                flushPara()
                continue
            }
            const m = trimmed.match(headingRegex)
            if (m && (currentParas.length > 0 || buffer.length > 0)) {
                flushChapter()
                currentTitle = (m[1] || m[2] || trimmed).trim()
            } else if (m && currentParas.length === 0 && buffer.length === 0) {
                currentTitle = (m[1] || m[2] || trimmed).trim()
            } else {
                buffer.push(trimmed)
            }
        }
        flushChapter()

        if (chapters.length === 0 && rawText.trim()) {
            return [
                {
                    id: 'txt-single',
                    title: currentTitle || `Capítulo ${baseChapter}`,
                    chapterNumber: baseChapter,
                    paragraphs: rawText
                        .split(/\n{2,}/)
                        .map((p) => p.trim())
                        .filter(Boolean),
                },
            ]
        }
        return chapters
    }

    // Caso 2: Archivo estándar .epub (ZIP + OPF + XHTML)
    const buffer = await file.arrayBuffer()
    const archive = await readZipArchive(buffer)
    const decoder = new TextDecoder('utf-8')
    const parser = new DOMParser()

    let opfPath = ''
    const containerBytes = archive.get('META-INF/container.xml')
    if (containerBytes) {
        const containerDoc = parser.parseFromString(decoder.decode(containerBytes), 'application/xml')
        const rootfile = containerDoc.querySelector('rootfile')
        opfPath = rootfile?.getAttribute('full-path') || ''
    }
    if (!opfPath) {
        opfPath = Array.from(archive.keys()).find((k) => k.toLowerCase().endsWith('.opf')) || ''
    }

    let orderedHtmlPaths: string[] = []
    if (opfPath && archive.has(opfPath)) {
        const opfDoc = parser.parseFromString(decoder.decode(archive.get(opfPath)!), 'application/xml')
        const manifestMap = new Map<string, string>()
        opfDoc.querySelectorAll('manifest > item').forEach((item) => {
            const id = item.getAttribute('id')
            const href = item.getAttribute('href')
            const mediaType = item.getAttribute('media-type') || ''
            if (id && href && (mediaType.includes('html') || /\.(x?html|htm)$/i.test(href))) {
                manifestMap.set(id, resolveRelativePath(opfPath, decodeURIComponent(href)))
            }
        })
        opfDoc.querySelectorAll('spine > itemref').forEach((ref) => {
            const idref = ref.getAttribute('idref')
            if (idref && manifestMap.has(idref)) {
                orderedHtmlPaths.push(manifestMap.get(idref)!)
            }
        })
    }

    if (orderedHtmlPaths.length === 0) {
        orderedHtmlPaths = Array.from(archive.keys())
            .filter((k) => /\.(x?html|htm)$/i.test(k))
            .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    }

    const chapters: LocalNovelChapter[] = []
    let runningNum = baseChapter

    for (const htmlPath of orderedHtmlPaths) {
        const rawBytes = archive.get(htmlPath)
        if (!rawBytes) continue
        const htmlStr = decoder.decode(rawBytes)
        const doc = parser.parseFromString(htmlStr, 'text/html')

        const headingEl = doc.querySelector('h1, h2, h3, title')
        const rawHeading = headingEl?.textContent?.replace(/\s+/g, ' ').trim() || ''

        const paragraphs: string[] = []
        const blockNodes = doc.querySelectorAll('p, blockquote, li, h2, h3, h4')
        if (blockNodes.length > 0) {
            blockNodes.forEach((node) => {
                const txt = node.textContent?.replace(/\s+/g, ' ').trim() || ''
                if (txt && txt !== rawHeading) {
                    paragraphs.push(txt)
                }
            })
        } else {
            const bodyTxt = doc.body?.textContent?.trim() || ''
            bodyTxt
                .split(/\n{2,}/)
                .map((s) => s.replace(/\s+/g, ' ').trim())
                .filter(Boolean)
                .forEach((p) => paragraphs.push(p))
        }

        // Omitir páginas vacías o cubiertas sin texto sustancial
        if (paragraphs.join(' ').length < 25) continue

        const title = rawHeading || `Sección ${chapters.length + 1}`
        const chNum = guessChapterNumber(title, runningNum)
        chapters.push({
            id: `epub-${chapters.length}-${htmlPath}`,
            title,
            chapterNumber: chNum,
            paragraphs,
        })
        runningNum = chNum + 1
    }

    return chapters
}
