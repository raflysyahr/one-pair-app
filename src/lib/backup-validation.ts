import * as Y from 'yjs'
import * as encoding from 'lib0/encoding'
import type {PairRecord, Profile} from './identity'

export const MAX_BACKUP_FILE_BYTES = 64 * 1024 * 1024
export const MAX_BACKUP_DOCUMENT_BYTES = 48 * 1024 * 1024
export const MAX_BACKUP_AVATAR_CHARS = 2 * 1024 * 1024

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

export const decodeBackupBase64 = (value: unknown, minBytes: number, maxBytes: number): Uint8Array | null => {
  if (typeof value !== 'string' || !value || value.length > Math.ceil(maxBytes / 3) * 4 + 4) return null
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) return null
  try {
    const binary = atob(value)
    if (binary.length < minBytes || binary.length > maxBytes) return null
    const bytes = Uint8Array.from(binary, c => c.charCodeAt(0))
    // Reject non-canonical encodings so parsing is unambiguous.
    let normalized = ''
    for (let i = 0; i < bytes.length; i += 0x8000) normalized += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    return btoa(normalized) === value ? bytes : null
  } catch {
    return null
  }
}

export type ValidatedBackupEnvelope = {salt: Uint8Array; data: string}
export const validateBackupEnvelope = (value: unknown): ValidatedBackupEnvelope | null => {
  if (!isRecord(value) || value.app !== 'onepair' || value.v !== 1) return null
  const salt = decodeBackupBase64(value.salt, 16, 16)
  const data = decodeBackupBase64(value.data, 28, MAX_BACKUP_FILE_BYTES)
  return salt && data ? {salt, data: value.data as string} : null
}

export type ValidatedBackupPayload = {
  pair: PairRecord
  profile?: Profile
  deviceId?: string
  doc: Uint8Array
}

export const validateBackupPayload = (value: unknown): ValidatedBackupPayload | null => {
  if (!isRecord(value) || !isRecord(value.pair)) return null
  const p = value.pair
  if (typeof p.id !== 'string' || !/^[0-9a-f]{32}$/.test(p.id) ||
      typeof p.secret !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(p.secret) ||
      typeof p.peerDevice !== 'string' || !/^[0-9a-z]{16}$/.test(p.peerDevice) ||
      typeof p.peerName !== 'string' || p.peerName.length > 80 ||
      typeof p.createdAt !== 'number' || !Number.isFinite(p.createdAt) || p.createdAt <= 0) return null

  const secret = decodeBackupBase64(p.secret, 32, 32)
  const doc = decodeBackupBase64(value.doc, 1, MAX_BACKUP_DOCUMENT_BYTES)
  if (!secret || !doc) return null

  let profile: Profile | undefined
  if (value.profile !== undefined) {
    if (!isRecord(value.profile) || typeof value.profile.name !== 'string' || value.profile.name.length > 32 ||
        typeof value.profile.emoji !== 'string' || !value.profile.emoji || value.profile.emoji.length > 16 ||
        (value.profile.avatar !== undefined &&
          (typeof value.profile.avatar !== 'string' || value.profile.avatar.length > MAX_BACKUP_AVATAR_CHARS ||
            !/^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+=*$/.test(value.profile.avatar)))) return null
    profile = {name: value.profile.name, emoji: value.profile.emoji,
      ...(typeof value.profile.avatar === 'string' ? {avatar: value.profile.avatar} : {})}
  }

  if (value.deviceId !== undefined &&
      (typeof value.deviceId !== 'string' || !/^[0-9a-z]{16}$/.test(value.deviceId))) return null

  return {
    pair: p as unknown as PairRecord,
    ...(profile ? {profile} : {}),
    ...(typeof value.deviceId === 'string' ? {deviceId: value.deviceId} : {}),
    doc
  }
}

export const MAX_YJS_STRUCTS = 100_000
export const MAX_YJS_DELETE_RANGES = 100_000
export const MAX_YJS_STATE_VECTOR_CLIENTS = 4_096

/**
 * Decode and apply an update to an isolated document before it can reach live
 * state. Structural limits cap the number of operations represented by a
 * small-but-pathological update, not just its byte length.
 */
export const isValidYjsUpdate = (update: Uint8Array, maxBytes = MAX_BACKUP_DOCUMENT_BYTES): boolean => {
  if (!(update instanceof Uint8Array) || update.byteLength === 0 || update.byteLength > maxBytes) return false
  const doc = new Y.Doc()
  try {
    const decoded = Y.decodeUpdate(update)
    if (decoded.structs.length > MAX_YJS_STRUCTS) return false

    let deleteRanges = 0
    for (const ranges of decoded.ds.clients.values()) {
      deleteRanges += ranges.length
      if (deleteRanges > MAX_YJS_DELETE_RANGES) return false
    }

    Y.applyUpdate(doc, update)
    return true
  } catch {
    return false
  } finally {
    doc.destroy()
  }
}

/** Reject malformed or excessively fragmented state vectors before responding with document data. */
export const isValidYjsStateVector = (stateVector: Uint8Array): boolean => {
  if (!(stateVector instanceof Uint8Array) || stateVector.byteLength === 0 || stateVector.byteLength > 1024 * 1024) return false
  try {
    const decoded = Y.decodeStateVector(stateVector)
    if (decoded.size > MAX_YJS_STATE_VECTOR_CLIENTS) return false
    for (const clock of decoded.values()) {
      if (!Number.isSafeInteger(clock) || clock < 0) return false
    }

    // Yjs accepts some valid prefixes while ignoring trailing bytes. Require
    // a canonical round-trip so hidden/trailing data and duplicate client IDs
    // cannot pass validation.
    const encoder = encoding.createEncoder()
    encoding.writeVarUint(encoder, decoded.size)
    for (const [client, clock] of decoded.entries()) {
      encoding.writeVarUint(encoder, client)
      encoding.writeVarUint(encoder, clock)
    }
    const canonical = encoding.toUint8Array(encoder)
    if (canonical.byteLength !== stateVector.byteLength) return false
    for (let i = 0; i < canonical.byteLength; i++) {
      if (canonical[i] !== stateVector[i]) return false
    }
    return true
  } catch {
    return false
  }
}
