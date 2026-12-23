import {describe, expect, it} from 'vitest'
import {
  decodeBackupBase64,
  isValidYjsStateVector,
  isValidYjsUpdate,
  MAX_BACKUP_DOCUMENT_BYTES,
  MAX_BACKUP_FILE_BYTES,
  validateBackupEnvelope,
  validateBackupPayload
} from '../src/lib/backup-validation'

const b64 = (bytes: Uint8Array) => {
  let binary = ''
  bytes.forEach(byte => { binary += String.fromCharCode(byte) })
  return btoa(binary)
}
const secret = b64(new Uint8Array(32))
const payload = (): {pair: {id: string; secret: string; peerDevice: string; peerName: string; createdAt: number}; profile: {name: string; emoji: string; avatar?: string}; deviceId: string; doc: string} => ({
  pair: {id: 'a'.repeat(32), secret, peerDevice: 'b'.repeat(16), peerName: 'Partner', createdAt: 1},
  profile: {name: 'Me', emoji: '🙂'},
  deviceId: 'c'.repeat(16),
  doc: b64(new Uint8Array([1, 2, 3]))
})

describe('backup format validation', () => {
  it('accepts canonical base64 within byte bounds', () => {
    expect(decodeBackupBase64(b64(new Uint8Array([1, 2, 3])), 3, 3)).toEqual(new Uint8Array([1, 2, 3]))
  })

  it('rejects malformed, non-canonical, empty and oversized base64', () => {
    expect(decodeBackupBase64('%%%=', 1, 10)).toBeNull()
    expect(decodeBackupBase64('AQI=', 3, 10)).toBeNull()
    expect(decodeBackupBase64('AQI=', 1, 1)).toBeNull()
    expect(decodeBackupBase64('', 0, 10)).toBeNull()
    expect(decodeBackupBase64(b64(new Uint8Array([1, 2, 3])), 1, 2)).toBeNull()
  })

  it('enforces the backup envelope app id, version, salt and authenticated payload bounds', () => {
    const valid = {app: 'onepair', v: 1, salt: b64(new Uint8Array(16)), data: b64(new Uint8Array(28))}
    expect(validateBackupEnvelope(valid)).not.toBeNull()
    expect(validateBackupEnvelope({...valid, app: 'other'})).toBeNull()
    expect(validateBackupEnvelope({...valid, v: 2})).toBeNull()
    expect(validateBackupEnvelope({...valid, salt: 'AA=='})).toBeNull()
    expect(validateBackupEnvelope({...valid, data: 'AQI='})).toBeNull()
  })

  it('accepts a structurally valid restore payload', () => {
    const result = validateBackupPayload(payload())
    expect(result?.pair.peerDevice).toBe('b'.repeat(16))
    expect(result?.doc).toEqual(new Uint8Array([1, 2, 3]))
  })

  it('rejects invalid pair identity, secret length, device id and timestamps', () => {
    const invalidId = payload()
    invalidId.pair.id = 'not-an-id'
    expect(validateBackupPayload(invalidId)).toBeNull()

    const invalidSecret = payload()
    invalidSecret.pair.secret = 'short'
    expect(validateBackupPayload(invalidSecret)).toBeNull()

    const invalidDevice = payload()
    invalidDevice.deviceId = 'bad'
    expect(validateBackupPayload(invalidDevice)).toBeNull()

    const invalidTime = payload()
    invalidTime.pair.createdAt = Number.NaN
    expect(validateBackupPayload(invalidTime)).toBeNull()
  })

  it('rejects oversized names, malformed profile and invalid avatar data URLs', () => {
    const longName = payload()
    longName.pair.peerName = 'x'.repeat(81)
    expect(validateBackupPayload(longName)).toBeNull()

    const badProfile = payload()
    badProfile.profile.emoji = ''
    expect(validateBackupPayload(badProfile)).toBeNull()

    const badAvatar = payload()
    badAvatar.profile.avatar = 'javascript:alert(1)'
    expect(validateBackupPayload(badAvatar)).toBeNull()
  })

  it('validates Yjs updates in isolation and rejects malformed, empty, or oversized updates', async () => {
    const Y = await import('yjs')
    const source = new Y.Doc()
    source.getText('content').insert(0, 'restorable')
    const update = Y.encodeStateAsUpdate(source)
    expect(isValidYjsUpdate(update)).toBe(true)
    expect(isValidYjsUpdate(new Uint8Array([1, 2, 3]))).toBe(false)
    expect(isValidYjsUpdate(new Uint8Array())).toBe(false)
    expect(isValidYjsUpdate(update, update.byteLength - 1)).toBe(false)
    source.destroy()
    expect(MAX_BACKUP_FILE_BYTES).toBe(64 * 1024 * 1024)
    expect(MAX_BACKUP_DOCUMENT_BYTES).toBe(48 * 1024 * 1024)
  })

  it('validates state vectors and rejects malformed or oversized vectors', async () => {
    const Y = await import('yjs')
    const doc = new Y.Doc()
    doc.getText('content').insert(0, 'state')
    const vector = Y.encodeStateVector(doc)
    expect(isValidYjsStateVector(vector)).toBe(true)
    expect(isValidYjsStateVector(new Uint8Array([1, 2, 3]))).toBe(false)
    expect(isValidYjsStateVector(new Uint8Array())).toBe(false)
    expect(isValidYjsStateVector(new Uint8Array(1024 * 1024 + 1))).toBe(false)
    doc.destroy()
  })
})
