import {describe, expect, it} from 'vitest'
import {shouldSuppressIncomingCallAlert} from '../src/lib/call-accept-state'

describe('incoming call alert suppression', () => {
  it('suppresses pause/resume alerts only for the incoming call currently being accepted', () => {
    expect(shouldSuppressIncomingCallAlert('incoming', 'call-a', 'call-a')).toBe(true)
    expect(shouldSuppressIncomingCallAlert('incoming', 'call-a', null)).toBe(false)
    expect(shouldSuppressIncomingCallAlert('incoming', 'call-a', 'call-b')).toBe(false)
    expect(shouldSuppressIncomingCallAlert('active', 'call-a', 'call-a')).toBe(false)
    expect(shouldSuppressIncomingCallAlert('idle', '', null)).toBe(false)
  })
})
