import type {Space} from './space'
import {identity} from './identity'

// Public Worker endpoint; Firebase Admin credentials remain only in Cloudflare Secrets.
export const FCM_CALL_WORKER_URL = 'https://onepair-fcm.onepair-fcm.workers.dev'

/** Ask the Worker to send a content-free, pair-secret-authorized incoming-call wake-up. */
export const sendFcmCallWakeup = async (space: Space, video: boolean) => {
  const pair = space.pair
  if (!pair.id || !pair.secret || !pair.peerDevice) return false
  try {
    const response = await fetch(`${FCM_CALL_WORKER_URL}/call`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        pairId: pair.id,
        pairSecret: pair.secret,
        recipientDevice: pair.peerDevice,
        callerName: identity.get().profile.name.trim().slice(0, 80) || 'Your pair',
        video
      })
    })
    return response.ok
  } catch {
    // A failed push must never prevent the normal P2P reconnect / ntfy fallback.
    return false
  }
}
