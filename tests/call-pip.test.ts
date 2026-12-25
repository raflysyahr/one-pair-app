import {describe, expect, it} from 'vitest'
import {createPipStatePayload, isCallPipEligible} from '../src/lib/call-pip'

describe('Android call PiP geometry', () => {

  it('keeps video PiP eligible while the caller is ringing in the background', () => {
    expect(isCallPipEligible('outgoing', true)).toBe(true)
    expect(isCallPipEligible('active', true)).toBe(true)
    expect(isCallPipEligible('incoming', true)).toBe(false)
    expect(isCallPipEligible('idle', true)).toBe(false)
  })

  it('does not create an outgoing PiP window for a voice-only ring', () => {
    expect(isCallPipEligible('outgoing', false)).toBe(false)
    expect(isCallPipEligible('active', false)).toBe(true)
  })

  it('uses the live remote video dimensions and its visible rectangle', () => {
    expect(createPipStatePayload({
      active: true,
      videoReady: true,
      videoWidth: 1280,
      videoHeight: 720,
      videoRect: {left: 8, top: 20, right: 352, bottom: 213.5},
      fallbackRect: {left: 80, top: 200, right: 250, bottom: 400},
      viewportWidth: 360
    })).toEqual({
      active: true,
      width: 1280,
      height: 720,
      left: 8,
      top: 20,
      right: 352,
      bottom: 213.5,
      viewportWidth: 360
    })
  })

  it('uses a square avatar source while an active call has no ready remote video', () => {
    expect(createPipStatePayload({
      active: true,
      videoReady: false,
      videoWidth: 0,
      videoHeight: 0,
      fallbackRect: {left: 90, top: 120, right: 270, bottom: 300},
      viewportWidth: 360
    })).toMatchObject({
      active: true,
      width: 1,
      height: 1,
      left: 90,
      top: 120,
      right: 270,
      bottom: 300
    })
  })

  it('disables PiP geometry outside an active call and sanitizes invalid measurements', () => {
    expect(createPipStatePayload({
      active: false,
      videoReady: true,
      videoWidth: 1920,
      videoHeight: 1080,
      videoRect: {left: Number.NaN, top: 0, right: 0, bottom: -1},
      viewportWidth: 0
    })).toEqual({
      active: false,
      width: 1,
      height: 1,
      left: 0,
      top: 0,
      right: 0,
      bottom: 0,
      viewportWidth: 1
    })
  })
})
