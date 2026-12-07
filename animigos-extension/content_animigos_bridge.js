/**
 * Animigos Sync — Content Script Bridge para Suwayomi-Server
 * Inyectado exclusivamente en orígenes oficiales de Animigos:
 *   - https://www.animigos.app/*
 *   - http://localhost:5173/*
 *   - http://127.0.0.1:5173/*
 *
 * Reenvía de forma segura peticiones `window.postMessage` del canal
 * `ANIMIGOS_SUWAYOMI_BRIDGE` hacia el Service Worker (Manifest V3) para
 * evitar bloqueos CORS y Mixed Content contra instancias locales de Suwayomi.
 */

;(function initAnimigosSuwayomiBridge() {
  const CHANNEL = 'ANIMIGOS_SUWAYOMI_BRIDGE'
  const ALLOWED_ACTIONS = new Set([
    'SUWAYOMI_PING',
    'SUWAYOMI_GRAPHQL',
    'SUWAYOMI_FETCH_IMAGE',
  ])

  const markBridgeReady = () => {
    try {
      if (document.documentElement) {
        document.documentElement.dataset.animigosSuwayomiBridge = '1.1.0'
      }
    } catch {
      // Ignorar si aún no existe documentElement
    }
  }

  markBridgeReady()
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', markBridgeReady, { once: true })
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window) return
    const msg = event.data
    if (!msg || typeof msg !== 'object') return
    if (msg.channel !== CHANNEL || msg.direction !== 'TO_EXTENSION') return

    const { requestId, action, payload } = msg
    if (!requestId || typeof requestId !== 'string' || !ALLOWED_ACTIONS.has(action)) {
      return
    }

    try {
      chrome.runtime.sendMessage(
        {
          type: CHANNEL,
          action,
          payload: payload && typeof payload === 'object' ? payload : {},
        },
        (response) => {
          const runtimeErr = chrome.runtime.lastError
          if (runtimeErr) {
            window.postMessage(
              {
                channel: CHANNEL,
                direction: 'FROM_EXTENSION',
                requestId,
                response: {
                  ok: false,
                  error: runtimeErr.message || 'No se pudo contactar con Animigos Sync.',
                },
              },
              window.location.origin
            )
            return
          }

          window.postMessage(
            {
              channel: CHANNEL,
              direction: 'FROM_EXTENSION',
              requestId,
              response: response || { ok: false, error: 'Respuesta vacía del puente.' },
            },
            window.location.origin
          )
        }
      )
    } catch (err) {
      window.postMessage(
        {
          channel: CHANNEL,
          direction: 'FROM_EXTENSION',
          requestId,
          response: {
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          },
        },
        window.location.origin
      )
    }
  })
})()
