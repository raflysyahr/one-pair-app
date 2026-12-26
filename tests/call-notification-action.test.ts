import {describe, expect, it} from 'vitest'
import {PendingCallNotificationAction} from '../src/lib/call-notification-action'

describe('pending incoming-call notification action', () => {
  it('waits for the matching pair incoming state and consumes once', () => {
    const pending = new PendingCallNotificationAction()
    pending.queue('pair-a', 'answer', 100)
    expect(pending.take('pair-b', 'incoming', 101)).toBeNull()
    expect(pending.take('pair-a', 'idle', 102)).toBeNull()
    expect(pending.take('pair-a', 'incoming', 103)).toBe('answer')
    expect(pending.take('pair-a', 'incoming', 104)).toBeNull()
  })

  it('expires actions that arrive without a matching incoming call', () => {
    const pending = new PendingCallNotificationAction()
    pending.queue('pair-a', 'decline', 100)
    expect(pending.take('pair-a', 'idle', 50_101)).toBeNull()
    expect(pending.take('pair-a', 'incoming', 50_102)).toBeNull()
  })

  it('keeps an answer available throughout the 45-second reconnect window', () => {
    const pending = new PendingCallNotificationAction()
    pending.queue('pair-a', 'answer', 100)
    expect(pending.take('pair-a', 'idle', 45_100)).toBeNull()
    expect(pending.take('pair-a', 'incoming', 45_101)).toBe('answer')
  })

  it('keeps pending actions isolated between pairs', () => {
    const pending = new PendingCallNotificationAction()
    pending.queue('pair-a', 'answer', 100)
    pending.queue('pair-b', 'decline', 101)
    expect(pending.take('pair-a', 'incoming', 102)).toBe('answer')
    expect(pending.take('pair-b', 'incoming', 103)).toBe('decline')
  })

  it('does not consume an action during outgoing or active calls', () => {
    const pending = new PendingCallNotificationAction()
    pending.queue('pair-a', 'decline', 100)
    expect(pending.take('pair-a', 'outgoing', 101)).toBeNull()
    expect(pending.take('pair-a', 'active', 102)).toBeNull()
    expect(pending.take('pair-a', 'incoming', 103)).toBe('decline')
  })
})
