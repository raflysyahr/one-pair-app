import {describe, expect, it} from 'vitest'
import {ReconnectBackoff} from '../src/lib/reconnect-backoff'

describe('P2P reconnect backoff', () => {
  it('allows the first attempt and throttles repeated requests', () => {
    const backoff = new ReconnectBackoff(1_000, 8_000)
    expect(backoff.tryAcquire(10_000)).toBe(true)
    expect(backoff.tryAcquire(10_999)).toBe(false)
    expect(backoff.tryAcquire(11_000)).toBe(true)
  })

  it('increases the cooldown exponentially and caps it', () => {
    const backoff = new ReconnectBackoff(1_000, 4_000)
    expect(backoff.tryAcquire(0)).toBe(true)
    expect(backoff.tryAcquire(1_000)).toBe(true)
    expect(backoff.tryAcquire(3_000)).toBe(true)
    expect(backoff.tryAcquire(7_000)).toBe(true)
    expect(backoff.tryAcquire(11_000)).toBe(true)
    expect(backoff.retryAt).toBe(15_000)
  })

  it('resets the cooldown after a successful connection', () => {
    const backoff = new ReconnectBackoff(1_000, 8_000)
    expect(backoff.tryAcquire(100)).toBe(true)
    expect(backoff.tryAcquire(1_100)).toBe(true)
    backoff.reset()
    expect(backoff.attemptCount).toBe(0)
    expect(backoff.tryAcquire(1_101)).toBe(true)
  })

  it('rejects non-finite time values without changing state', () => {
    const backoff = new ReconnectBackoff()
    expect(backoff.tryAcquire(Number.NaN)).toBe(false)
    expect(backoff.attemptCount).toBe(0)
  })
})
