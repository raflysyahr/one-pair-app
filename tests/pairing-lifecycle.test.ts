import {afterEach, describe, expect, it, vi} from 'vitest'
import {PairingSessionLifecycle, shouldResetGuestAfterPeerLeave} from '../src/lib/pairing-lifecycle'

describe('pairing session lifecycle', () => {
  afterEach(() => vi.useRealTimers())
  it('fires a timeout once', () => {
    vi.useFakeTimers(); const life = new PairingSessionLifecycle(); const cb = vi.fn()
    life.arm(1000, cb); vi.advanceTimersByTime(1000); expect(cb).toHaveBeenCalledOnce()
  })
  it('replaces the previous timeout', () => {
    vi.useFakeTimers(); const life = new PairingSessionLifecycle(); const old = vi.fn(); const next = vi.fn()
    life.arm(1000, old); vi.advanceTimersByTime(500); life.arm(1000, next); vi.advanceTimersByTime(500)
    expect(old).not.toHaveBeenCalled(); vi.advanceTimersByTime(500); expect(next).toHaveBeenCalledOnce()
  })
  it('cancels and prevents re-arming after close', () => {
    vi.useFakeTimers(); const life = new PairingSessionLifecycle(); const cb = vi.fn()
    life.arm(1000, cb); life.close(); life.arm(500, cb); vi.advanceTimersByTime(2000)
    expect(life.isActive()).toBe(false); expect(cb).not.toHaveBeenCalled()
  })
  it('does not run a pending callback after close', () => {
    vi.useFakeTimers(); const life = new PairingSessionLifecycle(); const cb = vi.fn()
    life.arm(1000, cb); vi.advanceTimersByTime(500); life.close(); vi.advanceTimersByTime(1000)
    expect(cb).not.toHaveBeenCalled()
  })
})

describe('guest pairing peer departure guard', () => {
  it('resets when the current host leaves before welcome processing', () => {
    expect(shouldResetGuestAfterPeerLeave(true, false)).toBe(true)
  })
  it('does not reset while the guest is processing welcome', () => {
    expect(shouldResetGuestAfterPeerLeave(true, true)).toBe(false)
  })
  it('ignores departures from a different peer', () => {
    expect(shouldResetGuestAfterPeerLeave(false, false)).toBe(false)
    expect(shouldResetGuestAfterPeerLeave(false, true)).toBe(false)
  })
})
