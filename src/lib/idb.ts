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
 * Remove only known-new, unreferenced media older than the grace period.
 * Legacy records without storedAt are deliberately retained because their age
 * cannot be established safely.
 */
export const cleanupOrphanedMedia = async (referencedIds: ReadonlySet<string>, olderThan: number) => {
  if (!referencedIds || typeof referencedIds.has !== 'function' || !Number.isSafeInteger(olderThan) || olderThan < 0) {
    throw new Error('Invalid media cleanup arguments')
  }
  const database = await db()
  const removed: string[] = []
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction('media', 'readwrite')
    const store = transaction.objectStore('media')
    const request = store.openCursor()
    let cleanupError: Error | null = null
    request.onerror = () => {
      cleanupError = request.error ?? new Error('Could not inspect media records for cleanup')
      try { transaction.abort() } catch {}
    }
    request.onsuccess = () => {
      const cursor = request.result
      if (!cursor) return
      const id = cursor.primaryKey
      const value = cursor.value as {storedAt?: unknown}
      // Preserve malformed keys, legacy records, future timestamps, and every
      // record still referenced by a live pair.
      if (typeof id === 'string' && isMediaId(id) && !referencedIds.has(id) &&
          Number.isSafeInteger(value?.storedAt as number) && (value.storedAt as number) > 0 &&
          (value.storedAt as number) <= olderThan) {
        cursor.delete()
        removed.push(id)
      }
      cursor.continue()
    }
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => {
      if (!cleanupError) cleanupError = transaction.error ?? new Error('Media cleanup failed')
    }
    transaction.onabort = () => reject(cleanupError ?? transaction.error ?? new Error('Media cleanup aborted'))
  })
  for (const id of removed) {
    const url = urlCache.get(id)
    if (url) {
      URL.revokeObjectURL(url)
      urlCache.delete(id)
    }
  }
  return removed.length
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

/** Delete one media item without touching blobs belonging to other spaces. */
export const deleteMedia = async (id: string) => {
  const url = urlCache.get(id)
  if (url) {
    URL.revokeObjectURL(url)
    urlCache.delete(id)
  }
  await idbDel('media', id)
}
