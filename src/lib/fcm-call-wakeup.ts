import type {Space} from './space'
import {identity} from './identity'

// Public Worker endpoint; Firebase Admin credentials remain only in Cloudflare Secrets.
export const FCM_CALL_WORKER_URL = 'https://onepair-fcm.onepair-fcm.workers.dev'

/** Ask the Worker to send a content-free, pair-secret-authorized incoming-call wake-up. */
export const sendFcmCallWakeup = async (space: Space, video: boolean) => {
  const pair = space.pair
  const record = (event: string) => {
    try {
      localStorage.setItem('onepair.fcmSenderDiagnostic', JSON.stringify({event, at: Date.now()}))
    } catch {
      // Diagnostics are optional and must never block call signalling.
    }
  }
  if (!pair.id || !pair.secret || !pair.peerDevice) {
    record('missing_pair_data')
    return false
  }
  record('request_started')
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 5_000)
  try {
    const response = await fetch(`${FCM_CALL_WORKER_URL}/call`, {
      method: 'POST',
      signal: controller.signal,
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        pairId: pair.id,
        pairSecret: pair.secret,
        recipientDevice: pair.peerDevice,
        callerName: identity.get().profile.name.trim().slice(0, 80) || 'Your pair',
        video
      })
    })
    record(response.ok ? `worker_accepted_http_${response.status}` : `worker_rejected_http_${response.status}`)
    return response.ok
  } catch (error) {
    // A failed push must never prevent the normal P2P reconnect / ntfy fallback.
    record(controller.signal.aborted ? 'request_timeout' : `request_failed_${error instanceof Error ? error.name : 'unknown'}`)
    return false
  } finally {
    clearTimeout(timeout)
  }
}
