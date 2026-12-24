/**
 * Admits a bounded number of unique media jobs per direction.
 * Duplicate notifications for an in-flight media ID are rejected instead of
 * starting parallel IndexedDB/Blob/ArrayBuffer work for the same item.
 */
export class P2PMediaTransferGate {
  private readonly active = new Map<string, symbol>()

  constructor(private readonly maxActive = 2) {}

  acquire(direction: 'in' | 'out', id: string): (() => void) | null {
    if (
      !Number.isSafeInteger(this.maxActive) || this.maxActive < 1 ||
      typeof id !== 'string' || !/^[a-z0-9]{1,64}$/.test(id)
    ) return null

    const key = `${direction}:${id}`
    if (this.active.has(key) || this.active.size >= this.maxActive) return null
    const token = Symbol(key)
    this.active.set(key, token)

    let released = false
    return () => {
      if (released) return
      released = true
      // A cancelled job may finish after a new session has acquired the same key.
      // Its late finally block must never release the newer job's reservation.
      if (this.active.get(key) === token) this.active.delete(key)
    }
  }

  /** Invalidates all reservations owned by the current media session. */
  cancelAll() {
    this.active.clear()
  }

  snapshot() {
    return {active: this.active.size}
  }
}
