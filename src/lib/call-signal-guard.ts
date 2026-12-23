/**
 * Suppresses duplicate and burst incoming call invitations from an authenticated peer.
 * This is abuse/replay protection, not peer authentication (the P2P layer handles that).
 */
export class CallSignalGuard {
  private readonly seen = new Map<string, number>()
  private lastAcceptedAt = Number.NEGATIVE_INFINITY

  constructor(
    private readonly replayTtlMs = 10 * 60_000,
    private readonly minRingIntervalMs = 5_000,
    private readonly maxRememberedIds = 128
  ) {}

  acceptIncomingRing(id: string, now = Date.now()): boolean {
    if (!/^[0-9a-z]{12}$/.test(id) || !Number.isFinite(now)) return false

    for (const [seenId, timestamp] of this.seen) {
      if (now - timestamp > this.replayTtlMs) this.seen.delete(seenId)
    }

    if (this.seen.has(id)) return false

    this.seen.set(id, now)
    while (this.seen.size > this.maxRememberedIds) {
      const oldest = this.seen.keys().next().value
      if (oldest === undefined) break
      this.seen.delete(oldest)
    }

    if (now - this.lastAcceptedAt < this.minRingIntervalMs) return false
    this.lastAcceptedAt = now
    return true
  }
}
