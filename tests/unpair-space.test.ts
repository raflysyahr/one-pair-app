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
import {getPinnedMediaReferences, hasMedia, pinMediaReferences, putMedia} from '../src/lib/idb'
import {getSpace, handlePairDatabaseRetirementStorageEvent, syncSpaces, unpairSpace} from '../src/lib/spaces'
import {isPairDatabaseRetired} from '../src/lib/pair-database-retirement'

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
  localStorage.clear()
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
  it('tears down a loaded space when another tab retires the pair', async () => {
    const destroy = vi.fn()
    fixtures.set('pair-retired-cross-tab', {mediaIds: [], destroy})
    addPair(pair('pair-retired-cross-tab'))
    await Promise.resolve()

    expect(getSpace('pair-retired-cross-tab')).not.toBeNull()

    const key = 'onepair.retired-pair.pair-retired-cross-tab'
    localStorage.setItem(key, '1')
    handlePairDatabaseRetirementStorageEvent({key, newValue: '1'})

    expect(destroy).toHaveBeenCalledWith(false)
    expect(getSpace('pair-retired-cross-tab')).toBeNull()

    // Removing a tombstone is not an implicit re-pair operation.
    handlePairDatabaseRetirementStorageEvent({key, newValue: null})
    expect(getSpace('pair-retired-cross-tab')).toBeNull()
  })

  it('deletes persisted data even when the Space instance is not loaded', async () => {
    await createDatabase('onepair-unloaded-pair')
    expect(await databaseExists('onepair-unloaded-pair')).toBe(true)
    await unpairSpace('unloaded-pair')
    expect(isPairDatabaseRetired('unloaded-pair')).toBe(true)
    expect(await databaseExists('onepair-unloaded-pair')).toBe(false)
  })

  it('retains all media on unpair because cross-tab references cannot be proven', async () => {
    fixtures.set('pair-a', {mediaIds: ['mediaprivate', 'mediashared'], destroy: vi.fn()})
    fixtures.set('pair-b', {mediaIds: ['mediashared'], destroy: vi.fn()})
    await media('mediaprivate')
    await media('mediashared')

    addPair(pair('pair-a'))
    addPair(pair('pair-b'))
    await Promise.resolve()

    await unpairSpace('pair-a')

    expect(identity.get().pairs.map(item => item.id)).toEqual(['pair-b'])
    expect(await hasMedia('mediaprivate')).toBe(true)
    expect(await hasMedia('mediashared')).toBe(true)
    expect(fixtures.get('pair-a')?.destroy).toHaveBeenCalledWith(true)
  })

  it('releases pair pins after successful unpair but keeps media blobs', async () => {
    fixtures.set('pair-release-unpair', {mediaIds: ['unpair001'], destroy: vi.fn()})
    await media('unpair001')
    await pinMediaReferences('pair-release-unpair', ['unpair001'])
    addPair(pair('pair-release-unpair'))
    await Promise.resolve()

    await unpairSpace('pair-release-unpair')

    expect((await getPinnedMediaReferences()).has('unpair001')).toBe(false)
    expect(await hasMedia('unpair001')).toBe(true)
  })

  it('does not release pair pins when local database deletion fails', async () => {
    const failure = new Error('database is blocked')
    fixtures.set('pair-fail', {mediaIds: ['mediafail'], destroyError: failure, destroy: vi.fn()})
    await media('mediafail')
    addPair(pair('pair-fail'))
    await Promise.resolve()

    await expect(unpairSpace('pair-fail')).rejects.toThrow('database is blocked')

    expect(identity.get().pairs.map(item => item.id)).toContain('pair-fail')
    expect(isPairDatabaseRetired('pair-fail')).toBe(false)
    expect(await hasMedia('mediafail')).toBe(true)
  })

  it('retains unpaired space media and leaves other pair media untouched', async () => {
    fixtures.set('pair-one', {mediaIds: ['mediaone'], destroy: vi.fn()})
    fixtures.set('pair-two', {mediaIds: ['mediatwo'], destroy: vi.fn()})
    await Promise.all([media('mediaone'), media('mediatwo')])
    addPair(pair('pair-one'))
    addPair(pair('pair-two'))
    await Promise.resolve()

    await unpairSpace('pair-one')

    expect(identity.get().pairs.map(item => item.id)).toEqual(['pair-two'])
    expect(await hasMedia('mediaone')).toBe(true)
    expect(await hasMedia('mediatwo')).toBe(true)
    expect(fixtures.get('pair-two')?.destroy).not.toHaveBeenCalled()
  })
})
