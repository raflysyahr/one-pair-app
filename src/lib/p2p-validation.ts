export const MAX_MEDIA_BYTES = 200 * 1024 * 1024
export const MAX_UPDATE_BYTES = 16 * 1024 * 1024
export const MAX_STATE_VECTOR_BYTES = 1024 * 1024

export type IncomingMediaMetadata = {id: string; mime: string; name?: string}

export const toBinary = (value: unknown, maxBytes: number): Uint8Array | null => {
  let bytes: Uint8Array
  if (value instanceof Uint8Array) bytes = value
  else if (value instanceof ArrayBuffer) bytes = new Uint8Array(value)
  else if (ArrayBuffer.isView(value)) bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
  else return null
  return bytes.byteLength > 0 && bytes.byteLength <= maxBytes ? bytes : null
}

export const isMediaMetadata = (value: unknown): value is IncomingMediaMetadata => {
  if (!value || typeof value !== 'object') return false
  const metadata = value as Record<string, unknown>
  return (
    typeof metadata.id === 'string' &&
    /^[a-z0-9]{1,64}$/.test(metadata.id) &&
    typeof metadata.mime === 'string' &&
    metadata.mime.length > 0 &&
    metadata.mime.length <= 128 &&
    /^[\w.+-]+\/[\w.+-]+(?:;[\w=.+-]+)*$/.test(metadata.mime) &&
    (metadata.name === undefined || metadata.name === null ||
      (typeof metadata.name === 'string' && metadata.name.length <= 255 && !/[\u0000-\u001f\u007f]/.test(metadata.name)))
  )
}

export const isMediaId = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-z0-9]{1,64}$/.test(value)

export const isMediaRequest = (value: unknown): value is string[] =>
  Array.isArray(value) && value.length <= 200 && value.every(isMediaId)

export const isPresencePayload = (value: unknown): value is {
  status?: string; battery?: number; charging?: boolean; tz?: string; visible?: boolean
} => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const p = value as Record<string, unknown>
  return (
    (p.status === undefined || (typeof p.status === 'string' && p.status.length <= 40)) &&
    (p.battery === undefined || (typeof p.battery === 'number' && Number.isFinite(p.battery) && p.battery >= 0 && p.battery <= 100)) &&
    (p.charging === undefined || typeof p.charging === 'boolean') &&
    (p.tz === undefined || (typeof p.tz === 'string' && p.tz.length <= 64)) &&
    (p.visible === undefined || typeof p.visible === 'boolean')
  )
}

export const isCallSignalPayload = (value: unknown): value is Record<string, string | boolean | number> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const msg = value as Record<string, unknown>
  if (typeof msg.t !== 'string' || typeof msg.id !== 'string' || !/^[0-9a-z]{12}$/.test(msg.id)) return false
  const keys = Object.keys(msg)
  if (msg.t === 'ring') {
    return keys.every(k => k === 't' || k === 'id' || k === 'video') &&
      keys.length === 3 && typeof msg.video === 'boolean'
  }
  if (!['accept', 'decline', 'busy', 'cancel', 'end'].includes(msg.t)) return false
  return keys.length === 2 && keys.every(k => k === 't' || k === 'id')
}


export const isLocationFix = (value: unknown): value is {lat: number; lng: number; acc: number} => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const fix = value as Record<string, unknown>
  return (
    typeof fix.lat === 'number' && Number.isFinite(fix.lat) && fix.lat >= -90 && fix.lat <= 90 &&
    typeof fix.lng === 'number' && Number.isFinite(fix.lng) && fix.lng >= -180 && fix.lng <= 180 &&
    typeof fix.acc === 'number' && Number.isFinite(fix.acc) && fix.acc >= 0 && fix.acc <= 100_000
  )
}

export const isLocationPayload = (value: unknown): value is {
  lat: number; lng: number; acc: number; ts: number; sharing: boolean; label?: string
} => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const loc = value as Record<string, unknown>
  if (!isLocationFix(value)) return false
  return (
    typeof loc.ts === 'number' && Number.isFinite(loc.ts) && loc.ts > 0 && loc.ts <= Date.now() + 5 * 60_000 &&
    typeof loc.sharing === 'boolean' &&
    (loc.label === undefined || (typeof loc.label === 'string' && loc.label.length <= 80))
  )
}

/** Validate the first mutual-authentication challenge exchanged inside a private room. */
export const isPeerHandshakeHello = (value: unknown): value is {nonce: string; device: string} => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const hello = value as Record<string, unknown>
  return typeof hello.nonce === 'string' && /^[0-9a-f]{32}$/.test(hello.nonce) &&
    typeof hello.device === 'string' && /^[0-9a-z]{16}$/.test(hello.device)
}

/** HMAC-SHA256 proof must be exactly 32 bytes represented as lowercase hex. */
export const isPeerHandshakeProof = (value: unknown): value is {mac: string} => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const proof = value as Record<string, unknown>
  return typeof proof.mac === 'string' && /^[0-9a-f]{64}$/.test(proof.mac)
}
