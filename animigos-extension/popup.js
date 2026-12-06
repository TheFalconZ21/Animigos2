const DEFAULT_API_BASE = 'https://api.animigos.app'
const DEFAULT_SUWAYOMI_URL = 'http://127.0.0.1:4567'

const apiBaseInput = document.getElementById('apiBase')
const syncTokenInput = document.getElementById('syncToken')
const enabledToggle = document.getElementById('enabledToggle')
const saveBtn = document.getElementById('saveBtn')
const clearLogsBtn = document.getElementById('clearLogsBtn')
const suwayomiUrlInput = document.getElementById('suwayomiUrl')
const suwayomiBadge = document.getElementById('suwayomiBadge')
const grantSuwayomiBtn = document.getElementById('grantSuwayomiBtn')
const statusMsg = document.getElementById('statusMsg')
const logsList = document.getElementById('logsList')

function showStatus(text, isError = false) {
  statusMsg.textContent = text
  statusMsg.className = isError ? 'status status-error' : 'status'
  statusMsg.hidden = false
  setTimeout(() => {
    statusMsg.hidden = true
  }, 3600)
}

function renderLogs(logs) {
  logsList.innerHTML = ''
  if (!Array.isArray(logs) || logs.length === 0) {
    const li = document.createElement('li')
    li.className = 'empty'
    li.textContent = 'Aún no se han registrado episodios.'
    logsList.appendChild(li)
    return
  }

  for (const item of logs) {
    const li = document.createElement('li')
    const top = document.createElement('div')
    top.className = 'log-top'

    const titleSpan = document.createElement('span')
    titleSpan.textContent = `${item.title} · Ep. ${item.episode}`

    const stateSpan = document.createElement('span')
    stateSpan.className = item.ok ? 'log-ok' : 'log-err'
    stateSpan.textContent = item.ok ? '✓' : '!'

    top.appendChild(titleSpan)
    top.appendChild(stateSpan)

    const meta = document.createElement('div')
    meta.className = 'log-meta'
    const timeStr = item.at
      ? new Date(item.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      : ''
    meta.textContent = `${item.source || ''} · ${item.detail || ''} ${timeStr ? `(${timeStr})` : ''}`

    li.appendChild(top)
    li.appendChild(meta)
    logsList.appendChild(li)
  }
}

async function probeSuwayomi(rawUrl) {
  const cleanUrl = (rawUrl || DEFAULT_SUWAYOMI_URL).trim().replace(/\/+$/, '')
  try {
    const resp = await chrome.runtime.sendMessage({
      type: 'ANIMIGOS_SUWAYOMI_BRIDGE',
      action: 'SUWAYOMI_PING',
      payload: { serverUrl: cleanUrl },
    })
    if (resp && resp.ok && resp.aboutServer) {
      const ver = resp.aboutServer.version || 'activo'
      suwayomiBadge.textContent = `Conectado (${ver})`
      suwayomiBadge.className = 'bridge-badge is-ok'
      return { ok: true, version: ver }
    }
    suwayomiBadge.textContent = 'Sin respuesta'
    suwayomiBadge.className = 'bridge-badge is-warn'
    return { ok: false, error: resp?.error || 'Servidor apagado o sin permiso' }
  } catch (err) {
    suwayomiBadge.textContent = 'Offline'
    suwayomiBadge.className = 'bridge-badge is-warn'
    return { ok: false, error: String(err) }
  }
}

async function loadState() {
  const data = await chrome.storage.local.get({
    apiBase: DEFAULT_API_BASE,
    syncToken: '',
    enabled: true,
    suwayomiUrl: DEFAULT_SUWAYOMI_URL,
    logs: [],
  })
  apiBaseInput.value = data.apiBase || DEFAULT_API_BASE
  syncTokenInput.value = data.syncToken || ''
  enabledToggle.checked = data.enabled !== false
  suwayomiUrlInput.value = data.suwayomiUrl || DEFAULT_SUWAYOMI_URL
  renderLogs(data.logs)
  void probeSuwayomi(suwayomiUrlInput.value)
}

saveBtn.addEventListener('click', async () => {
  const apiBase = (apiBaseInput.value || DEFAULT_API_BASE).trim().replace(/\/+$/, '')
  const syncToken = (syncTokenInput.value || '').trim()
  const enabled = Boolean(enabledToggle.checked)
  const suwayomiUrl = (suwayomiUrlInput.value || DEFAULT_SUWAYOMI_URL).trim().replace(/\/+$/, '')
  await chrome.storage.local.set({ apiBase, syncToken, enabled, suwayomiUrl })
  showStatus('Configuración guardada correctamente.')
})

grantSuwayomiBtn.addEventListener('click', async () => {
  const raw = (suwayomiUrlInput.value || DEFAULT_SUWAYOMI_URL).trim()
  let parsed
  try {
    parsed = new URL(raw)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('Esquema inválido')
    }
  } catch {
    showStatus('Ingresa una URL http:// o https:// válida para Suwayomi.', true)
    return
  }

  const originPattern = `${parsed.origin}/*`
  try {
    if (chrome.permissions && chrome.permissions.request) {
      const granted = await chrome.permissions.request({ origins: [originPattern] })
      if (!granted) {
        showStatus('Permiso de host denegado por el usuario.', true)
        return
      }
    }
    const cleanUrl = `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '')
    await chrome.storage.local.set({ suwayomiUrl: cleanUrl })
    const res = await probeSuwayomi(cleanUrl)
    if (res.ok) {
      showStatus(`Puente Suwayomi conectado (${res.version}).`)
    } else {
      showStatus(`Permiso concedido, pero Suwayomi no respondió en ${cleanUrl}.`, true)
    }
  } catch (err) {
    showStatus(`Error solicitando permiso: ${err instanceof Error ? err.message : String(err)}`, true)
  }
})

enabledToggle.addEventListener('change', async () => {
  await chrome.storage.local.set({ enabled: Boolean(enabledToggle.checked) })
})

clearLogsBtn.addEventListener('click', async () => {
  await chrome.storage.local.set({ logs: [] })
  renderLogs([])
  showStatus('Historial local limpiado.')
})

loadState()
