import type {Profile} from './identity'

export const MAX_PROFILE_NAME_LENGTH = 32
export const MAX_PROFILE_EMOJI_LENGTH = 16
export const MAX_PROFILE_AVATAR_CHARS = 2 * 1024 * 1024
const MAX_REMOTE_AVATAR_URL_LENGTH = 2048

/** Only small raster data URLs or HTTPS image URLs may be used as profile avatars. */
export const isSafeProfileAvatar = (value: unknown): value is string => {
  if (typeof value !== 'string' || !value || value.length > MAX_PROFILE_AVATAR_CHARS) return false
  if (/^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)) return true
  if (value.length > MAX_REMOTE_AVATAR_URL_LENGTH || !value.startsWith('https://')) return false
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !!url.hostname && !url.username && !url.password
  } catch {
    return false
  }
}

export const isProfile = (value: unknown): value is Profile => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const profile = value as Record<string, unknown>
  return typeof profile.name === 'string' && profile.name.length <= MAX_PROFILE_NAME_LENGTH &&
    typeof profile.emoji === 'string' && profile.emoji.length > 0 && profile.emoji.length <= MAX_PROFILE_EMOJI_LENGTH &&
    (profile.avatar === undefined || isSafeProfileAvatar(profile.avatar))
}

/** Return a render-safe profile while preserving valid legacy profile values. */
export const normalizeProfile = (value: unknown, fallback: Profile = {name: 'Partner', emoji: '💫'}): Profile => {
  if (isProfile(value)) return {
    name: value.name,
    emoji: value.emoji,
    ...(value.avatar ? {avatar: value.avatar} : {})
  }
  const candidate = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
  const safeFallback = isProfile(fallback) ? fallback : {name: 'Partner', emoji: '💫'}
  return {
    name: typeof candidate.name === 'string' && candidate.name.length <= MAX_PROFILE_NAME_LENGTH ? candidate.name : safeFallback.name,
    emoji: typeof candidate.emoji === 'string' && candidate.emoji.length > 0 && candidate.emoji.length <= MAX_PROFILE_EMOJI_LENGTH ? candidate.emoji : safeFallback.emoji,
    ...(isSafeProfileAvatar(candidate.avatar) ? {avatar: candidate.avatar} :
      isSafeProfileAvatar(safeFallback.avatar) ? {avatar: safeFallback.avatar} : {})
  }
}
