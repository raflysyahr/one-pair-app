/**
 * Suppresses duplicate and burst incoming call invitations from an authenticated peer.
 * Keeps replay IDs for the full TTL; when the bounded cache is full, new rings fail
 * closed instead of evicting still-live IDs and reopening a replay window.
 */
export class CallSignalGuard {
  private readonly seen = new Map<string, number>()
  private lastAcceptedAt = Number.NEGATIVE_INFINITY
  private lastObservedAt = Number.NEGATIVE_INFINITY

  constructor(
    private readonly replayTtlMs = 10 * 60_000,
    private readonly minRingIntervalMs = 5_000,
    private readonly maxRememberedIds = 128
  ) {
    if (!Number.isSafeInteger(replayTtlMs) || replayTtlMs <= 0 ||
        !Number.isSafeInteger(minRingIntervalMs) || minRingIntervalMs < 0 ||
        !Number.isSafeInteger(maxRememberedIds) || maxRememberedIds <= 0) {
      throw new RangeError('Invalid call replay guard limits')
    }
  }

  acceptIncomingRing(id: string, now = Date.now()): boolean {
    if (!/^[0-9a-z]{12}$/.test(id) || !Number.isFinite(now) || now < this.lastObservedAt) return false
    this.lastObservedAt = now

    for (const [seenId, timestamp] of this.seen) {
      if (now - timestamp >= this.replayTtlMs) this.seen.delete(seenId)
    }

    if (this.seen.has(id) || this.seen.size >= this.maxRememberedIds) return false

    // Remember even rate-limited invitations so the same rejected ID cannot be replayed later.
    this.seen.set(id, now)
    if (now - this.lastAcceptedAt < this.minRingIntervalMs) return false

    this.lastAcceptedAt = now
    return true
  }
}
