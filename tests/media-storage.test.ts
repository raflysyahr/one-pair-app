import {describe, expect, it} from 'vitest'
import {countOrphanedMediaCandidates, getMedia, hasMedia, idbPut, isMediaStorageWithinLimits, MAX_STORED_MEDIA_BYTES, MAX_STORED_MEDIA_ITEMS, putMedia} from '../src/lib/idb'

describe('local media storage validation', () => {
  it('stores and reads valid media records', async () => {
    const blob = new Blob(['hello'], {type: 'text/plain'})
    await putMedia('validone', blob, 'hello.txt')
    expect(await hasMedia('validone')).toBe(true)
    const record = await getMedia('validone')
    expect(record?.blob.size).toBe(5)
    expect(record?.mime).toBe('text/plain')
    expect(record?.name).toBe('hello.txt')
  })

  it('rejects invalid ids, empty blobs and unsafe filenames', async () => {
    await expect(putMedia('../bad', new Blob(['x'], {type: 'text/plain'}))).rejects.toThrow()
    await expect(putMedia('validtwo', new Blob([], {type: 'text/plain'}))).rejects.toThrow()
    await expect(putMedia('validthr', new Blob(['x'], {type: 'text/plain'}), 'bad\nname')).rejects.toThrow()
  })

  it('does not commit an inbound media write when its session is stale before the IndexedDB transaction', async () => {
    const shouldStore = () => false
    const stored = await putMedia('staleses', new Blob(['late'], {type: 'text/plain'}), 'late.txt', shouldStore)
    expect(stored).toBe(false)
    expect(await getMedia('staleses')).toBeUndefined()
  })

  it('commits an inbound media write while its session remains current', async () => {
    const stored = await putMedia('currents', new Blob(['safe'], {type: 'text/plain'}), 'safe.txt', () => true)
    expect(stored).toBe(true)
    expect(await getMedia('currents')).toBeDefined()
  })

  it('enforces aggregate byte and item limits without overflow', () => {
    expect(isMediaStorageWithinLimits(0, 0, 1)).toBe(true)
    expect(isMediaStorageWithinLimits(MAX_STORED_MEDIA_BYTES - 1, 0, 1)).toBe(true)
    expect(isMediaStorageWithinLimits(MAX_STORED_MEDIA_BYTES, 0, 1)).toBe(false)
    expect(isMediaStorageWithinLimits(0, MAX_STORED_MEDIA_ITEMS - 1, 1)).toBe(true)
    expect(isMediaStorageWithinLimits(0, MAX_STORED_MEDIA_ITEMS, 1)).toBe(false)
    expect(isMediaStorageWithinLimits(-1, 0, 1)).toBe(false)
    expect(isMediaStorageWithinLimits(Number.MAX_SAFE_INTEGER, 0, 1)).toBe(false)
    expect(isMediaStorageWithinLimits(0, 0, Number.POSITIVE_INFINITY)).toBe(false)
  })

  it('replaces an existing media ID without counting it as an extra item', async () => {
    await putMedia('replace1', new Blob(['old'], {type: 'text/plain'}), 'old.txt')
    await putMedia('replace1', new Blob(['new-content'], {type: 'text/plain'}), 'new.txt')
    const record = await getMedia('replace1')
    expect(await hasMedia('replace1')).toBe(true)
    expect(await record?.blob.text()).toBe('new-content')
    expect(record?.name).toBe('new.txt')
  })

  it('audits expired orphan candidates without deleting potentially shared media', async () => {
    const cutoff = Date.now() - 24 * 60 * 60 * 1000
    await idbPut('media', 'orphanold', {blob: new Blob(['old'], {type: 'text/plain'}), mime: 'text/plain', storedAt: cutoff - 1000})
    await idbPut('media', 'referold', {blob: new Blob(['ref'], {type: 'text/plain'}), mime: 'text/plain', storedAt: cutoff - 1000})
    await idbPut('media', 'recent01', {blob: new Blob(['new'], {type: 'text/plain'}), mime: 'text/plain', storedAt: Date.now()})
    await idbPut('media', 'legacy01', {blob: new Blob(['old legacy'], {type: 'text/plain'}), mime: 'text/plain'})

    const candidates = await countOrphanedMediaCandidates(new Set(['referold']), cutoff)
    expect(candidates).toBe(1)
    expect(await getMedia('orphanold')).toBeDefined()
    expect(await getMedia('referold')).toBeDefined()
    expect(await getMedia('recent01')).toBeDefined()
    expect(await getMedia('legacy01')).toBeDefined()
  })

  it('rejects invalid media audit cutoffs without touching stored media', async () => {
    await putMedia('cleanup1', new Blob(['keep'], {type: 'text/plain'}))
    await expect(countOrphanedMediaCandidates(new Set(), Number.NaN)).rejects.toThrow()
    expect(await getMedia('cleanup1')).toBeDefined()
  })

  it('does not return corrupted records from IndexedDB', async () => {
    const {idbPut} = await import('../src/lib/idb')
    await idbPut('media', 'corrupt1', {blob: 'not-a-blob', mime: 'image/png'})
    await idbPut('media', 'corrupt2', {blob: new Blob(['x'], {type: 'text/plain'}), mime: 'text/html<script>'})
    expect(await getMedia('corrupt1')).toBeUndefined()
    expect(await getMedia('corrupt2')).toBeUndefined()
    expect(await hasMedia('corrupt1')).toBe(false)
  })
})
