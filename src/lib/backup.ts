import {hkdfHex, open, pbkdf2Hex, seal} from './crypto'
import {addPair, identity, removePair} from './identity'
import {saveBlob} from './media'
import {settings} from './settings'
import type {Space} from './space'
import {getSpace} from './spaces'
import {fromB64, fromHex, todayKey, toB64} from './util'
import {isValidYjsUpdate, MAX_BACKUP_DOCUMENT_BYTES, MAX_BACKUP_FILE_BYTES, validateBackupEnvelope, validateBackupPayload} from './backup-validation'

/** Password-encrypted backup of one pair (secret + shared document). Media re-syncs from the partner. */
export const exportBackup = async (space: Space, pass: string) => {
  if (pass.length < 6) throw new Error('Backup password must contain at least 6 characters')
  const salt = toB64(crypto.getRandomValues(new Uint8Array(16)))
  const key = fromHex(await pbkdf2Hex(pass, salt))
  const update = space.exportUpdate()
  if (update.byteLength > MAX_BACKUP_DOCUMENT_BYTES) throw new Error('Backup document is too large to export')
  const payloadData = {pair: space.pair, profile: identity.get().profile, deviceId: identity.get().deviceId, doc: toB64(update)}
  if (!validateBackupPayload(payloadData)) throw new Error('Current pair data cannot be exported safely')
  const payload = JSON.stringify(payloadData)
  const data = await seal(key, new TextEncoder().encode(payload))
  const blob = new Blob([JSON.stringify({app: 'onepair', v: 1, salt, data})], {type: 'application/json'})
  if (blob.size > MAX_BACKUP_FILE_BYTES) throw new Error('Backup is too large to export')
  return saveBlob(blob, `onepair-backup-${todayKey()}.json`)
}

export const importBackup = async (file: File, pass: string) => {
  if (pass.length < 6) throw new Error('Backup password must contain at least 6 characters')
  if (!file || file.size <= 0 || file.size > MAX_BACKUP_FILE_BYTES) throw new Error('Backup file size is invalid')

  const raw = JSON.parse(await file.text()) as unknown
  const envelope = validateBackupEnvelope(raw)
  if (!envelope) throw new Error('Invalid or unsupported OnePair backup')
  const key = fromHex(await pbkdf2Hex(pass, (raw as {salt: string}).salt))
  const plaintext = await open(key, envelope.data)
  if (!plaintext.length || plaintext.length > MAX_BACKUP_FILE_BYTES) throw new Error('Decrypted backup is too large')
  const decoded = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(plaintext)) as unknown
  const payload = validateBackupPayload(decoded)
  if (!payload) throw new Error('Backup payload is invalid')

  // Verify the pair secret and document independently before touching live app state.
  if ((await hkdfHex(fromB64(payload.pair.secret), 'id', 16)) !== payload.pair.id) throw new Error('Backup corrupted')
  if (!isValidYjsUpdate(payload.doc)) throw new Error('Backup document is invalid')

  const existing = identity.get().pairs.find(p => p.id === payload.pair.id)
  if (existing && (existing.secret !== payload.pair.secret || existing.peerDevice !== payload.pair.peerDevice)) {
    throw new Error('This backup conflicts with an existing pair')
  }

  const fresh = identity.get().pairs.length === 0
  const wasKnown = !!existing
  try {
    // The temporary Y.Doc validation above ensures malformed updates are rejected before this commit phase.
    addPair(payload.pair)
    const space = getSpace(payload.pair.id)
    if (!space) throw new Error('Could not initialize the restored pair')
    await space.ready
    space.importUpdate(payload.doc)

    // Identity and active-pair metadata are changed only after the shared document is restored.
    if (fresh && payload.deviceId) {
      identity.set({deviceId: payload.deviceId, ...(payload.profile ? {profile: payload.profile, onboarded: true} : {})})
    }
    settings.set({activePairId: payload.pair.id})
    if (fresh) space.reconnect()
  } catch (error) {
    if (!wasKnown) removePair(payload.pair.id)
    throw error
  }
}
