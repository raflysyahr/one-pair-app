/** Owns timeout and cancellation state for one rendezvous pairing session. */
export class PairingSessionLifecycle {
  private active = true
  private timer: ReturnType<typeof setTimeout> | null = null
  isActive(): boolean { return this.active }
  arm(ms: number, callback: () => void): void {
    this.clearTimer()
    if (!this.active) return
    this.timer = setTimeout(() => { this.timer = null; if (this.active) callback() }, ms)
  }
  clearTimer(): void { if (this.timer !== null) clearTimeout(this.timer); this.timer = null }
  close(): void { this.active = false; this.clearTimer() }
}
/** A departing host must not cancel a guest that has already received welcome. */
export const shouldResetGuestAfterPeerLeave = (isCurrentPeer: boolean, processingWelcome: boolean): boolean =>
  isCurrentPeer && !processingWelcome
