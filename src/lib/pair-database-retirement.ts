const PREFIX = 'onepair.retired-pair.'

const keyFor = (pairId: string) => {
  if (typeof pairId !== 'string' || !pairId || pairId.length > 128 || /[\u0000-\u001f]/.test(pairId)) {
    throw new Error('Invalid pair database ID')
  }
  return PREFIX + encodeURIComponent(pairId)
}

/**
 * A durable same-origin tombstone prevents stale tabs from recreating a pair
 * database after a successful unpair. It is cleared only when that pair is
 * explicitly added again.
 */
export const isPairDatabaseRetired = (pairId: string) => {
  const key = keyFor(pairId)
  try {
    return localStorage.getItem(key) === '1'
  } catch {
    // If the retirement state cannot be read, fail closed and do not reopen data.
    return true
  }
}

export const retirePairDatabase = (pairId: string) => {
  localStorage.setItem(keyFor(pairId), '1')
}

export const restorePairDatabase = (pairId: string) => {
  localStorage.removeItem(keyFor(pairId))
}
