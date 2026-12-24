import {describe, expect, it} from 'vitest'
import {needsCallMediaForegroundService} from '../src/lib/call-service-lifecycle'

describe('call foreground service lifecycle', () => {
  it('keeps microphone/camera foreground types during outgoing ringing', () => {
    expect(needsCallMediaForegroundService('outgoing')).toBe(true)
  })

  it('keeps microphone/camera foreground types during an active call', () => {
    expect(needsCallMediaForegroundService('active')).toBe(true)
  })

  it('does not keep call media foreground types while idle or merely ringing inbound', () => {
    expect(needsCallMediaForegroundService('idle')).toBe(false)
    expect(needsCallMediaForegroundService('incoming')).toBe(false)
  })
})
