import {describe, expect, it} from 'vitest'
import {decodeIdentityStorage, encodeIdentityStorage, IDENTITY_CIPHER_PREFIX} from '../src/lib/identity-storage'

const sample = {deviceId: 'device-123', pairs: [{id: 'pair-1', secret: 'shared-secret'}]}

describe('identity storage encryption envelope', () => {
  it('migrates legacy JSON on Android without changing its payload', async () => {
    const decoded = await decodeIdentityStorage<typeof sample>(JSON.stringify(sample), true, async () => {
      throw new Error('decrypt must not be called for legacy data')
    })
    expect(decoded).toEqual({value: sample, needsMigration: true})
  })

  it('decrypts a Keystore envelope and does not request migration again', async () => {
    const decoded = await decodeIdentityStorage<typeof sample>(
      IDENTITY_CIPHER_PREFIX + 'ciphertext',
      true,
      async value => value === 'ciphertext' ? JSON.stringify(sample) : ''
    )
    expect(decoded).toEqual({value: sample, needsMigration: false})
  })

  it('refuses to open an Android encrypted record without the native Keystore', async () => {
    await expect(decodeIdentityStorage(IDENTITY_CIPHER_PREFIX + 'ciphertext', false, async () => ''))
      .rejects.toThrow(/Android Keystore/)
  })

  it('keeps web storage local and JSON-compatible', async () => {
    const encoded = await encodeIdentityStorage(sample, false, async () => {
      throw new Error('web must not invoke Android encryption')
    })
    expect(JSON.parse(encoded)).toEqual(sample)
  })

  it('uses the secure prefix only after the native encryption succeeds', async () => {
    const encoded = await encodeIdentityStorage(sample, true, async plain => btoa(plain))
    expect(encoded.startsWith(IDENTITY_CIPHER_PREFIX)).toBe(true)
    expect(atob(encoded.slice(IDENTITY_CIPHER_PREFIX.length))).toBe(JSON.stringify(sample))
  })

  it('does not silently replace corrupted encrypted data', async () => {
    await expect(decodeIdentityStorage(IDENTITY_CIPHER_PREFIX + 'broken', true, async () => {
      throw new Error('Keystore authentication failed')
    })).rejects.toThrow('Keystore authentication failed')
  })
})
