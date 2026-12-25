import {afterEach, describe, expect, it, vi} from 'vitest'
import type {Space} from '../src/lib/space'

vi.mock('../src/lib/native', () => ({nativeBridge: null}))
vi.mock('../src/lib/platform', () => ({
  isAppHidden: () => false,
  onAppVisibility: () => () => {},
  withSystemUi: async <T,>(fn: () => Promise<T>) => fn()
}))
vi.mock('../src/lib/notify', () => ({notifyNow: vi.fn(), pingPartner: vi.fn()}))
vi.mock('../src/lib/sound', () => ({startRing: vi.fn(), stopRing: vi.fn()}))
vi.mock('../src/lib/fcm-call-wakeup', () => ({sendFcmCallWakeup: vi.fn().mockResolvedValue(true)}))
vi.mock('../src/lib/identity', () => ({identity: {get: () => ({profile: {name: 'Caller'}})}}))

import {CallController} from '../src/lib/call'
import {sendFcmCallWakeup} from '../src/lib/fcm-call-wakeup'

const makeSpace = () => {
  const listeners = new Set<() => void>()
  return {
    online: false,
    pair: {id: 'pair-a', secret: 'cGFpci1zZWNyZXQ=', peerDevice: 'peer-device'},
    bump: vi.fn(() => listeners.forEach(listener => listener())),
    subscribe: vi.fn((listener: () => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }),
    peerProfile: () => ({name: 'Partner', emoji: '💫'}),
    reconnect: vi.fn().mockResolvedValue(undefined),
    sendCallSignal: vi.fn(),
    addMessage: vi.fn(),
    rtc: () => null
  }
}

afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('outgoing call reconnect wait', () => {
  it('keeps the call pending for 45 seconds, then records a missed call', async () => {
    vi.useFakeTimers()
    const space = makeSpace()
    const controller = new CallController(space as unknown as Space)

    await controller.start(false)
    expect(controller.state.phase).toBe('outgoing')
    expect(controller.state.local).toBeNull()
    expect(space.reconnect).toHaveBeenCalledWith(true)
    expect(sendFcmCallWakeup).toHaveBeenCalledWith(space, false)

    await vi.advanceTimersByTimeAsync(44_999)
    expect(controller.state.phase).toBe('outgoing')
    await vi.advanceTimersByTimeAsync(1)

    expect(controller.state.phase).toBe('idle')
    expect(space.addMessage).toHaveBeenCalledWith({
      kind: 'call',
      call: {video: false, dur: 0, missed: true}
    })
    controller.destroy()
  })

  it('cancels a pending call without recording a missed call', async () => {
    vi.useFakeTimers()
    const space = makeSpace()
    const controller = new CallController(space as unknown as Space)

    await controller.start(true)
    controller.hangup()

    expect(controller.state.phase).toBe('idle')
    expect(controller.state.error).toBe('')
    expect(space.addMessage).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(45_000)
    expect(controller.state.phase).toBe('idle')
    controller.destroy()
  })
})
