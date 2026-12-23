/** Throttles repeated reconnect requests with capped exponential backoff. */
export class ReconnectBackoff {
  private attempts = 0
  private nextAllowedAt = 0

  constructor(
    private readonly baseDelayMs = 1_000,
    private readonly maxDelayMs = 30_000
  ) {}

  tryAcquire(now = Date.now()) {
    if (!Number.isFinite(now) || now < this.nextAllowedAt) return false
    const delay = Math.min(this.maxDelayMs, this.baseDelayMs * 2 ** this.attempts)
    this.attempts = Math.min(this.attempts + 1, 31)
    this.nextAllowedAt = now + delay
    return true
  }

  reset() {
    this.attempts = 0
    this.nextAllowedAt = 0
  }

  get retryAt() {
    return this.nextAllowedAt
  }

  get attemptCount() {
    return this.attempts
  }
}
