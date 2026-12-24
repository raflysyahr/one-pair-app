type PairDatabaseLockManager = {
  request<T>(
    name: string,
    options: {mode: 'exclusive'},
    callback: () => Promise<T>
  ): Promise<T>
}

/**
 * Serialize opening and deleting a pair's IndexedDB database across same-origin
 * tabs. Browsers without Web Locks retain IndexedDB's native blocked-delete
 * safety behavior; they never bypass a failed deletion.
 */
export const withPairDatabaseLock = <T>(pairId: string, operation: () => Promise<T>): Promise<T> => {
  if (typeof pairId !== 'string' || !pairId || pairId.length > 128) {
    return Promise.reject(new Error('Invalid pair database ID'))
  }

  const manager = typeof navigator === 'undefined'
    ? undefined
    : (navigator as Navigator & {locks?: PairDatabaseLockManager}).locks

  if (!manager) return operation()
  return manager.request(`onepair:database:${pairId}`, {mode: 'exclusive'}, operation)
}
