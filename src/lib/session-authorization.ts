export type P2PSessionChannel = 'sv' | 'up' | 'media' | 'need' | 'typing' | 'presence' | 'call'

/** Binds authorized P2P message channels to one admitted peer and one connection generation. */
export class P2PSessionGuard {
  private active: {peerId: string; generation: number; token: number} | null = null
  private nextToken = 0

  bind(peerId: string, generation: number): number | null {
    if (!peerId || !Number.isSafeInteger(generation) || generation < 0 || this.active) return null
    const token = ++this.nextToken
    this.active = {peerId, generation, token}
    return token
  }

  authorize(peerId: string, generation: number, channel: P2PSessionChannel): boolean {
    const session = this.active
    return !!session && session.peerId === peerId && session.generation === generation &&
      ['sv', 'up', 'media', 'need', 'typing', 'presence', 'call'].includes(channel)
  }

  isCurrent(peerId: string, generation: number, token: number): boolean {
    const session = this.active
    return !!session && session.peerId === peerId && session.generation === generation && session.token === token
  }

  invalidate(generation?: number): void {
    if (generation === undefined || this.active?.generation === generation) this.active = null
  }
}
