export type CallNotificationAction = 'answer' | 'decline'

// Keep notification actions alive slightly longer than the caller's 45-second reconnect window.
const ACTION_TTL_MS = 50_000

/**
 * A notification action can arrive before P2P reconnect delivers the incoming
 * ring signal. Keep it briefly and consume it only once an incoming call exists.
 */
export class PendingCallNotificationAction {
  private pending = new Map<string, {action: CallNotificationAction; expiresAt: number}>()

  queue(pairId: string, action: CallNotificationAction, now = Date.now()) {
    if (!pairId) return
    this.pending.set(pairId, {action, expiresAt: now + ACTION_TTL_MS})
  }

  take(pairId: string, phase: string, now = Date.now()): CallNotificationAction | null {
    const item = this.pending.get(pairId)
    if (!item) return null
    if (now > item.expiresAt) {
      this.pending.delete(pairId)
      return null
    }
    if (phase !== 'incoming') return null
    this.pending.delete(pairId)
    return item.action
  }
}
