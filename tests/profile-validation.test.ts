import {describe, expect, it} from 'vitest'
import {
  isProfile,
  isSafeProfileAvatar,
  MAX_PROFILE_AVATAR_CHARS,
  MAX_PROFILE_EMOJI_LENGTH,
  MAX_PROFILE_NAME_LENGTH,
  normalizeProfile
} from '../src/lib/profile-validation'

describe('profile validation', () => {
  it('accepts valid profiles and supported avatar formats', () => {
    expect(isProfile({name: 'Partner', emoji: '💫'})).toBe(true)
    expect(isProfile({name: 'Me', emoji: '🙂', avatar: 'data:image/webp;base64,AAAA'})).toBe(true)
    expect(isProfile({name: 'Me', emoji: '🙂', avatar: 'https://images.example/avatar.webp'})).toBe(true)
    expect(isSafeProfileAvatar('https://images.example/avatar.webp')).toBe(true)
  })

  it('rejects unsafe, malformed, and oversized avatar sources', () => {
    for (const avatar of [
      'javascript:alert(1)',
      'http://images.example/avatar.png',
      'data:text/html;base64,AAAA',
      'data:image/svg+xml;base64,AAAA',
      'data:image/png;base64,not base64',
      'https://user:pass@images.example/avatar.png',
      'https://' + 'a'.repeat(2048)
    ]) expect(isSafeProfileAvatar(avatar)).toBe(false)
    expect(isSafeProfileAvatar('x'.repeat(MAX_PROFILE_AVATAR_CHARS + 1))).toBe(false)
  })

  it('rejects invalid profile fields and excessive lengths', () => {
    expect(isProfile({name: 'x'.repeat(MAX_PROFILE_NAME_LENGTH + 1), emoji: '🙂'})).toBe(false)
    expect(isProfile({name: 'Me', emoji: ''})).toBe(false)
    expect(isProfile({name: 'Me', emoji: 'x'.repeat(MAX_PROFILE_EMOJI_LENGTH + 1)})).toBe(false)
    expect(isProfile({name: 'Me', emoji: '🙂', avatar: 'javascript:alert(1)'})).toBe(false)
    expect(isProfile(null)).toBe(false)
    expect(isProfile([])).toBe(false)
  })

  it('normalizes malformed peer data without exposing unsafe avatar values', () => {
    expect(normalizeProfile({name: 'A'.repeat(100), emoji: '🙂', avatar: 'javascript:alert(1)'})).toEqual({
      name: 'Partner',
      emoji: '🙂'
    })
    expect(normalizeProfile({name: 'Alice', emoji: '🙂', avatar: 'javascript:alert(1)'})).toEqual({
      name: 'Alice',
      emoji: '🙂'
    })
    expect(normalizeProfile({name: 'Alice', emoji: '🙂'}, {name: 'Custom fallback', emoji: '🌙'})).toEqual({
      name: 'Alice',
      emoji: '🙂'
    })
  })
})
