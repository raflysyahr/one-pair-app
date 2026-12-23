import {fromB64, toB64, toHex} from './util'

const enc = new TextEncoder()
const subtle = crypto.subtle

export const sha256 = async (data: string | Uint8Array) =>
  new Uint8Array(await subtle.digest('SHA-256', typeof data === 'string' ? enc.encode(data) : (data as BufferSource)))

export const sha256Hex = async (data: string | Uint8Array) => toHex(await sha256(data))

/** HKDF-SHA256 → `len` bytes. */
export const hkdf = async (secret: Uint8Array, info: string, len = 32) => {
  if (!(secret instanceof Uint8Array) || secret.length === 0) throw new Error('Invalid HKDF input key material')
  if (typeof info !== 'string' || !info.length) throw new Error('Invalid HKDF context')
  if (!Number.isInteger(len) || len < 1 || len > 8160) throw new Error('Invalid HKDF output length')
  const key = await subtle.importKey('raw', secret as BufferSource, 'HKDF', false, ['deriveBits'])
  const bits = await subtle.deriveBits(
    {name: 'HKDF', hash: 'SHA-256', salt: enc.encode('onepair/v1'), info: enc.encode(info)},
    key,
    len * 8
  )
  return new Uint8Array(bits)
}

export const hkdfHex = async (secret: Uint8Array, info: string, len = 32) => toHex(await hkdf(secret, info, len))

// ---- ECDH (P-256) for pairing ----

export const newEcdh = () => subtle.generateKey({name: 'ECDH', namedCurve: 'P-256'}, false, ['deriveBits'])

export const exportPub = async (kp: CryptoKeyPair) => toB64(await subtle.exportKey('raw', kp.publicKey))

export const ecdhSecret = async (kp: CryptoKeyPair, peerPubB64: string) => {
  if (typeof peerPubB64 !== 'string' || peerPubB64.length !== 88 ||
      !/^[A-Za-z0-9+/]{87}=$/.test(peerPubB64)) throw new Error('Invalid ECDH public key encoding')
  const peerBytes = fromB64(peerPubB64)
  if (peerBytes.length !== 65 || peerBytes[0] !== 4 || toB64(peerBytes) !== peerPubB64) {
    throw new Error('Invalid ECDH public key')
  }
  const peer = await subtle.importKey('raw', peerBytes as BufferSource, {name: 'ECDH', namedCurve: 'P-256'}, false, [])
  return new Uint8Array(await subtle.deriveBits({name: 'ECDH', public: peer}, kp.privateKey, 256))
}

// ---- AES-GCM ----

const MAX_SEALED_BYTES = 64 * 1024 * 1024
const AES_GCM_IV_BYTES = 12
const AES_GCM_TAG_BYTES = 16

const assertAesKey = (raw: Uint8Array) => {
  if (!(raw instanceof Uint8Array) || ![16, 24, 32].includes(raw.byteLength)) {
    throw new Error('AES-GCM key must be 128, 192, or 256 bits')
  }
}

const aesKey = (raw: Uint8Array) => {
  assertAesKey(raw)
  return subtle.importKey('raw', raw as BufferSource, 'AES-GCM', false, ['encrypt', 'decrypt'])
}

const decodeSealed = (value: string) => {
  // Check the encoded size before decoding to avoid allocating attacker-controlled oversized buffers.
  const maxChars = Math.ceil(MAX_SEALED_BYTES / 3) * 4
  if (typeof value !== 'string' || value.length < 40 || value.length > maxChars ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) {
    throw new Error('Invalid encrypted payload')
  }
  let bytes: Uint8Array
  try {
    bytes = fromB64(value)
  } catch {
    throw new Error('Invalid encrypted payload')
  }
  if (bytes.byteLength < AES_GCM_IV_BYTES + AES_GCM_TAG_BYTES ||
      bytes.byteLength > MAX_SEALED_BYTES || toB64(bytes) !== value) {
    throw new Error('Invalid encrypted payload')
  }
  return bytes
}

export const seal = async (keyBytes: Uint8Array, plain: Uint8Array) => {
  if (!(plain instanceof Uint8Array) || plain.byteLength > MAX_SEALED_BYTES - AES_GCM_IV_BYTES - AES_GCM_TAG_BYTES) throw new Error('Invalid plaintext size')
  const iv = crypto.getRandomValues(new Uint8Array(AES_GCM_IV_BYTES))
  const ct = new Uint8Array(await subtle.encrypt({name: 'AES-GCM', iv, tagLength: 128}, await aesKey(keyBytes), plain as BufferSource))
  const out = new Uint8Array(AES_GCM_IV_BYTES + ct.length)
  out.set(iv)
  out.set(ct, AES_GCM_IV_BYTES)
  return toB64(out)
}

export const open = async (keyBytes: Uint8Array, sealedB64: string) => {
  const buf = decodeSealed(sealedB64)
  const pt = await subtle.decrypt(
    {name: 'AES-GCM', iv: buf.subarray(0, AES_GCM_IV_BYTES) as BufferSource, tagLength: 128},
    await aesKey(keyBytes),
    buf.subarray(AES_GCM_IV_BYTES) as BufferSource
  )
  return new Uint8Array(pt)
}

// ---- HMAC for peer admission handshake ----

export const hmacHex = async (keyBytes: Uint8Array, msg: string) => {
  if (!(keyBytes instanceof Uint8Array) || keyBytes.length === 0 || typeof msg !== 'string') {
    throw new Error('Invalid HMAC input')
  }
  const key = await subtle.importKey('raw', keyBytes as BufferSource, {name: 'HMAC', hash: 'SHA-256'}, false, ['sign'])
  return toHex(await subtle.sign('HMAC', key, enc.encode(msg)))
}

export const timingSafeEqual = (a: string, b: string) => {
  if (a.length !== b.length) return false
  let r = 0
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return r === 0
}

// ---- PIN hashing ----

export const pbkdf2Hex = async (pin: string, saltHex: string, iterations = 210_000) => {
  if (typeof pin !== 'string' || !pin.length || typeof saltHex !== 'string' || !saltHex.length ||
      !Number.isInteger(iterations) || iterations < 100_000 || iterations > 2_000_000) {
    throw new Error('Invalid PBKDF2 parameters')
  }
  const key = await subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveBits'])
  const bits = await subtle.deriveBits({name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(saltHex), iterations}, key, 256)
  return toHex(bits)
}

// ---- Short authentication string shown on both screens during pairing ----

const EMOJI = [
  '🐶', '🐱', '🦊', '🐼', '🐨', '🐯', '🦁', '🐸', '🐵', '🐧', '🐦', '🦄', '🐝', '🦋', '🐢', '🐙',
  '🌵', '🌻', '🍀', '🍄', '🌙', '⭐', '🔥', '🌈', '☂️', '❄️', '🍎', '🍋', '🍉', '🍒', '🥑', '🍩',
  '🎈', '🎁', '🎸', '🎧', '📷', '🔑', '⚓', '🚀', '⛵', '🚲', '🏀', '🎲', '🧩', '💎', '🔔', '📚',
  '🧸', '🪁', '🛸', '🗿', '🍕', '🧁', '🍿', '☕', '🌊', '⛰️', '🏝️', '🎃', '🕯️', '🪐', '🧭', '🎯'
]

/** Hash a canonical pairing transcript so key derivation and verification bind both device identities and ephemeral keys. */
export const pairingTranscriptHash = async (pubA: string, deviceA: string, pubB: string, deviceB: string) => {
  if (!deviceA || !deviceB || deviceA === deviceB) throw new Error('Invalid pairing identities')
  const transcript = [{device: deviceA, pub: pubA}, {device: deviceB, pub: pubB}]
    .sort((a, b) => a.device < b.device ? -1 : a.device > b.device ? 1 : 0)
  return sha256Hex(JSON.stringify({protocol: 'onepair-pairing-v1', devices: transcript}))
}

/** Eight emoji provide a 48-bit short authentication string bound to the full pairing transcript. */
export const fingerprintEmoji = async (pubA: string, pubB: string, deviceA: string, deviceB: string) => {
  const h = await sha256(await pairingTranscriptHash(pubA, deviceA, pubB, deviceB))
  return Array.from(h.subarray(0, 8), b => EMOJI[b & 63])
}
