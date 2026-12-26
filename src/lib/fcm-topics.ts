import {identity} from './identity'
import {nativeBridge} from './native'
import {hkdfHex} from './crypto'
import {fromB64} from './util'
import {onAppVisibility} from './platform'

/** Must match the Cloudflare Worker HKDF-SHA256 derivation exactly. */
export const fcmTopicForPairSecret = async (secret: string, deviceId: string) => {
  if (typeof deviceId !== 'string' || !deviceId || deviceId.length > 128 || /[\u0000-\u001f\u007f]/.test(deviceId)) {
    throw new Error('Invalid FCM recipient device ID')
  }
  return `onepair_${await hkdfHex(fromB64(secret), `fcm-topic:${deviceId}`, 32)}`
}

let initialized = false
let queue = Promise.resolve()
const TOPICS_STORAGE_KEY = 'onepair.fcmTopics'
const subscribed = new Map<string, string>()

const recordTopicSync = (event: string) => {
  try {
    localStorage.setItem('onepair.fcmTopicSyncDiagnostic', JSON.stringify({event, at: Date.now()}))
  } catch {
    // Diagnostics are optional and must never block FCM setup.
  }
}

const loadSubscribedTopics = () => {
  try {
    const stored = JSON.parse(localStorage.getItem(TOPICS_STORAGE_KEY) || '{}') as Record<string, unknown>
    for (const [pairId, topic] of Object.entries(stored)) {
      if (pairId && typeof topic === 'string' && /^onepair_[0-9a-f]{64}$/.test(topic)) {
        subscribed.set(pairId, topic)
      }
    }
  } catch {
    // A corrupt optional topic cache must not block app startup.
  }
}

const persistSubscribedTopics = () => {
  try {
    localStorage.setItem(TOPICS_STORAGE_KEY, JSON.stringify(Object.fromEntries(subscribed)))
  } catch {
    // Topic cache is only for best-effort cleanup; subscriptions still work in memory.
  }
}

const syncTopics = async () => {
  if (!nativeBridge) {
    recordTopicSync('native_bridge_unavailable')
    return
  }
  recordTopicSync('sync_started')
  const {pairs, deviceId} = identity.get()
  // Update native validation first: stale FCM topics must never display a call after unpairing.
  try {
    await nativeBridge.setActivePairIds({pairIdsJson: JSON.stringify(pairs.map(pair => pair.id))})
  } catch {
    // Fail closed: do not alter FCM subscriptions if the native allowlist could not be saved.
    recordTopicSync('active_pair_allowlist_save_failed')
    return
  }
  recordTopicSync(`active_pair_allowlist_saved_${pairs.length}`)
  const desired = new Map<string, string>()
  await Promise.all(pairs.map(async pair => {
    try {
      desired.set(pair.id, await fcmTopicForPairSecret(pair.secret, deviceId))
    } catch {
      // Invalid local pair data must not prevent other subscriptions from syncing.
    }
  }))

  for (const [pairId, topic] of subscribed) {
    if (desired.get(pairId) === topic) continue
    try {
      await nativeBridge.unsubscribeFromTopic({topic})
      subscribed.delete(pairId)
      persistSubscribedTopics()
    } catch {
      // Keep the old entry so a later identity change can retry.
    }
  }

  recordTopicSync(`topics_derived_${desired.size}`)
  let succeeded = 0
  let failed = 0
  for (const [pairId, topic] of desired) {
    // Reconfirm on every app startup/foreground sync. The local cache alone cannot
    // prove Firebase still has this installation subscribed after token changes.
    try {
      await nativeBridge.subscribeToTopic({topic})
      subscribed.set(pairId, topic)
      persistSubscribedTopics()
      succeeded++
    } catch {
      failed++
    }
  }
  recordTopicSync(`subscribe_finished_ok_${succeeded}_failed_${failed}`)
}

/** Subscribe current and future pair records; unpairing removes the old topic. */
export const initFcmTopics = () => {
  if (!nativeBridge || initialized) return
  initialized = true
  loadSubscribedTopics()
  const enqueue = () => {
    queue = queue.then(syncTopics).catch(() => {})
  }
  identity.subscribe(enqueue)
  window.addEventListener('online', enqueue)
  onAppVisibility(hidden => { if (!hidden) enqueue() })
  enqueue()
}
