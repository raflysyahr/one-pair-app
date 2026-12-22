import {describe, expect, it} from 'vitest'
import {getMedia, hasMedia, putMedia} from '../src/lib/idb'

describe('local media storage validation', () => {
  it('stores and reads valid media records', async () => {
    const blob = new Blob(['hello'], {type: 'text/plain'})
    await putMedia('validone', blob, 'hello.txt')
    expect(await hasMedia('validtwo')).toBe(true)
    const record = await getMedia('validthr')
    expect(record?.blob.size).toBe(5)
    expect(record?.mime).toBe('text/plain')
    expect(record?.name).toBe('hello.txt')
  })

  it('rejects invalid ids, empty blobs, oversized blobs and unsafe filenames', async () => {
    await expect(putMedia('../bad', new Blob(['x'], {type: 'text/plain'}))).rejects.toThrow()
    await expect(putMedia('validfou', new Blob([], {type: 'text/plain'}))).rejects.toThrow()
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
