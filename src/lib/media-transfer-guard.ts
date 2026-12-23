import type {IncomingMediaMetadata} from './p2p-validation'

type TransferState = {
  mime: string
  name: string | null
  progress: number
  complete: boolean
}

/**
 * Keeps media metadata immutable for a transfer ID and makes progress monotonic.
 * Completed IDs remain reserved for this connection so delayed progress events
 * cannot resurrect a finished transfer. Capacity is bounded and fails closed.
 */
export class MediaTransferGuard {
  private readonly states = new Map<string, TransferState>()

  constructor(private readonly maxTransfers = 512) {}

  observe(metadata: IncomingMediaMetadata): boolean {
    if (!Number.isSafeInteger(this.maxTransfers) || this.maxTransfers < 1) return false
    const name = metadata.name ?? null
    const current = this.states.get(metadata.id)
    if (current) return current.mime === metadata.mime && current.name === name
    if (this.states.size >= this.maxTransfers) return false
    this.states.set(metadata.id, {mime: metadata.mime, name, progress: 0, complete: false})
    return true
  }

  updateProgress(id: string, progress: number): number | null {
    const state = this.states.get(id)
    if (!state || state.complete || !Number.isFinite(progress) || progress < 0 || progress > 1) return null
    state.progress = Math.max(state.progress, progress)
    return state.progress
  }

  complete(id: string): boolean {
    const state = this.states.get(id)
    if (!state || state.complete) return false
    state.progress = 1
    state.complete = true
    return true
  }

  isComplete(id: string): boolean {
    return this.states.get(id)?.complete ?? false
  }
}
