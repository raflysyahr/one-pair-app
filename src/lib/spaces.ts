import {useSyncExternalStore} from 'react'
import {identity, removePair, type PairRecord} from './identity'
import {settings} from './settings'
import {deleteSpaceDatabase, Space} from './space'
import {cleanupOrphanedMedia, deleteMedia} from './idb'
import {createStore} from './store'

const spaces = new Map<string, Space>()
const registry = createStore({ids: [] as string[]})
const hooks = new Set<(s: Space) => void>()
let mediaCleanupPromise: Promise<void> | null = null
const MEDIA_ORPHAN_GRACE_MS = 24 * 60 * 60 * 1000

/** Register a hook run once for every space (notifications, nudges, …). */
export const onSpaceCreated = (f: (s: Space) => void) => {
  hooks.add(f)
  spaces.forEach(f)
}

const ensure = (p: PairRecord) => {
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
    if (s.pair.peerDevice !== p.peerDevice) s.updatePair(p)
  })
  for (const [id, s] of spaces) {
    if (!pairs.some(p => p.id === id)) {
      spaces.delete(id)
      s.destroy()
    }
  }
  // Run a conservative sweep only after every local pair document has hydrated.
  // A 24-hour grace period protects media written just before its Yjs reference.
  if (!mediaCleanupPromise) {
    const pending = Promise.all([...spaces.values()].map(s => s.ready)).then(async () => {
      const referenced = new Set<string>()
      for (const space of spaces.values()) space.referencedMediaIds().forEach(id => referenced.add(id))
      await cleanupOrphanedMedia(referenced, Date.now() - MEDIA_ORPHAN_GRACE_MS)
    }).catch(() => {
      // Cleanup is best-effort; storage failures must never block pairing startup.
    }).finally(() => {
      if (mediaCleanupPromise === pending) mediaCleanupPromise = null
    })
    mediaCleanupPromise = pending
  }

  const ids = pairs.map(p => p.id)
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
  const target = spaces.get(id)
  const mediaIds = target?.referencedMediaIds() ?? new Set<string>()

  // Close persistence/network handles and delete this pair's Yjs database first.
  if (target) await target.destroy(true)
  else await deleteSpaceDatabase(id)

  const stillReferenced = new Set<string>()
  for (const [otherId, other] of spaces) {
    if (otherId === id) continue
    other.referencedMediaIds().forEach(mediaId => stillReferenced.add(mediaId))
  }

  for (const mediaId of mediaIds) {
    if (!stillReferenced.has(mediaId)) await deleteMedia(mediaId)
  }

  // This updates identity only after local deletion has succeeded.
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
