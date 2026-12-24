import {describe, expect, it} from 'vitest'
import {PendingCallNotificationAction} from '../src/lib/call-notification-action'

describe('pending incoming-call notification action', () => {
  it('waits until the incoming call state is available', () => {
    const pending = new PendingCallNotificationAction()
    pending.queue('answer', 100)
    expect(pending.take('idle', 101)).toBeNull()
    expect(pending.take('incoming', 102)).toBe('answer')
    expect(pending.take('incoming', 103)).toBeNull()
  })

  it('expires actions that arrive without a matching incoming call', () => {
    const pending = new PendingCallNotificationAction()
    pending.queue('decline', 100)
    expect(pending.take('idle', 20_101)).toBeNull()
    expect(pending.take('incoming', 20_102)).toBeNull()
  })

  it('does not consume an action during outgoing or active calls', () => {
    const pending = new PendingCallNotificationAction()
    pending.queue('decline', 100)
    expect(pending.take('outgoing', 101)).toBeNull()
    expect(pending.take('active', 102)).toBeNull()
    expect(pending.take('incoming', 103)).toBe('decline')
  })
})
