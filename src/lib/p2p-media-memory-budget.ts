/**
 * Bounds the memory held by concurrent P2P media transfers.
 * Reservations are acquired before allocating a transfer buffer and released
 * in finally blocks, including when a session is cancelled or storage fails.
 */
export class P2PMediaMemoryBudget {
  private active = 0
  private reservedBytes = 0

  constructor(
    private readonly maxConcurrent = 2,
    private readonly maxBytes = 256 * 1024 * 1024
  ) {}

  acquire(bytes: number): (() => void) | null {
    if (
      !Number.isSafeInteger(this.maxConcurrent) || this.maxConcurrent < 1 ||
      !Number.isSafeInteger(this.maxBytes) || this.maxBytes < 1 ||
      !Number.isSafeInteger(bytes) || bytes < 1 || bytes > this.maxBytes ||
      this.active >= this.maxConcurrent || this.reservedBytes + bytes > this.maxBytes
    ) return null

    this.active++
    this.reservedBytes += bytes
    let released = false
    return () => {
      if (released) return
      released = true
      this.active--
      this.reservedBytes -= bytes
    }
  }

  snapshot() {
    return {active: this.active, reservedBytes: this.reservedBytes}
  }
}
