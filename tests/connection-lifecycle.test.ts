import {describe, expect, it} from 'vitest'
import {ConnectionEpoch} from '../src/lib/connection-lifecycle'

describe('P2P connection epoch lifecycle', () => {
  it('accepts work only for the current connection generation', () => {
    const epoch = new ConnectionEpoch()
    const first = epoch.begin()
    expect(epoch.isCurrent(first)).toBe(true)

    const second = epoch.begin()
    expect(epoch.isCurrent(first)).toBe(false)
    expect(epoch.isCurrent(second)).toBe(true)
  })

  it('invalidates pending callbacks when a session disconnects', () => {
    const epoch = new ConnectionEpoch()
    const session = epoch.begin()

    epoch.invalidate()

    expect(epoch.isCurrent(session)).toBe(false)
    expect(epoch.isCurrent(epoch.current())).toBe(true)
  })

  it('rejects invalid or stale generation tokens', () => {
    const epoch = new ConnectionEpoch()
    const active = epoch.begin()

    expect(epoch.isCurrent(-1)).toBe(false)
    expect(epoch.isCurrent(Number.NaN)).toBe(false)
    expect(epoch.isCurrent(active + 1)).toBe(false)
  })
})
