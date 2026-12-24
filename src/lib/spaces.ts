import {useSyncExternalStore} from 'react'
import {identity, removePair, type PairRecord} from './identity'
import {settings} from './settings'
import {deleteSpaceDatabase, Space} from './space'
import {releaseMediaReferencesForDeletedPair} from './idb'
import {createStore} from './store'
import {isPairDatabaseRetired, retirePairDatabase, restorePairDatabase} from './pair-database-retirement'

const spaces = new Map<string, Space>()
const registry = createStore({ids: [] as string[]})
const hooks = new Set<(s: Space) => void>()

/** Register a hook run once for every space (notifications, nudges, …). */
export const onSpaceCreated = (f: (s: Space) => void) => {
  hooks.add(f)
  spaces.forEach(f)
}

const ensure = (p: PairRecord) => {
  if (isPairDatabaseRetired(p.id)) return null
  let s = spaces.get(p.id)
  if (!s) {
    s = new Space(p)
    spaces.set(p.id, s)
    const space = s
    space.ready.then(() => {
      // Keep our profile in the shared doc up to date.
      const prof = identity.get().profile
      const cur = space.profiles.get(space.me)
      if (!cur || cur.name !== prof.name || cur.emoji !== prof.emoji || cur.avatar !== prof.avatar) space.publishProfile(prof)
      space.connect()
    })
    hooks.forEach(f => f(space))
  }
  return s
}

export const syncSpaces = () => {
  const pairs = identity.get().pairs
  pairs.forEach(p => {
    const s = ensure(p)
    if (s && s.pair.peerDevice !== p.peerDevice) s.updatePair(p)
  })
  for (const [id, s] of spaces) {
    if (isPairDatabaseRetired(id) || !pairs.some(p => p.id === id)) {
      spaces.delete(id)
      s.destroy()
    }
  }
  // Media cleanup is intentionally disabled: Yjs references may change in
  // another tab, so a local snapshot cannot prove that a blob is unreferenced.

  const ids = pairs.filter(p => !isPairDatabaseRetired(p.id)).map(p => p.id)
  registry.set({ids})
  if (!ids.includes(settings.get().activePairId)) settings.set({activePairId: ids[0] ?? ''})
}

identity.subscribe(() => {
  const ids = identity.get().pairs.map(p => p.id).join()
  const stale = identity.get().pairs.some(p => spaces.get(p.id) && spaces.get(p.id)!.pair.peerDevice !== p.peerDevice)
  if (stale || ids !== registry.get().ids.join()) syncSpaces()
  // propagate profile edits
  const prof = identity.get().profile
  spaces.forEach(s => {
    const cur = s.profiles.get(s.me)
    if (cur && (cur.name !== prof.name || cur.emoji !== prof.emoji || cur.avatar !== prof.avatar)) s.publishProfile(prof)
  })
})

export const allSpaces = () => [...spaces.values()]
export const getSpace = (id: string) => spaces.get(id) ?? null

/**
 * Fully remove one pairing from this device. Shared media is deleted only when
 * no remaining local space references it.
 */
export const unpairSpace = async (id: string) => {
  // Persist the tombstone before teardown so a stale tab cannot reopen this DB
  // after deletion. Failed deletion restores availability and keeps the pair.
  retirePairDatabase(id)
  try {
    const target = spaces.get(id)
    if (target) await target.destroy(true)
    else await deleteSpaceDatabase(id)
  } catch (error) {
    restorePairDatabase(id)
    throw error
  }

  // The pair database is now confirmed deleted. Its historical pins can be
  // released, but blobs remain untouched because another unloaded pair database
  // may still reference the same IDs. Index failure is safe: stale pins leak
  // space in the index but cannot cause media loss.
  await releaseMediaReferencesForDeletedPair(id).catch(() => {})
  removePair(id)
}

export const useSpaceIds = () => registry.use(s => s.ids)

export const useActiveSpace = () => {
  registry.use(s => s.ids)
  const id = settings.use(s => s.activePairId)
  return spaces.get(id) ?? null
}

/** Re-render whenever the space's shared doc or live state changes. Returns a version number for memo deps. */
export const useSpaceVersion = (space: Space | null) =>
  useSyncExternalStore(
    space ? space.subscribe : noopSub,
    () => (space ? space.version : 0)
  )

const noopSub = () => () => {}

export const reconnectAll = () => spaces.forEach(s => s.reconnect())


/**
 * A retirement tombstone written in another same-origin tab must immediately
 * tear down this tab's active Space. Otherwise an already-open P2P session and
 * IndexedDB connection could outlive the unpair operation.
 */
export const handlePairDatabaseRetirementStorageEvent = (
  event: Pick<StorageEvent, 'key' | 'newValue'>
) => {
  if (!event.key?.startsWith('onepair.retired-pair.') || event.newValue !== '1') return
  syncSpaces()
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', handlePairDatabaseRetirementStorageEvent)
}
