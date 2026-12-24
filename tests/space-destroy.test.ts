import {afterEach, describe, expect, it, vi} from 'vitest'

vi.mock('../src/lib/call', () => ({
  CallController: class {
    hangup = vi.fn()
    destroy = vi.fn()
    onPeerLeft = vi.fn()
    constructor() {}
  }
}))

import {Space} from '../src/lib/space'
import type {PairRecord} from '../src/lib/identity'

const pair = (id: string): PairRecord => ({
  id,
  secret: btoa('01234567890123456789012345678901'),
  peerDevice: 'peer-device',
  peerName: 'Partner',
  createdAt: 1
})

const databaseExists = async (name: string) =>
  (await indexedDB.databases()).some(database => database.name === name)

afterEach(() => {
  vi.restoreAllMocks()
})

describe('Space.destroy local database lifecycle', () => {
  it('deletes only the selected pair database when deleteLocalData is true', async () => {
    const first = new Space(pair('pair-delete'))
    const second = new Space(pair('pair-keep'))
    await Promise.all([first.ready, second.ready])

    expect(await databaseExists('onepair-pair-delete')).toBe(true)
    expect(await databaseExists('onepair-pair-keep')).toBe(true)

    await first.destroy(true)

    expect(await databaseExists('onepair-pair-delete')).toBe(false)
    expect(await databaseExists('onepair-pair-keep')).toBe(true)
    await second.destroy()
  })

  it('waits for queued media-reference writes before deleting the pair database', async () => {
    const space = new Space(pair('pair-flush-references'))
    await space.ready

    let finishSync!: () => void
    const pendingSync = new Promise<void>(resolve => { finishSync = resolve })
    ;(space as unknown as {mediaReferenceSync: Promise<void>}).mediaReferenceSync = pendingSync

    const destroying = space.destroy(true)
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(await databaseExists('onepair-pair-flush-references')).toBe(true)

    finishSync()
    await destroying

    expect(await databaseExists('onepair-pair-flush-references')).toBe(false)
  })

  it('keeps the local database when destroyed without the deletion flag', async () => {
    const space = new Space(pair('pair-preserve'))
    await space.ready

    await space.destroy()

    expect(await databaseExists('onepair-pair-preserve')).toBe(true)
    indexedDB.deleteDatabase('onepair-pair-preserve')
  })

  it('can retry database deletion after another tab releases its connection', async () => {
    const space = new Space(pair('pair-blocked'))
    await space.ready

    const otherTab = indexedDB.open('onepair-pair-blocked')
    const otherDb = await new Promise<IDBDatabase>((resolve, reject) => {
      otherTab.onsuccess = () => resolve(otherTab.result)
      otherTab.onerror = () => reject(otherTab.error)
    })

    await expect(space.destroy(true)).rejects.toThrow(/still in use/i)
    expect(await databaseExists('onepair-pair-blocked')).toBe(true)

    otherDb.close()
    await space.destroy(true)

    expect(await databaseExists('onepair-pair-blocked')).toBe(false)
  })
})
