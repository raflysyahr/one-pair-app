/**
 * Tracks async resources that may finish opening after their owner has stopped.
 * A generation token prevents late resources from becoming active.
 */
export class AsyncResourceRegistry {
  private generations = new Map<string, number>()
  private cleanups = new Map<string, () => void>()

  begin(key: string) {
    this.stop(key)
    return this.generations.get(key)!
  }

  isCurrent(key: string, generation: number) {
    return this.generations.get(key) === generation
  }

  register(key: string, generation: number, cleanup: () => void) {
    if (!this.isCurrent(key, generation)) {
      cleanup()
      return false
    }
    this.cleanups.set(key, cleanup)
    return true
  }

  stop(key: string) {
    this.generations.set(key, (this.generations.get(key) ?? 0) + 1)
    const cleanup = this.cleanups.get(key)
    this.cleanups.delete(key)
    cleanup?.()
  }
}
