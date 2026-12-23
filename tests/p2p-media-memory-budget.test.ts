import {describe, expect, it} from 'vitest'
import {P2PMediaMemoryBudget} from '../src/lib/p2p-media-memory-budget'

describe('P2P media memory budget', () => {
  it('limits concurrent transfer reservations', () => {
    const budget = new P2PMediaMemoryBudget(2, 100)
    const first = budget.acquire(20)
    const second = budget.acquire(30)
    expect(first).not.toBeNull()
    expect(second).not.toBeNull()
    expect(budget.acquire(1)).toBeNull()
    expect(budget.snapshot()).toEqual({active: 2, reservedBytes: 50})
    first?.()
    expect(budget.acquire(10)).not.toBeNull()
  })

  it('limits aggregate reserved bytes even when a slot is available', () => {
    const budget = new P2PMediaMemoryBudget(4, 100)
    const first = budget.acquire(60)
    expect(first).not.toBeNull()
    expect(budget.acquire(41)).toBeNull()
    expect(budget.acquire(40)).not.toBeNull()
    expect(budget.snapshot().reservedBytes).toBe(100)
  })

  it('rejects invalid sizes and invalid limits', () => {
    const budget = new P2PMediaMemoryBudget(2, 100)
    for (const value of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 101]) {
      expect(budget.acquire(value)).toBeNull()
    }
    expect(new P2PMediaMemoryBudget(0, 100).acquire(1)).toBeNull()
    expect(new P2PMediaMemoryBudget(2, 0).acquire(1)).toBeNull()
    expect(new P2PMediaMemoryBudget(Number.NaN, 100).acquire(1)).toBeNull()
  })

  it('releases reservations exactly once', () => {
    const budget = new P2PMediaMemoryBudget(1, 100)
    const release = budget.acquire(75)
    expect(release).not.toBeNull()
    release?.()
    release?.()
    expect(budget.snapshot()).toEqual({active: 0, reservedBytes: 0})
    expect(budget.acquire(100)).not.toBeNull()
  })

  it('does not allow counters to become negative after repeated releases', () => {
    const budget = new P2PMediaMemoryBudget(2, 100)
    const releaseA = budget.acquire(25)
    const releaseB = budget.acquire(25)
    releaseA?.()
    releaseB?.()
    releaseA?.()
    expect(budget.snapshot()).toEqual({active: 0, reservedBytes: 0})
  })
})
