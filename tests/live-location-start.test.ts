import {describe, expect, it, vi} from 'vitest'
import {publishInitialFix} from '../src/lib/live-location-start'

describe('live location startup', () => {
  it('publishes the first coordinate before the caller enables sharing', async () => {
    const events: string[] = []
    const fix = {lat: -6.7, lng: 108.2, acc: 30}
    const publish = vi.fn(() => events.push('published'))
    await expect(publishInitialFix(async () => fix, publish)).resolves.toEqual(fix)
    events.push('sharing-enabled')
    expect(publish).toHaveBeenCalledWith(fix)
    expect(events).toEqual(['published', 'sharing-enabled'])
  })

  it('does not publish when the initial location request fails', async () => {
    const publish = vi.fn()
    await expect(publishInitialFix(async () => { throw new Error('GPS unavailable') }, publish)).rejects.toThrow('GPS unavailable')
    expect(publish).not.toHaveBeenCalled()
  })
})
