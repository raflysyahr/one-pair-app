import {afterEach, describe, expect, it, vi} from 'vitest'
import {withPairDatabaseLock} from '../src/lib/pair-database-lock'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('pair database cross-tab lock', () => {
  it('runs the operation under an exclusive per-pair Web Lock', async () => {
    const request = vi.fn(async (_name: string, _options: {mode: 'exclusive'}, callback: () => Promise<string>) => callback())
    vi.stubGlobal('navigator', {locks: {request}})

    const operation = vi.fn(async () => 'deleted')
    await expect(withPairDatabaseLock('pair-one', operation)).resolves.toBe('deleted')

    expect(request).toHaveBeenCalledWith('onepair:database:pair-one', {mode: 'exclusive'}, operation)
    expect(operation).toHaveBeenCalledOnce()
  })

  it('does not run the operation when lock acquisition fails', async () => {
    const failure = new Error('lock unavailable')
    const request = vi.fn(async () => { throw failure })
    vi.stubGlobal('navigator', {locks: {request}})

    const operation = vi.fn(async () => 'opened')
    await expect(withPairDatabaseLock('pair-one', operation)).rejects.toBe(failure)
    expect(operation).not.toHaveBeenCalled()
  })

  it('uses the IndexedDB native safety path when Web Locks are unavailable', async () => {
    vi.stubGlobal('navigator', {})
    const operation = vi.fn(async () => 'fallback')
    await expect(withPairDatabaseLock('pair-one', operation)).resolves.toBe('fallback')
    expect(operation).toHaveBeenCalledOnce()
  })

  it('rejects invalid pair database IDs before requesting a lock', async () => {
    const request = vi.fn()
    vi.stubGlobal('navigator', {locks: {request}})
    await expect(withPairDatabaseLock('', async () => 'bad')).rejects.toThrow('Invalid pair database ID')
    expect(request).not.toHaveBeenCalled()
  })
})
