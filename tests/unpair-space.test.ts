import {beforeEach, describe, expect, it, vi} from 'vitest'

const fixtures = vi.hoisted(() => new Map<string, {mediaIds: string[]; destroyError?: Error; destroy: ReturnType<typeof vi.fn>}>())

vi.mock('../src/lib/space', () => ({
  deleteSpaceDatabase: async (id: string) => new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase(`onepair-${id}`)
    req.onsuccess = () => resolve()
    req.onerror = () => reject(req.error)
    req.onblocked = () => reject(new Error('database is blocked'))
  }),
  Space: class {
    pair: {id: string; peerDevice: string}
    profiles = {get: () => undefined}
    ready = Promise.resolve()
    constructor(pair: {id: string; peerDevice: string}) { this.pair = pair }
    referencedMediaIds() { return new Set(fixtures.get(this.pair.id)?.mediaIds ?? []) }
    destroy = async (deleteLocalData = false) => {
      const fixture = fixtures.get(this.pair.id)
      fixture?.destroy(deleteLocalData)
      if (fixture?.destroyError) throw fixture.destroyError
    }
    publishProfile() {}
    connect() {}
    updatePair() {}
    reconnect() {}
  }
}))

import {addPair, identity, type PairRecord} from '../src/lib/identity'
import {hasMedia, putMedia} from '../src/lib/idb'
import {syncSpaces, unpairSpace} from '../src/lib/spaces'

const pair = (id: string): PairRecord => ({
  id,
  secret: 'c2VjcmV0',
  peerDevice: `peer-${id}`,
  peerName: id,
  createdAt: 1
})

const media = (id: string) => putMedia(id, new Blob([`media:${id}`], {type: 'text/plain'}))

beforeEach(() => {
  fixtures.clear()
  identity.set({pairs: []})
  syncSpaces()
})

const createDatabase = (name: string) => new Promise<void>((resolve, reject) => {
  const req = indexedDB.open(name)
  req.onsuccess = () => { req.result.close(); resolve() }
  req.onerror = () => reject(req.error)
})

const databaseExists = async (name: string) =>
  (await indexedDB.databases()).some(database => database.name === name)

describe('unpairSpace', () => {
  it('deletes persisted data even when the Space instance is not loaded', async () => {
    await createDatabase('onepair-unloaded-pair')
    expect(await databaseExists('onepair-unloaded-pair')).toBe(true)
    await unpairSpace('unloaded-pair')
    expect(await databaseExists('onepair-unloaded-pair')).toBe(false)
  })

  it('deletes unshared media but preserves media referenced by another pair', async () => {
    fixtures.set('pair-a', {mediaIds: ['media-private', 'media-shared'], destroy: vi.fn()})
    fixtures.set('pair-b', {mediaIds: ['media-shared'], destroy: vi.fn()})
    await media('media-private')
    await media('media-shared')

    addPair(pair('pair-a'))
    addPair(pair('pair-b'))
    await Promise.resolve()

    await unpairSpace('pair-a')

    expect(identity.get().pairs.map(item => item.id)).toEqual(['pair-b'])
    expect(await hasMedia('media-private')).toBe(false)
    expect(await hasMedia('media-shared')).toBe(true)
    expect(fixtures.get('pair-a')?.destroy).toHaveBeenCalledWith(true)
  })

  it('does not remove the pair identity if local database deletion fails', async () => {
    const failure = new Error('database is blocked')
    fixtures.set('pair-fail', {mediaIds: ['media-fail'], destroyError: failure, destroy: vi.fn()})
    await media('media-fail')
    addPair(pair('pair-fail'))
    await Promise.resolve()

    await expect(unpairSpace('pair-fail')).rejects.toThrow('database is blocked')

    expect(identity.get().pairs.map(item => item.id)).toContain('pair-fail')
    expect(await hasMedia('media-fail')).toBe(true)
  })

  it('does not alter another pair or its media when unpairing one pair', async () => {
    fixtures.set('pair-one', {mediaIds: ['media-one'], destroy: vi.fn()})
    fixtures.set('pair-two', {mediaIds: ['media-two'], destroy: vi.fn()})
    await Promise.all([media('media-one'), media('media-two')])
    addPair(pair('pair-one'))
    addPair(pair('pair-two'))
    await Promise.resolve()

    await unpairSpace('pair-one')

    expect(identity.get().pairs.map(item => item.id)).toEqual(['pair-two'])
    expect(await hasMedia('media-one')).toBe(false)
    expect(await hasMedia('media-two')).toBe(true)
    expect(fixtures.get('pair-two')?.destroy).not.toHaveBeenCalled()
  })
})
