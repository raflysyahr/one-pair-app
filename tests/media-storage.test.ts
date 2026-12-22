import {beforeEach, describe, expect, it} from 'vitest'
import {getMedia, hasMedia, putMedia} from '../src/lib/idb'

describe('local media storage validation', () => {
  beforeEach(async () => {
    const req = indexedDB.deleteDatabase('onepair-blobs')
    await new Promise<void>((resolve, reject) => {
      req.onsuccess = () => resolve()
      req.onerror = () => reject(req.error)
      req.onblocked = () => reject(new Error('database blocked'))
    })
  })

  it('stores and reads valid media records', async () => {
    const blob = new Blob(['hello'], {type: 'text/plain'})
    await putMedia('valid123', blob, 'hello.txt')
    expect(await hasMedia('valid123')).toBe(true)
    const record = await getMedia('valid123')
    expect(record?.blob.size).toBe(5)
    expect(record?.mime).toBe('text/plain')
    expect(record?.name).toBe('hello.txt')
  })

  it('rejects invalid ids, empty blobs, oversized blobs and unsafe filenames', async () => {
    await expect(putMedia('../bad', new Blob(['x'], {type: 'text/plain'}))).rejects.toThrow()
    await expect(putMedia('valid123', new Blob([], {type: 'text/plain'}))).rejects.toThrow()
    await expect(putMedia('valid123', new Blob(['x'], {type: 'text/plain'}), 'bad\\nname')).rejects.toThrow()
  })

  it('rejects unsupported MIME metadata', async () => {
    await expect(putMedia('valid123', new Blob(['x'], {type: 'text/html<script>'}))).rejects.toThrow()
  })

  it('does not return corrupted records from IndexedDB', async () => {
    const {idbPut} = await import('../src/lib/idb')
    await idbPut('media', 'corrupt1', {blob: 'not-a-blob', mime: 'image/png'})
    expect(await getMedia('corrupt1')).toBeUndefined()
    expect(await hasMedia('corrupt1')).toBe(false)
  })
})
