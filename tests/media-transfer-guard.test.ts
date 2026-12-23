import {describe, expect, it} from 'vitest'
import {MediaTransferGuard} from '../src/lib/media-transfer-guard'

const metadata = (overrides: Record<string, unknown> = {}) => ({
  id: 'media123',
  mime: 'image/jpeg',
  name: 'photo.jpg',
  ...overrides
})

describe('P2P media transfer integrity', () => {
  it('accepts stable metadata and rejects metadata changes for the same ID', () => {
    const guard = new MediaTransferGuard()
    expect(guard.observe(metadata())).toBe(true)
    expect(guard.observe(metadata())).toBe(true)
    expect(guard.observe(metadata({mime: 'image/png'}))).toBe(false)
    expect(guard.observe(metadata({name: 'other.jpg'}))).toBe(false)
  })

  it('treats omitted and null names as the same normalized metadata', () => {
    const guard = new MediaTransferGuard()
    expect(guard.observe(metadata({name: undefined}))).toBe(true)
    expect(guard.observe(metadata({name: null}))).toBe(true)
  })

  it('never allows progress to move backwards', () => {
    const guard = new MediaTransferGuard()
    expect(guard.observe(metadata())).toBe(true)
    expect(guard.updateProgress('media123', 0.7)).toBe(0.7)
    expect(guard.updateProgress('media123', 0.3)).toBe(0.7)
    expect(guard.updateProgress('media123', 1)).toBe(1)
  })

  it('rejects invalid, unknown, and post-completion progress', () => {
    const guard = new MediaTransferGuard()
    expect(guard.updateProgress('unknown', 0.5)).toBeNull()
    expect(guard.observe(metadata())).toBe(true)
    for (const value of [-0.1, 1.1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(guard.updateProgress('media123', value)).toBeNull()
    }
    expect(guard.complete('media123')).toBe(true)
    expect(guard.isComplete('media123')).toBe(true)
    expect(guard.updateProgress('media123', 0.2)).toBeNull()
    expect(guard.complete('media123')).toBe(false)
  })

  it('keeps completed transfer IDs reserved against delayed events', () => {
    const guard = new MediaTransferGuard()
    guard.observe(metadata())
    guard.complete('media123')
    expect(guard.observe(metadata())).toBe(true)
    expect(guard.updateProgress('media123', 0.9)).toBeNull()
    expect(guard.isComplete('media123')).toBe(true)
  })

  it('fails closed at its bounded capacity', () => {
    const guard = new MediaTransferGuard(1)
    expect(guard.observe(metadata())).toBe(true)
    expect(guard.observe(metadata({id: 'media456'}))).toBe(false)
    expect(guard.observe(metadata())).toBe(true)
  })

  it('rejects invalid capacity configuration', () => {
    expect(new MediaTransferGuard(0).observe(metadata())).toBe(false)
    expect(new MediaTransferGuard(Number.NaN).observe(metadata())).toBe(false)
  })
})
