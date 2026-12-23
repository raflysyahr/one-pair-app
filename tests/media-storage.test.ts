import {describe, expect, it} from 'vitest'
import {getMedia, hasMedia, putMedia} from '../src/lib/idb'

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

  it('does not return corrupted records from IndexedDB', async () => {
    const {idbPut} = await import('../src/lib/idb')
    await idbPut('media', 'corrupt1', {blob: 'not-a-blob', mime: 'image/png'})
    await idbPut('media', 'corrupt2', {blob: new Blob(['x'], {type: 'text/plain'}), mime: 'text/html<script>'})
    expect(await getMedia('corrupt1')).toBeUndefined()
    expect(await getMedia('corrupt2')).toBeUndefined()
    expect(await hasMedia('corrupt1')).toBe(false)
  })
})
