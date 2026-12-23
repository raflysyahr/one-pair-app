export type P2PProtocolPhase = 'idle' | 'authenticating' | 'admitted' | 'online'

/** Enforces the legal lifecycle of the single peer in one P2P connection generation. */
export class P2PProtocolStateMachine {
  private phase: P2PProtocolPhase = 'idle'
  private peerId: string | null = null
  private generation: number | null = null

  currentPhase(): P2PProtocolPhase {
    return this.phase
  }

  begin(peerId: string, generation: number): boolean {
    if (!peerId || !Number.isSafeInteger(generation) || generation < 1 || this.phase !== 'idle') return false
    this.peerId = peerId
    this.generation = generation
    this.phase = 'authenticating'
    return true
  }

  admit(peerId: string, generation: number): boolean {
    if (!this.matches(peerId, generation) || this.phase !== 'authenticating') return false
    this.phase = 'admitted'
    return true
  }

  markOnline(peerId: string, generation: number): boolean {
    if (!this.matches(peerId, generation) || this.phase !== 'admitted') return false
    this.phase = 'online'
    return true
  }

  isOnline(peerId: string, generation: number): boolean {
    return this.matches(peerId, generation) && this.phase === 'online'
  }

  fail(peerId: string, generation: number): void {
    if (this.matches(peerId, generation) && this.phase === 'authenticating') this.reset()
  }

  leave(peerId: string, generation: number): void {
    if (this.matches(peerId, generation) && (this.phase === 'admitted' || this.phase === 'online')) this.reset()
  }

  private matches(peerId: string, generation: number): boolean {
    return this.peerId === peerId && this.generation === generation
  }

  private reset(): void {
    this.phase = 'idle'
    this.peerId = null
    this.generation = null
  }
}
