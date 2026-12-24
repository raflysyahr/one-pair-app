import {afterEach, beforeEach, describe, expect, it} from 'vitest'
import {isPairDatabaseRetired, restorePairDatabase, retirePairDatabase} from '../src/lib/pair-database-retirement'

beforeEach(() => localStorage.clear())
afterEach(() => localStorage.clear())

describe('pair database retirement tombstones', () => {
  it('persists retirement by pair ID', () => {
    expect(isPairDatabaseRetired('pair-one')).toBe(false)
    retirePairDatabase('pair-one')
    expect(isPairDatabaseRetired('pair-one')).toBe(true)
    expect(isPairDatabaseRetired('pair-two')).toBe(false)
  })

  it('restores a pair only when explicitly cleared', () => {
    retirePairDatabase('pair-one')
    restorePairDatabase('pair-one')
    expect(isPairDatabaseRetired('pair-one')).toBe(false)
  })

  it('rejects invalid IDs before touching storage', () => {
    expect(() => retirePairDatabase('')).toThrow('Invalid pair database ID')
    expect(() => isPairDatabaseRetired('bad\nkey')).toThrow('Invalid pair database ID')
  })
})
