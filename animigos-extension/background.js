/**
 * Animigos Sync — Background Service Worker (Manifest V3)
 * 1) Recibe eventos de episodios vistos desde Crunchyroll/Netflix y los envía
 *    al endpoint autenticado de Animigos usando X-Animigos-Sync-Token.
 * 2) Actúa como puente local sin CORS (`ANIMIGOS_SUWAYOMI_BRIDGE`) hacia la
 *    instancia personal de Suwayomi-Server del usuario (`SUWAYOMI_PING`,
 *    `SUWAYOMI_GRAPHQL`, `SUWAYOMI_FETCH_IMAGE`).
 */

const DEFAULT_API_BASE = 'https://api.animigos.app'
const MAX_LOGS = 15
const EXTENSION_VERSION = chrome.runtime.getManifest?.()?.version || '1.1.0'

// Caché efímera en memoria de tokens JWT de Suwayomi (UI_LOGIN / SIMPLE_LOGIN)
const jwtCache = new Map()

async function getConfig() {
  const data = await chrome.storage.local.get({
    apiBase: DEFAULT_API_BASE,
    syncToken: '',
    enabled: true,
    suwayomiUrl: 'http://127.0.0.1:4567',
    logs: [],
  })
  return {
    apiBase: (data.apiBase || DEFAULT_API_BASE).trim().replace(/\/+$/, ''),
    syncToken: (data.syncToken || '').trim(),
    enabled: data.enabled !== false,
    suwayomiUrl: (data.suwayomiUrl || 'http://127.0.0.1:4567').trim().replace(/\/+$/, ''),
    logs: Array.isArray(data.logs) ? data.logs : [],
  }
}

async function appendLog(entry) {
  const { logs } = await getConfig()
  const updated = [entry, ...logs].slice(0, MAX_LOGS)
  await chrome.storage.local.set({ logs: updated })
}

function flashBadge(text, color) {
  try {
    chrome.action.setBadgeText({ text })
    chrome.action.setBadgeBackgroundColor({ color })
    setTimeout(() => {
      chrome.action.setBadgeText({ text: '' })
    }, 5000)
  } catch {
    // Ignorar si el navegador no soporta badge temporal
  }
}

/**
 * Valida que una URL tenga estrictamente esquema HTTP o HTTPS válido (previene SSRF sobre esquemas locales).
 */
function normalizeHttpBaseUrl(rawUrl) {
  const clean = String(rawUrl || '').trim()
  if (!clean) {
    throw new Error('URL de Suwayomi vacía.')
  }
  let parsed
  try {
    parsed = new URL(clean)
  } catch {
    throw new Error('URL de Suwayomi inválida.')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Solo se permiten URLs con esquema http:// o https://.')
  }
  return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '')
}

function normalizeImageTargetUrl(serverBase, rawTarget) {
  const targetStr = String(rawTarget || '').trim()
  if (!targetStr) {
    throw new Error('URL de imagen vacía.')
  }
  let resolved
  if (/^https?:\/\//i.test(targetStr)) {
    resolved = new URL(targetStr)
  } else {
    const prefix = targetStr.startsWith('/') ? '' : '/'
    resolved = new URL(`${serverBase}${prefix}${targetStr}`)
  }
  if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
    throw new Error('Esquema de imagen no permitido.')
  }
  return resolved.toString()
}

function encodeBasicAuth(username, password) {
  const raw = `${username || ''}:${password || ''}`
  const bytes = new TextEncoder().encode(raw)
  let binary = ''
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i])
  }
  return `Basic ${btoa(binary)}`
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer)
  const chunkSize = 0x8000
  let binary = ''
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize)
    binary += String.fromCharCode.apply(null, chunk)
  }
  return btoa(binary)
}

async function resolveSuwayomiAuthHeaders(serverBase, auth, forceRefresh = false) {
  if (!auth || typeof auth !== 'object') return {}
  const mode = String(auth.authMode || 'none').toLowerCase()
  const username = String(auth.username || '').trim()
  const password = String(auth.password || '')

  if (mode === 'none' || (!username && !password && !auth.token)) {
    return {}
  }

  if (auth.token && typeof auth.token === 'string') {
    return { Authorization: `Bearer ${auth.token.trim()}` }
  }

  if (mode === 'basic') {
    return { Authorization: encodeBasicAuth(username, password) }
  }

  if (mode === 'simple_login') {
    const cacheKey = `${serverBase}::${username}`
    if (!forceRefresh && jwtCache.has(cacheKey)) {
      const cached = jwtCache.get(cacheKey)
      if (cached && cached.expiresAt > Date.now()) {
        return { Authorization: `Bearer ${cached.token}` }
      }
    }

    // Intentar mutación GraphQL login (UI_LOGIN JWT de Suwayomi v2+)
    try {
      const loginResp = await fetch(`${serverBase}/api/graphql`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          query:
            'mutation ($input: LoginInput!) { login(input: $input) { accessToken refreshToken } }',
          variables: { input: { username, password } },
        }),
      })
      const loginJson = await loginResp.json().catch(() => ({}))
      const accessToken = loginJson?.data?.login?.accessToken
      if (accessToken) {
        jwtCache.set(cacheKey, {
          token: accessToken,
          expiresAt: Date.now() + 4 * 60 * 1000,
        })
        return { Authorization: `Bearer ${accessToken}` }
      }
    } catch {
      // Continuar con fallback de sesión /login.html (SIMPLE_LOGIN clásico)
    }

    try {
      const formBody = new URLSearchParams({ user: username, pass: password })
      await fetch(`${serverBase}/login.html`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        credentials: 'include',
        body: formBody.toString(),
      })
    } catch {
      // Ignorar si no aplica
    }
    return {}
  }

  return {}
}

async function fetchWithTimeout(url, options, timeoutMs = 12000) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, { ...options, signal: controller.signal })
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw new Error(`Tiempo de espera agotado (${Math.round(timeoutMs / 1000)}s) al conectar con Suwayomi.`)
    }
    throw err
  } finally {
    clearTimeout(timer)
  }
}

async function handleSuwayomiBridge(action, payload) {
  if (action === 'SUWAYOMI_PING') {
    if (!payload?.serverUrl) {
      return {
        ok: true,
        bridge: true,
        extensionVersion: EXTENSION_VERSION,
      }
    }

    const serverBase = normalizeHttpBaseUrl(payload.serverUrl)
    const authHeaders = await resolveSuwayomiAuthHeaders(serverBase, payload.auth)
    const resp = await fetchWithTimeout(
      `${serverBase}/api/graphql`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          ...authHeaders,
        },
        credentials: 'include',
        body: JSON.stringify({
          query: '{ aboutServer { name version buildType revision } }',
        }),
      },
      10000
    )
    const json = await resp.json().catch(() => ({}))
    return {
      ok: resp.ok && !json.errors,
      bridge: true,
      extensionVersion: EXTENSION_VERSION,
      status: resp.status,
      aboutServer: json?.data?.aboutServer || null,
      errors: json?.errors || null,
    }
  }

  if (action === 'SUWAYOMI_GRAPHQL') {
    const serverBase = normalizeHttpBaseUrl(payload?.serverUrl)
    let authHeaders = await resolveSuwayomiAuthHeaders(serverBase, payload?.auth)

    let resp = await fetchWithTimeout(
      `${serverBase}/api/graphql`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          ...authHeaders,
        },
        credentials: 'include',
        body: JSON.stringify({
          query: String(payload?.query || ''),
          variables: payload?.variables || undefined,
        }),
      },
      14000
    )

    if (resp.status === 401 && payload?.auth?.authMode === 'simple_login') {
      authHeaders = await resolveSuwayomiAuthHeaders(serverBase, payload.auth, true)
      resp = await fetchWithTimeout(
        `${serverBase}/api/graphql`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            ...authHeaders,
          },
          credentials: 'include',
          body: JSON.stringify({
            query: String(payload?.query || ''),
            variables: payload?.variables || undefined,
          }),
        },
        14000
      )
    }

    const json = await resp.json().catch(() => ({}))
    if (!resp.ok) {
      return {
        ok: false,
        status: resp.status,
        error:
          json?.errors?.[0]?.message ||
          (resp.status === 401
            ? 'Autenticación rechazada por Suwayomi (401). Verifica usuario y contraseña.'
            : `Suwayomi respondió HTTP ${resp.status}.`),
      }
    }

    if (Array.isArray(json?.errors) && json.errors.length > 0 && !json.data) {
      return {
        ok: false,
        status: resp.status,
        error: json.errors[0]?.message || 'Error GraphQL en Suwayomi-Server.',
        errors: json.errors,
      }
    }

    return {
      ok: true,
      status: resp.status,
      data: json.data || null,
      errors: json.errors || null,
    }
  }

  if (action === 'SUWAYOMI_FETCH_IMAGE') {
    const serverBase = normalizeHttpBaseUrl(payload?.serverUrl)
    const imageUrl = normalizeImageTargetUrl(serverBase, payload?.imageUrl || payload?.imagePath)
    const authHeaders = await resolveSuwayomiAuthHeaders(serverBase, payload?.auth)

    const resp = await fetchWithTimeout(
      imageUrl,
      {
        method: 'GET',
        headers: {
          Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
          ...authHeaders,
        },
        credentials: 'include',
      },
      22000
    )

    if (!resp.ok) {
      return {
        ok: false,
        status: resp.status,
        error: `No se pudo descargar la página desde Suwayomi (HTTP ${resp.status}).`,
      }
    }

    const contentType = resp.headers.get('content-type') || 'image/jpeg'
    const buffer = await resp.arrayBuffer()
    const base64 = arrayBufferToBase64(buffer)
    return {
      ok: true,
      status: resp.status,
      contentType,
      dataUrl: `data:${contentType};base64,${base64}`,
    }
  }

  return { ok: false, error: `Acción desconocida: ${action}` }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== 'object') {
    return false
  }

  // 1. Puente local sin CORS para Suwayomi-Server
  if (message.type === 'ANIMIGOS_SUWAYOMI_BRIDGE') {
    ;(async () => {
      try {
        const result = await handleSuwayomiBridge(message.action, message.payload || {})
        sendResponse(result)
      } catch (err) {
        sendResponse({
          ok: false,
          bridge: true,
          extensionVersion: EXTENSION_VERSION,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    })()
    return true
  }

  // 2. Auto-tracking de Crunchyroll / Netflix
  if (message.type !== 'ANIMIGOS_EPISODE_WATCHED') {
    return false
  }

  ;(async () => {
    const config = await getConfig()
    if (!config.enabled) {
      sendResponse({ ok: false, skipped: true, reason: 'disabled' })
      return
    }
    if (!config.syncToken) {
      flashBadge('!', '#f59e0b')
      sendResponse({ ok: false, reason: 'missing_token' })
      return
    }

    const endpoint = `${config.apiBase}/api/users/integrations/extension/track/`
    try {
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Animigos-Sync-Token': config.syncToken,
        },
        body: JSON.stringify({
          source: message.source,
          title: message.title,
          episode: message.episode,
        }),
      })

      const data = await resp.json().catch(() => ({}))
      if (!resp.ok) {
        flashBadge('ERR', '#ef4444')
        await appendLog({
          at: new Date().toISOString(),
          source: message.source,
          title: message.title,
          episode: message.episode,
          ok: false,
          detail: data.error || `HTTP ${resp.status}`,
        })
        sendResponse({ ok: false, status: resp.status, error: data.error })
        return
      }

      if (data.matched) {
        flashBadge('✓', '#22c55e')
      } else {
        flashBadge('?', '#eab308')
      }

      await appendLog({
        at: new Date().toISOString(),
        source: message.source,
        title: data.anime_title || message.title,
        episode: data.episodes_watched || message.episode,
        ok: Boolean(data.matched),
        detail: data.matched
          ? `Sincronizado (${data.status || 'viendo'})`
          : 'Sin coincidencia en catálogo',
      })

      sendResponse({ ok: true, data })
    } catch (err) {
      flashBadge('ERR', '#ef4444')
      await appendLog({
        at: new Date().toISOString(),
        source: message.source,
        title: message.title,
        episode: message.episode,
        ok: false,
        detail: err instanceof Error ? err.message : 'Error de red',
      })
      sendResponse({ ok: false, error: String(err) })
    }
  })()

  return true
})
