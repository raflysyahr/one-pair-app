import {describe, expect, it} from 'vitest'
import {shouldRefitMap} from '../src/lib/map-fit'

describe('map fit participant tracking', () => {
  it('fits when the first visible location appears', () => {
    expect(shouldRefitMap('', 'me')).toBe(true)
  })

  it('fits again when the second participant starts sharing', () => {
    expect(shouldRefitMap('me', 'me:peer')).toBe(true)
  })

  it('does not refit for ordinary GPS coordinate updates', () => {
    expect(shouldRefitMap('me:peer', 'me:peer')).toBe(false)
  })

  it('fits when the visible participant set changes after sharing stops or resumes', () => {
    expect(shouldRefitMap('me:peer', 'peer')).toBe(true)
    expect(shouldRefitMap('peer', 'me:peer')).toBe(true)
  })

  it('does not fit an empty map', () => {
    expect(shouldRefitMap('me', '')).toBe(false)
  })
})
