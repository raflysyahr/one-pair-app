export const MAX_MEDIA_BYTES = 200 * 1024 * 1024
export const MAX_UPDATE_BYTES = 16 * 1024 * 1024
export const MAX_STATE_VECTOR_BYTES = 1024 * 1024

export type IncomingMediaMetadata = {id: string; mime: string; name?: string | null}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

const hasOnlyKeys = (value: Record<string, unknown>, allowed: readonly string[]) =>
  Object.keys(value).every(key => allowed.includes(key))

export const toBinary = (value: unknown, maxBytes: number): Uint8Array | null => {
  let bytes: Uint8Array
  if (value instanceof Uint8Array) bytes = value
  else if (value instanceof ArrayBuffer) bytes = new Uint8Array(value)
  else if (ArrayBuffer.isView(value)) bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
  else return null
  return bytes.byteLength > 0 && bytes.byteLength <= maxBytes ? bytes : null
}

export const isMediaMetadata = (value: unknown): value is IncomingMediaMetadata => {
  if (!isRecord(value) || !hasOnlyKeys(value, ['id', 'mime', 'name'])) return false
  const metadata = value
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
  Array.isArray(value) && value.length <= 200 && Array.from(value.keys()).every(index => Object.prototype.hasOwnProperty.call(value, index) && isMediaId(value[index])) && new Set(value).size === value.length

export const isPresencePayload = (value: unknown): value is {
  status?: string; battery?: number; charging?: boolean; tz?: string; visible?: boolean
} => {
  if (!isRecord(value) || !hasOnlyKeys(value, ['status', 'battery', 'charging', 'tz', 'visible'])) return false
  const p = value
  return (
    (p.status === undefined || (typeof p.status === 'string' && p.status.length <= 40)) &&
    (p.battery === undefined || (typeof p.battery === 'number' && Number.isFinite(p.battery) && p.battery >= 0 && p.battery <= 100)) &&
    (p.charging === undefined || typeof p.charging === 'boolean') &&
    (p.tz === undefined || (typeof p.tz === 'string' && p.tz.length <= 64)) &&
    (p.visible === undefined || typeof p.visible === 'boolean')
  )
}

export const isCallSignalPayload = (value: unknown): value is Record<string, string | boolean | number> => {
  if (!isRecord(value)) return false
  const msg = value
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
  if (!isRecord(value) || !hasOnlyKeys(value, ['lat', 'lng', 'acc'])) return false
  const fix = value
  return (
    typeof fix.lat === 'number' && Number.isFinite(fix.lat) && fix.lat >= -90 && fix.lat <= 90 &&
    typeof fix.lng === 'number' && Number.isFinite(fix.lng) && fix.lng >= -180 && fix.lng <= 180 &&
    typeof fix.acc === 'number' && Number.isFinite(fix.acc) && fix.acc >= 0 && fix.acc <= 100_000
  )
}

export const isLocationPayload = (value: unknown): value is {
  lat: number; lng: number; acc: number; ts: number; sharing: boolean; label?: string
} => {
  if (!isRecord(value) || !hasOnlyKeys(value, ['lat', 'lng', 'acc', 'ts', 'sharing', 'label'])) return false
  const loc = value
  if (!isLocationFix({lat: loc.lat, lng: loc.lng, acc: loc.acc})) return false
  return (
    typeof loc.ts === 'number' && Number.isFinite(loc.ts) && loc.ts > 0 && loc.ts <= Date.now() + 5 * 60_000 &&
    typeof loc.sharing === 'boolean' &&
    (loc.label === undefined || (typeof loc.label === 'string' && loc.label.length <= 80 && !/[\u0000-\u001f\u007f]/.test(loc.label)))
  )
}

/** Validate the first mutual-authentication challenge exchanged inside a private room. */
export const isPeerHandshakeHello = (value: unknown): value is {nonce: string; device: string} => {
  if (!isRecord(value) || !hasOnlyKeys(value, ['nonce', 'device'])) return false
  const hello = value
  return typeof hello.nonce === 'string' && /^[0-9a-f]{32}$/.test(hello.nonce) &&
    typeof hello.device === 'string' && /^[0-9a-z]{16}$/.test(hello.device)
}

/** HMAC-SHA256 proof must be exactly 32 bytes represented as lowercase hex. */
export const isPeerHandshakeProof = (value: unknown): value is {mac: string} => {
  if (!isRecord(value) || !hasOnlyKeys(value, ['mac'])) return false
  const proof = value
  return typeof proof.mac === 'string' && /^[0-9a-f]{64}$/.test(proof.mac)
}


export type P2PChannel = 'sv' | 'up' | 'media' | 'media-progress' | 'need' | 'typing' | 'presence' | 'call'

/** Validate data before it is handed to a P2P send action. */
export const isP2POutboundPayload = (channel: P2PChannel, value: unknown): boolean => {
  switch (channel) {
    case 'sv': return toBinary(value, MAX_STATE_VECTOR_BYTES) !== null
    case 'up': return toBinary(value, MAX_UPDATE_BYTES) !== null
    case 'media': return isMediaMetadata(value)
    case 'need': return isMediaRequest(value)
    case 'typing': return typeof value === 'boolean'
    case 'presence': return isPresencePayload(value)
    case 'call': return isCallSignalPayload(value)
    default: return false
  }
}
type RateLimit = {windowMs:number; maxMessages:number; maxBytes:number}

/** Per-connection inbound budgets; the connection itself is authenticated by the P2P handshake. */
export const P2P_RATE_LIMITS: Record<P2PChannel, RateLimit> = {
  sv:{windowMs:10_000,maxMessages:20,maxBytes:MAX_STATE_VECTOR_BYTES*4},
  up:{windowMs:10_000,maxMessages:120,maxBytes:32*1024*1024},
  media:{windowMs:60_000,maxMessages:8,maxBytes:400*1024*1024},
  // Progress callbacks are cheap but can otherwise fill the bounded transfer registry.
  'media-progress':{windowMs:10_000,maxMessages:120,maxBytes:0},
  need:{windowMs:10_000,maxMessages:20,maxBytes:64*1024},
  typing:{windowMs:10_000,maxMessages:30,maxBytes:1024},
  presence:{windowMs:10_000,maxMessages:20,maxBytes:8*1024},
  call:{windowMs:10_000,maxMessages:20,maxBytes:8*1024}
}

/** Fixed-window limiter scoped to one Space connection; reconnect creates a fresh budget. */
export class P2PRateGuard {
  private windows = new Map<P2PChannel,{startedAt:number;messages:number;bytes:number}>()

  allow(channel:P2PChannel,bytes=0,now=Date.now()):boolean {
    const limit=P2P_RATE_LIMITS[channel]
    if (!limit || !Number.isSafeInteger(bytes) || bytes<0 || bytes>limit.maxBytes || !Number.isSafeInteger(now) || now<0) return false
    let window=this.windows.get(channel)
    // A wall-clock rollback must never grant a fresh budget. Fail closed until
    // the clock reaches the original window's expiry.
    if (window && now<window.startedAt) return false
    if (!window || now-window.startedAt>=limit.windowMs) {
      window={startedAt:now,messages:0,bytes:0}
      this.windows.set(channel,window)
    }
    if (window.messages>=limit.maxMessages || window.bytes+bytes>limit.maxBytes) return false
    window.messages++
    window.bytes+=bytes
    return true
  }
}
