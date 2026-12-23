import {describe, expect, it} from 'vitest'
import {ecdhSecret, hkdf, newEcdh, open, seal} from '../src/lib/crypto'
import {toB64} from '../src/lib/util'

describe('cryptographic input and envelope validation', () => {
  it('round-trips AES-GCM ciphertext with the existing IV+ciphertext format', async () => {
    const key = crypto.getRandomValues(new Uint8Array(32))
    const plaintext = new TextEncoder().encode('OnePair authenticated payload')
    const sealed = await seal(key, plaintext)
    await expect(open(key, sealed)).resolves.toEqual(plaintext)
  })

  it('rejects malformed, non-canonical, truncated and oversized AES-GCM envelopes', async () => {
    const key = crypto.getRandomValues(new Uint8Array(32))
    for (const value of ['', '!!!!', 'AA==', 'A'.repeat(90_000_000)]) {
      await expect(open(key, value)).rejects.toThrow('Invalid encrypted payload')
    }
    const truncated = toB64(new Uint8Array(27))
    await expect(open(key, truncated)).rejects.toThrow('Invalid encrypted payload')
  })

  it('rejects ciphertext tampering and wrong keys', async () => {
    const key = crypto.getRandomValues(new Uint8Array(32))
    const otherKey = crypto.getRandomValues(new Uint8Array(32))
    const sealed = await seal(key, new TextEncoder().encode('secret'))
    const bytes = Uint8Array.from(atob(sealed), c => c.charCodeAt(0))
    bytes[bytes.length - 1] ^= 1
    await expect(open(key, toB64(bytes))).rejects.toThrow()
    await expect(open(otherKey, sealed)).rejects.toThrow()
  })

  it('rejects invalid AES key lengths', async () => {
    await expect(seal(new Uint8Array(15), new Uint8Array([1]))).rejects.toThrow('AES-GCM key')
    await expect(open(new Uint8Array(33), toB64(new Uint8Array(28)))).rejects.toThrow('AES-GCM key')
  })

  it('rejects invalid HKDF parameters', async () => {
    await expect(hkdf(new Uint8Array(0), 'test')).rejects.toThrow('HKDF')
    await expect(hkdf(new Uint8Array(32), '', 32)).rejects.toThrow('HKDF')
    await expect(hkdf(new Uint8Array(32), 'test', 8161)).rejects.toThrow('HKDF')
  })

  it('rejects malformed ECDH public-key encodings', async () => {
    const kp = await newEcdh()
    await expect(ecdhSecret(kp, 'not-base64')).rejects.toThrow('ECDH')
    await expect(ecdhSecret(kp, toB64(new Uint8Array(65)))).rejects.toThrow('ECDH')
  })

  it('derives the same ECDH secret for both participants', async () => {
    const a = await newEcdh()
    const b = await newEcdh()
    const [ap, bp] = await Promise.all([
      crypto.subtle.exportKey('raw', a.publicKey),
      crypto.subtle.exportKey('raw', b.publicKey)
    ])
    await expect(ecdhSecret(a, toB64(new Uint8Array(bp)))).resolves.toEqual(await ecdhSecret(b, toB64(new Uint8Array(ap))))
  })
})
