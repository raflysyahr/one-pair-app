import {describe, expect, it} from 'vitest'
import {CallSignalGuard} from '../src/lib/call-signal-guard'

describe('incoming call signal replay and rate guard', () => {
  it('accepts a fresh ring once and rejects its replay', () => {
    const guard = new CallSignalGuard()
    expect(guard.acceptIncomingRing('call12345678', 10_000)).toBe(true)
    expect(guard.acceptIncomingRing('call12345678', 20_000)).toBe(false)
  })

  it('rate-limits distinct ring IDs and allows a later legitimate retry', () => {
    const guard = new CallSignalGuard()
    expect(guard.acceptIncomingRing('call12345678', 10_000)).toBe(true)
    expect(guard.acceptIncomingRing('call12345679', 12_000)).toBe(false)
    expect(guard.acceptIncomingRing('call12345680', 15_000)).toBe(true)
  })

  it('remembers rate-limited IDs so they cannot be replayed after the cooldown', () => {
    const guard = new CallSignalGuard(60_000, 5_000)
    expect(guard.acceptIncomingRing('call12345678', 10_000)).toBe(true)
    expect(guard.acceptIncomingRing('call12345679', 11_000)).toBe(false)
    expect(guard.acceptIncomingRing('call12345679', 20_000)).toBe(false)
  })

  it('expires replay IDs after the retention window', () => {
    const guard = new CallSignalGuard(1_000, 0)
    expect(guard.acceptIncomingRing('call12345678', 10_000)).toBe(true)
    expect(guard.acceptIncomingRing('call12345678', 11_000)).toBe(true)
  })

  it('fails closed at capacity without evicting unexpired replay IDs', () => {
    const guard = new CallSignalGuard(10_000, 0, 2)
    expect(guard.acceptIncomingRing('call12345678', 1_000)).toBe(true)
    expect(guard.acceptIncomingRing('call12345679', 1_001)).toBe(true)
    expect(guard.acceptIncomingRing('call12345680', 1_002)).toBe(false)
    expect(guard.acceptIncomingRing('call12345678', 1_003)).toBe(false)
    expect(guard.acceptIncomingRing('call12345680', 11_000)).toBe(true)
  })

  it('rejects clock rollback so old timestamps cannot bypass replay retention', () => {
    const guard = new CallSignalGuard()
    expect(guard.acceptIncomingRing('call12345678', 10_000)).toBe(true)
    expect(guard.acceptIncomingRing('call12345679', 9_999)).toBe(false)
    expect(guard.acceptIncomingRing('call12345678', 10_001)).toBe(false)
  })

  it('rejects malformed IDs and invalid timestamps', () => {
    const guard = new CallSignalGuard()
    expect(guard.acceptIncomingRing('../bad-id', 10_000)).toBe(false)
    expect(guard.acceptIncomingRing('call12345678', Number.NaN)).toBe(false)
  })

  it('rejects invalid replay guard limits', () => {
    expect(() => new CallSignalGuard(0)).toThrow(RangeError)
    expect(() => new CallSignalGuard(10_000, -1)).toThrow(RangeError)
    expect(() => new CallSignalGuard(10_000, 0, 0)).toThrow(RangeError)
  })

  it('bounds the number of remembered call IDs', () => {
    const guard = new CallSignalGuard(60_000, 0, 2)
    expect(guard.acceptIncomingRing('call12345678', 1_000)).toBe(true)
    expect(guard.acceptIncomingRing('call12345679', 2_000)).toBe(true)
    expect(guard.acceptIncomingRing('call12345680', 3_000)).toBe(false)
    expect(guard.acceptIncomingRing('call12345678', 4_000)).toBe(false)
  })
})
