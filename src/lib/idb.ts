import {isMediaId, MAX_MEDIA_BYTES} from './p2p-validation'

// Tiny promise wrapper around IndexedDB for binary media and misc blobs.
const DB_NAME = 'onepair-blobs'
const STORES = ['media', 'kv'] as const
type StoreName = (typeof STORES)[number]

let dbp: Promise<IDBDatabase> | null = null

const db = () =>
  (dbp ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => STORES.forEach(s => req.result.objectStoreNames.contains(s) || req.result.createObjectStore(s))
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  }))

const tx = async <R,>(store: StoreName, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<R>) => {
  const d = await db()
  return new Promise<R>((resolve, reject) => {
    const r = fn(d.transaction(store, mode).objectStore(store))
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
}

export const idbGet = <T,>(store: StoreName, key: string) => tx<T | undefined>(store, 'readonly', s => s.get(key))
export const idbPut = (store: StoreName, key: string, val: unknown) => tx(store, 'readwrite', s => s.put(val, key))
export const idbDel = (store: StoreName, key: string) => tx(store, 'readwrite', s => s.delete(key))
export const idbKeys = (store: StoreName) => tx<IDBValidKey[]>(store, 'readonly', s => s.getAllKeys()) as Promise<string[]>

export type MediaRecord = {blob: Blob; mime: string; name?: string; storedAt?: number}

// Keep media storage bounded even when the browser's origin quota is much larger.
export const MAX_STORED_MEDIA_BYTES = 512 * 1024 * 1024
export const MAX_STORED_MEDIA_ITEMS = 5000

export const isMediaStorageWithinLimits = (currentBytes: number, currentItems: number, incomingBytes: number) =>
  Number.isSafeInteger(currentBytes) && currentBytes >= 0 &&
  Number.isSafeInteger(currentItems) && currentItems >= 0 &&
  Number.isSafeInteger(incomingBytes) && incomingBytes > 0 &&
  currentBytes + incomingBytes <= MAX_STORED_MEDIA_BYTES &&
  currentItems + 1 <= MAX_STORED_MEDIA_ITEMS

// A monotonic, origin-wide reference index. It is deliberately append-only:
// a stale tab or unloaded pair database can never make a previously referenced
// blob look collectible. IndexedDB readwrite transactions serialize concurrent tabs.
const MEDIA_REFERENCE_INDEX_KEY = 'media-reference-index-v1'
export const MAX_MEDIA_REFERENCE_PAIRS = 500
export const MAX_MEDIA_REFERENCE_IDS = 100_000

type MediaReferenceIndex = {version: 1; pairs: Record<string, string[]>}

const isValidPairReferenceId = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value)

const parseMediaReferenceIndex = (value: unknown): MediaReferenceIndex => {
  if (value === undefined) return {version: 1, pairs: {}}
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Media reference index is unreadable')
  const record = value as Record<string, unknown>
  if (record.version !== 1 || !record.pairs || typeof record.pairs !== 'object' || Array.isArray(record.pairs)) {
    throw new Error('Media reference index is unreadable')
  }
  const pairs: Record<string, string[]> = {}
  let total = 0
  for (const [pairId, rawIds] of Object.entries(record.pairs as Record<string, unknown>)) {
    if (!isValidPairReferenceId(pairId) || !Array.isArray(rawIds)) throw new Error('Media reference index is unreadable')
    const ids = new Set<string>()
    for (const id of rawIds) {
      if (!isMediaId(id) || ids.has(id)) throw new Error('Media reference index is unreadable')
      ids.add(id)
    }
    total += ids.size
    if (total > MAX_MEDIA_REFERENCE_IDS) throw new Error('Media reference index exceeds its safety limit')
    pairs[pairId] = [...ids]
  }
  if (Object.keys(pairs).length > MAX_MEDIA_REFERENCE_PAIRS) throw new Error('Media reference index exceeds its safety limit')
  return {version: 1, pairs}
}

/** Persist newly observed references without removing historical pins. */
export const pinMediaReferences = async (pairId: string, mediaIds: readonly string[]) => {
  if (!isValidPairReferenceId(pairId) || !Array.isArray(mediaIds) || mediaIds.some(id => !isMediaId(id))) {
    throw new Error('Invalid media reference update')
  }
  const incoming = [...new Set(mediaIds)]
  if (!incoming.length) return
  const database = await db()
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction('kv', 'readwrite')
    const store = transaction.objectStore('kv')
    let indexError: Error | null = null
    const request = store.get(MEDIA_REFERENCE_INDEX_KEY)
    request.onerror = () => {
      indexError = request.error ?? new Error('Could not read media reference index')
      try { transaction.abort() } catch {}
    }
    request.onsuccess = () => {
      try {
        const index = parseMediaReferenceIndex(request.result)
        const pairs = {...index.pairs}
        const merged = new Set(pairs[pairId] ?? [])
        incoming.forEach(id => merged.add(id))
        pairs[pairId] = [...merged]
        const total = Object.values(pairs).reduce((sum, ids) => sum + ids.length, 0)
        if (Object.keys(pairs).length > MAX_MEDIA_REFERENCE_PAIRS || total > MAX_MEDIA_REFERENCE_IDS) {
          throw new Error('Media reference index capacity reached; refusing to discard references')
        }
        store.put({version: 1, pairs} satisfies MediaReferenceIndex, MEDIA_REFERENCE_INDEX_KEY)
      } catch (error) {
        indexError = error instanceof Error ? error : new Error('Could not update media reference index')
        try { transaction.abort() } catch {}
      }
    }
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => {
      if (!indexError) indexError = transaction.error ?? new Error('Could not update media reference index')
    }
    transaction.onabort = () => reject(indexError ?? transaction.error ?? new Error('Media reference update aborted'))
  })
}

/** Return the union of every currently retained reference on this origin. */
export const getPinnedMediaReferences = async () => {
  const value = await idbGet<unknown>('kv', MEDIA_REFERENCE_INDEX_KEY)
  const index = parseMediaReferenceIndex(value)
  return new Set(Object.values(index.pairs).flat())
}

/**
 * Release one pair's historical pins only after its persisted Yjs database has
 * been successfully deleted. A failed/blocked database deletion must never
 * reach this function. This updates only the index; it deliberately does not
 * delete media blobs because another unloaded pair database may still refer to
 * the same media ID.
 */
export const releaseMediaReferencesForDeletedPair = async (pairId: string) => {
  if (!isValidPairReferenceId(pairId)) throw new Error('Invalid pair reference ID')
  const database = await db()
  let released: string[] = []
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction('kv', 'readwrite')
    const store = transaction.objectStore('kv')
    let indexError: Error | null = null
    const request = store.get(MEDIA_REFERENCE_INDEX_KEY)
    request.onerror = () => {
      indexError = request.error ?? new Error('Could not read media reference index')
      try { transaction.abort() } catch {}
    }
    request.onsuccess = () => {
      try {
        const index = parseMediaReferenceIndex(request.result)
        if (!Object.prototype.hasOwnProperty.call(index.pairs, pairId)) return
        released = [...index.pairs[pairId]]
        const pairs = {...index.pairs}
        delete pairs[pairId]
        store.put({version: 1, pairs} satisfies MediaReferenceIndex, MEDIA_REFERENCE_INDEX_KEY)
      } catch (error) {
        indexError = error instanceof Error ? error : new Error('Could not release media references')
        try { transaction.abort() } catch {}
      }
    }
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => {
      if (!indexError) indexError = transaction.error ?? new Error('Could not release media references')
    }
    transaction.onabort = () => reject(indexError ?? transaction.error ?? new Error('Media reference release aborted'))
  })
  return released
}

const urlCache = new Map<string, string>()
const stored = new Set<(id: string) => void>()

/** Subscribe to media arriving (e.g. a transfer from the partner finishing). */
export const onMediaStored = (f: (id: string) => void) => {
  stored.add(f)
  return () => stored.delete(f)
}

const isValidMediaRecord = (value: unknown): value is MediaRecord => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const rec = value as Record<string, unknown>
  return rec.blob instanceof Blob && rec.blob.size > 0 && rec.blob.size <= MAX_MEDIA_BYTES &&
    typeof rec.mime === 'string' && rec.mime.length > 0 && rec.mime.length <= 128 &&
    /^[\w.+-]+\/[\w.+-]+(?:;[\w=.+-]+)*$/.test(rec.mime) && rec.mime === rec.blob.type &&
    (rec.name === undefined || (typeof rec.name === 'string' && rec.name.length <= 255 && !/[\u0000-\u001f\u007f]/.test(rec.name)))
}

export const putMedia = async (id: string, blob: Blob, name?: string, shouldStore: () => boolean = () => true) => {
  if (!isMediaId(id) || !(blob instanceof Blob) || blob.size <= 0 || blob.size > MAX_MEDIA_BYTES ||
      (name !== undefined && (name.length > 255 || /[\u0000-\u001f\u007f]/.test(name))) || typeof shouldStore !== 'function') {
    throw new Error('Invalid media data or metadata')
  }
  const mime = blob.type || 'application/octet-stream'
  if (mime.length > 128 || !/^[\w.+-]+\/[\w.+-]+(?:;[\w=.+-]+)*$/.test(mime)) throw new Error('Invalid media MIME type')
  const storedBlob = blob.type ? blob : blob.slice(0, blob.size, mime)

  // IndexedDB may still be opening after the peer has disconnected. Recheck the
  // originating session immediately before creating the write transaction.
  const database = await db()
  let allowed = false
  try {
    allowed = shouldStore()
  } catch {
    allowed = false
  }
  if (!allowed) return false

  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction('media', 'readwrite')
    const store = transaction.objectStore('media')
    let storageError: Error | null = null
    const cursorRequest = store.openCursor()

    cursorRequest.onerror = () => {
      storageError = cursorRequest.error ?? new Error('Could not inspect media storage')
      try { transaction.abort() } catch {}
    }
    cursorRequest.onsuccess = () => {
      const cursor = cursorRequest.result
      if (cursor) {
        // Replacing an existing ID does not consume an additional slot.
        if (cursor.primaryKey !== id) {
          const record = cursor.value as {blob?: unknown}
          if (!(record?.blob instanceof Blob) || !Number.isSafeInteger(record.blob.size) || record.blob.size <= 0) {
            storageError = new Error('Media storage contains an unreadable record; refusing an unsafe write')
            try { transaction.abort() } catch {}
            return
          }
          currentBytes += record.blob.size
          currentItems++
        }
        cursor.continue()
        return
      }

      if (!isMediaStorageWithinLimits(currentBytes, currentItems, storedBlob.size)) {
        storageError = new Error('Media storage limit reached (512 MiB or 5,000 items)')
        try { transaction.abort() } catch {}
        return
      }
      store.put({blob: storedBlob, mime, name, storedAt: Date.now()} satisfies MediaRecord, id)
    }

    let currentBytes = 0
    let currentItems = 0
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => {
      if (!storageError) storageError = transaction.error ?? new Error('Could not store media')
    }
    transaction.onabort = () => reject(storageError ?? transaction.error ?? new Error('Media storage transaction aborted'))
  })
  stored.forEach(f => f(id))
  return true
}

export const getMedia = async (id: string) => {
  if (!isMediaId(id)) return undefined
  const value = await idbGet<unknown>('media', id)
  return isValidMediaRecord(value) ? value : undefined
}

export const hasMedia = async (id: string) => !!(await getMedia(id))

/**
 * Media references live in separate Yjs databases and can change in other tabs.
 * Without a transactional, cross-tab reference index, automatic deletion cannot
 * prove that a candidate is truly orphaned. Keep records and expose no delete API.
 */
export const countOrphanedMediaCandidates = async (referencedIds: ReadonlySet<string>, olderThan: number) => {
  if (!referencedIds || typeof referencedIds.has !== 'function' || !Number.isSafeInteger(olderThan) || olderThan < 0) {
    throw new Error('Invalid media audit arguments')
  }
  const keys = await idbKeys('media')
  let candidates = 0
  for (const id of keys) {
    if (!isMediaId(id) || referencedIds.has(id)) continue
    const record = await idbGet<unknown>('media', id) as {storedAt?: unknown} | undefined
    if (typeof record?.storedAt === 'number' && Number.isSafeInteger(record.storedAt) && record.storedAt > 0 && record.storedAt <= olderThan) candidates++
  }
  return candidates
}

export const getMediaUrl = async (id: string) => {
  const hit = urlCache.get(id)
  if (hit) return hit
  const rec = await getMedia(id)
  if (!rec) return null
  const url = URL.createObjectURL(rec.blob)
  urlCache.set(id, url)
  return url
}

