import {describe, expect, it} from 'vitest'
import {getPinnedMediaReferences, pinMediaReferences, releaseMediaReferencesForDeletedPair} from '../src/lib/idb'

describe('cross-tab media reference index', () => {
  it('merges concurrent reference updates from separate pair spaces', async () => {
    await Promise.all([
      pinMediaReferences('pair-cross-a', ['crossmedia1', 'crossmedia2']),
      pinMediaReferences('pair-cross-b', ['crossmedia2', 'crossmedia3'])
    ])

    const pinned = await getPinnedMediaReferences()
    expect(pinned.has('crossmedia1')).toBe(true)
    expect(pinned.has('crossmedia2')).toBe(true)
    expect(pinned.has('crossmedia3')).toBe(true)
  })

  it('is idempotent and never removes historical references', async () => {
    await pinMediaReferences('pair-cross-retain', ['retain001', 'retain002'])
    await pinMediaReferences('pair-cross-retain', ['retain002', 'retain003'])
    await pinMediaReferences('pair-cross-retain', [])

    const pinned = await getPinnedMediaReferences()
    expect(pinned.has('retain001')).toBe(true)
    expect(pinned.has('retain002')).toBe(true)
    expect(pinned.has('retain003')).toBe(true)
  })

  it('releases only the pins belonging to a pair whose database was deleted', async () => {
    await pinMediaReferences('pair-release-a', ['shared001', 'private01'])
    await pinMediaReferences('pair-release-b', ['shared001', 'other001'])

    const released = await releaseMediaReferencesForDeletedPair('pair-release-a')
    expect(new Set(released)).toEqual(new Set(['shared001', 'private01']))

    const pinned = await getPinnedMediaReferences()
    expect(pinned.has('shared001')).toBe(true)
    expect(pinned.has('other001')).toBe(true)
    expect(pinned.has('private01')).toBe(false)
  })

  it('keeps the index unchanged when a pair ID is invalid', async () => {
    await expect(releaseMediaReferencesForDeletedPair('../bad')).rejects.toThrow()
  })

  it('rejects malformed pair IDs and media references without changing the index', async () => {
    await expect(pinMediaReferences('', ['invalid01'])).rejects.toThrow()
    await expect(pinMediaReferences('pair-cross-invalid', ['../bad'])).rejects.toThrow()

    const pinned = await getPinnedMediaReferences()
    expect(pinned.has('invalid01')).toBe(false)
  })
})
