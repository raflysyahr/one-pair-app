import {describe, expect, it} from 'vitest'
import {P2PSessionGuard} from '../src/lib/session-authorization'

describe('P2P session binding and message authorization', () => {
  it('authorizes only the admitted peer on the bound connection generation', () => {
    const guard = new P2PSessionGuard()
    expect(guard.bind('peer-a', 4)).toBe(1)
    expect(guard.authorize('peer-a', 4, 'up')).toBe(true)
    expect(guard.authorize('peer-b', 4, 'up')).toBe(false)
    expect(guard.authorize('peer-a', 3, 'up')).toBe(false)
  })
  it('rejects messages before binding and after invalidation', () => {
    const guard = new P2PSessionGuard()
    expect(guard.authorize('peer-a', 1, 'call')).toBe(false)
    guard.bind('peer-a', 1)
    guard.invalidate(1)
    expect(guard.authorize('peer-a', 1, 'call')).toBe(false)
  })
  it('does not allow a second peer or session to replace an active binding', () => {
    const guard = new P2PSessionGuard()
    expect(guard.bind('peer-a', 1)).toBe(1)
    expect(guard.bind('peer-b', 1)).toBeNull()
    expect(guard.bind('peer-a', 2)).toBeNull()
    expect(guard.authorize('peer-a', 1, 'media')).toBe(true)
  })
  it('invalidates delayed work when the same peer rejoins in a new session', () => {
    const guard = new P2PSessionGuard()
    const oldToken = guard.bind('peer-a', 7)!
    guard.invalidate(7)
    const newToken = guard.bind('peer-a', 7)!
    expect(newToken).not.toBe(oldToken)
    expect(guard.isCurrent('peer-a', 7, oldToken)).toBe(false)
    expect(guard.isCurrent('peer-a', 7, newToken)).toBe(true)
  })
  it('does not let an old generation invalidate a newer session', () => {
    const guard = new P2PSessionGuard()
    guard.bind('peer-a', 8)
    guard.invalidate(7)
    expect(guard.authorize('peer-a', 8, 'presence')).toBe(true)
  })
})
