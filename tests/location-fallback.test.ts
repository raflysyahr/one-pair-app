import {describe, expect, it, vi} from 'vitest'
import {withLocationFallback} from '../src/lib/location-fallback'

describe('location request fallback', () => {
  it('uses the network-friendly request when high-accuracy GPS times out', async () => {
    const precise = vi.fn().mockRejectedValue(new Error('Location unavailable: timeout'))
    const fallback = vi.fn().mockResolvedValue({lat: -6.7, lng: 108.2, acc: 120})
    await expect(withLocationFallback(precise, fallback)).resolves.toEqual({lat: -6.7, lng: 108.2, acc: 120})
    expect(precise).toHaveBeenCalledOnce()
    expect(fallback).toHaveBeenCalledOnce()
  })

  it('does not retry when location permission is denied', async () => {
    const precise = vi.fn().mockRejectedValue(new Error('Permission denied'))
    const fallback = vi.fn()
    await expect(withLocationFallback(precise, fallback)).rejects.toThrow('Permission denied')
    expect(fallback).not.toHaveBeenCalled()
  })

  it('does not call fallback when precise GPS succeeds', async () => {
    const fix = {lat: -6.7, lng: 108.2, acc: 8}
    const precise = vi.fn().mockResolvedValue(fix)
    const fallback = vi.fn()
    await expect(withLocationFallback(precise, fallback)).resolves.toEqual(fix)
    expect(fallback).not.toHaveBeenCalled()
  })
})
