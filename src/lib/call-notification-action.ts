export type CallNotificationAction = 'answer' | 'decline'

const ACTION_TTL_MS = 20_000

/**
 * A notification action can arrive before P2P reconnect delivers the incoming
 * ring signal. Keep it briefly and consume it only once an incoming call exists.
 */
export class PendingCallNotificationAction {
  private pending: {action: CallNotificationAction; expiresAt: number} | null = null

  queue(action: CallNotificationAction, now = Date.now()) {
    this.pending = {action, expiresAt: now + ACTION_TTL_MS}
  }

  take(phase: string, now = Date.now()): CallNotificationAction | null {
    if (!this.pending) return null
    if (now > this.pending.expiresAt) {
      this.pending = null
      return null
    }
    if (phase !== 'incoming') return null
    const action = this.pending.action
    this.pending = null
    return action
  }
}
