/**
 * Cliente ligero y opcional para la API pública oficial de MangaDex (sin scrapers ni backends intermedios).
 * Solo consulta metadatos públicos y capítulos alojados directamente en MangaDex@Home (sin enlaces externos).
 */

export interface MangaDexChapterSummary {
    id: string
    chapter: string
    chapterNumber: number
    title: string
    language: string
    pages: number
    groupName?: string
}

const MANGADEX_API = 'https://api.mangadex.org'

export async function searchMangaDexChaptersByTitle(
    title: string,
    altTitle?: string
): Promise<{ mangaDexId: string | null; chapters: MangaDexChapterSummary[] }> {
    const candidates = [title, altTitle].map((t) => (t || '').trim()).filter(Boolean)
    if (candidates.length === 0) return { mangaDexId: null, chapters: [] }

    let mangaDexId: string | null = null
    for (const q of candidates) {
        const searchUrl = `${MANGADEX_API}/manga?title=${encodeURIComponent(q)}&limit=5&order[relevance]=desc`
        const res = await fetch(searchUrl, { headers: { Accept: 'application/json' } })
        if (!res.ok) continue
        const json = await res.json()
        const first = Array.isArray(json?.data) ? json.data[0] : null
        if (first?.id) {
            mangaDexId = String(first.id)
            break
        }
    }

    if (!mangaDexId) {
        return { mangaDexId: null, chapters: [] }
    }

    const feedParams = new URLSearchParams()
    feedParams.append('translatedLanguage[]', 'es-la')
    feedParams.append('translatedLanguage[]', 'es')
    feedParams.append('translatedLanguage[]', 'en')
    feedParams.append('order[chapter]', 'asc')
    feedParams.append('includes[]', 'scanlation_group')
    feedParams.set('limit', '100')

    const feedRes = await fetch(`${MANGADEX_API}/manga/${mangaDexId}/feed?${feedParams.toString()}`, {
        headers: { Accept: 'application/json' },
    })
    if (!feedRes.ok) {
        return { mangaDexId, chapters: [] }
    }

    const feedData = await feedRes.json()
    const rawList = Array.isArray(feedData?.data) ? feedData.data : []

    const langPriority: Record<string, number> = { 'es-la': 1, es: 2, en: 3 }
    const byChapterKey = new Map<string, MangaDexChapterSummary>()

    for (const item of rawList) {
        const attrs = item?.attributes || {}
        if (attrs.externalUrl || !attrs.pages || attrs.pages <= 0) continue

        const chStr = String(attrs.chapter || '1').trim()
        const chNum = Math.max(1, Math.floor(parseFloat(chStr) || 1))
        const lang = String(attrs.translatedLanguage || 'en')
        const rels = Array.isArray(item?.relationships) ? item.relationships : []
        const groupRel = rels.find((r: any) => r?.type === 'scanlation_group')
        const groupName = groupRel?.attributes?.name || ''

        const candidate: MangaDexChapterSummary = {
            id: String(item.id),
            chapter: chStr,
            chapterNumber: chNum,
            title: attrs.title ? `Cap. ${chStr} — ${attrs.title}` : `Capítulo ${chStr}`,
            language: lang.toUpperCase(),
            pages: Number(attrs.pages),
            groupName,
        }

        const existing = byChapterKey.get(chStr)
        if (!existing || (langPriority[lang] || 99) < (langPriority[existing.language.toLowerCase()] || 99)) {
            byChapterKey.set(chStr, candidate)
        }
    }

    const chapters = Array.from(byChapterKey.values()).sort(
        (a, b) => parseFloat(a.chapter || '0') - parseFloat(b.chapter || '0')
    )
    return { mangaDexId, chapters }
}

export async function fetchMangaDexChapterPages(chapterId: string, dataSaver = true): Promise<string[]> {
    const res = await fetch(`${MANGADEX_API}/at-home/server/${encodeURIComponent(chapterId)}`, {
        headers: { Accept: 'application/json' },
    })
    if (!res.ok) {
        throw new Error(`No se pudieron obtener las páginas desde MangaDex (${res.status}).`)
    }
    const data = await res.json()
    const baseUrl = data?.baseUrl
    const hash = data?.chapter?.hash
    const files: string[] = dataSaver
        ? data?.chapter?.dataSaver || data?.chapter?.data || []
        : data?.chapter?.data || []

    if (!baseUrl || !hash || files.length === 0) {
        throw new Error('Este capítulo no tiene páginas públicas disponibles en MangaDex@Home.')
    }

    const folder = dataSaver && Array.isArray(data?.chapter?.dataSaver) && data.chapter.dataSaver.length > 0
        ? 'data-saver'
        : 'data'
    return files.map((f) => `${baseUrl}/${folder}/${hash}/${f}`)
}
