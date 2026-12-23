const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const decodeBase64 = (value: string): Uint8Array | null => {
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) return null
  try {
    return Uint8Array.from(atob(value), c => c.charCodeAt(0))
  } catch {
    return null
  }
}

/** A WebCrypto P-256 raw public key is 65 bytes and starts with the uncompressed-point marker. */
export const isPairingPublicKey = (value: unknown): value is string => {
  if (typeof value !== 'string') return false
  const bytes = decodeBase64(value)
  return !!bytes && bytes.length === 65 && bytes[0] === 4
}

export type PairingHello = {
  device: string
  name: string
  emoji: string
  pub: string
}

/** Validate untrusted rendezvous messages before using profile data or importing ECDH keys. */
export const isPairingHello = (value: unknown): value is PairingHello => {
  if (!isRecord(value)) return false
  return (
    Object.keys(value).length === 4 && Object.keys(value).every(k => ['device', 'name', 'emoji', 'pub'].includes(k)) &&
    typeof value.device === 'string' &&
    /^[0-9a-z]{16}$/.test(value.device) &&
    typeof value.name === 'string' &&
    value.name.length <= 80 &&
    typeof value.emoji === 'string' &&
    value.emoji.length >= 1 &&
    value.emoji.length <= 16 &&
    isPairingPublicKey(value.pub)
  )
}

export type PairingPayload = {
  secret: string
  mode: 'friends' | 'couple'
  since: string
  hostDevice: string
  guestDevice: string
}

export const isPairingPayload = (value: unknown): value is PairingPayload => {
  if (!isRecord(value)) return false
  if (Object.keys(value).length !== 5 || !Object.keys(value).every(k => ['secret', 'mode', 'since', 'hostDevice', 'guestDevice'].includes(k))) return false
  if (typeof value.hostDevice !== 'string' || !/^[0-9a-z]{16}$/.test(value.hostDevice)) return false
  if (typeof value.guestDevice !== 'string' || !/^[0-9a-z]{16}$/.test(value.guestDevice) || value.hostDevice === value.guestDevice) return false
  if (typeof value.secret !== 'string') return false
  const secret = decodeBase64(value.secret)
  if (!secret || secret.length !== 32) return false
  if (value.mode !== 'friends' && value.mode !== 'couple') return false
  if (typeof value.since !== 'string') return false
  if (value.since === '') return true
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value.since)) return false
  const date = new Date(`${value.since}T00:00:00.000Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value.since
}

/** Bound the encrypted welcome envelope before attempting base64 decoding/decryption. */
export const isSealedWelcome = (value: unknown): value is {sealed: string} => {
  if (!isRecord(value) || Object.keys(value).length !== 1 || typeof value.sealed !== 'string') return false
  if (value.sealed.length < 40 || value.sealed.length > 4096) return false
  const bytes = decodeBase64(value.sealed)
  return !!bytes && bytes.length >= 28 && bytes.length <= 3072
}
