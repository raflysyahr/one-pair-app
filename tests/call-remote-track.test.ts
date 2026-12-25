import {afterEach, describe, expect, it, vi} from 'vitest'

vi.mock('../src/lib/native', () => ({nativeBridge: null}))
vi.mock('../src/lib/platform', () => ({
  isAppHidden: () => false,
  onAppVisibility: () => () => {},
  withSystemUi: async <T,>(fn: () => Promise<T>) => fn()
}))
vi.mock('../src/lib/notify', () => ({notifyNow: vi.fn(), pingPartner: vi.fn()}))
vi.mock('../src/lib/sound', () => ({startRing: vi.fn(), stopRing: vi.fn()}))

import {CallController} from '../src/lib/call'
import type {Space} from '../src/lib/space'

describe('remote call media tracks', () => {
  afterEach(() => vi.clearAllMocks())

  it('publishes a state update when video is added to the existing remote stream', () => {
    const space = {
      bump: vi.fn(),
      peerProfile: () => ({name: 'Partner', emoji: '💫'})
    } as unknown as Space
    const controller = new CallController(space)
    const stream = {
      getVideoTracks: () => [track],
      getTracks: () => [track]
    } as unknown as MediaStream
    const track = {kind: 'video', readyState: 'live'} as MediaStreamTrack

    controller.state = {...controller.state, phase: 'active'}
    controller.onRemoteStream(stream)
    const bumpsAfterInitialStream = space.bump.mock.calls.length

    // Trystero may reuse the same MediaStream instance for a newly-added track.
    controller.onRemoteTrack(track, stream)

    expect(controller.state.remote).toBe(stream)
    expect(space.bump).toHaveBeenCalledTimes(bumpsAfterInitialStream + 1)

    controller.state = {...controller.state, phase: 'idle'}
    controller.destroy()
  })

  it('waits for and reports a failed outgoing media negotiation', async () => {
    const local = {} as MediaStream
    const addStream = vi.fn(() => [Promise.reject(new Error('negotiation failed'))])
    const space = {
      bump: vi.fn(),
      peerProfile: () => ({name: 'Partner', emoji: '💫'}),
      rtc: () => ({addStream})
    } as unknown as Space
    const controller = new CallController(space)
    controller.state = {
      ...controller.state,
      phase: 'outgoing',
      id: 'call-1',
      video: true,
      local
    }

    controller.onSignal({t: 'accept', id: 'call-1'})

    await vi.waitFor(() => {
      expect(addStream).toHaveBeenCalledWith(local)
      expect(controller.state.error).toContain('negotiation failed')
    })

    controller.state = {...controller.state, phase: 'idle'}
    controller.destroy()
  })

  it('ignores a remote track that has already ended', () => {
    const space = {
      bump: vi.fn(),
      peerProfile: () => ({name: 'Partner', emoji: '💫'})
    } as unknown as Space
    const controller = new CallController(space)
    const stream = {} as MediaStream
    const track = {kind: 'video', readyState: 'ended'} as MediaStreamTrack

    controller.state = {...controller.state, phase: 'active'}
    controller.onRemoteTrack(track, stream)

    expect(controller.state.remote).toBeNull()
    expect(space.bump).not.toHaveBeenCalled()

    controller.state = {...controller.state, phase: 'idle'}
    controller.destroy()
  })
})
