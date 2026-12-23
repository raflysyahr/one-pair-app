/** Tracks the single peer allowed to complete admission and use a pair's P2P room. */
export class PeerAdmission {
  private pending: string | null = null
  private active: string | null = null

  begin(peerId: string): boolean {
    if (!peerId || this.pending !== null || this.active !== null) return false
    this.pending = peerId
    return true
  }

  complete(peerId: string): boolean {
    if (this.pending !== peerId || this.active !== null) return false
    this.pending = null
    this.active = peerId
    return true
  }

  fail(peerId: string): void {
    if (this.pending === peerId) this.pending = null
  }

  isActive(peerId: string): boolean {
    return this.active !== null && this.active === peerId
  }

  leave(peerId: string): void {
    if (this.pending === peerId) this.pending = null
    if (this.active === peerId) this.active = null
  }
}
