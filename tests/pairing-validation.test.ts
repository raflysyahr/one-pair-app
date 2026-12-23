import {describe, expect, it} from 'vitest'
import {isPairingHello, isPairingPayload, isPairingPublicKey, isSealedWelcome} from '../src/lib/pairing-validation'

const publicKey = btoa(String.fromCharCode(4, ...new Uint8Array(64).fill(7)))
const secret = btoa(String.fromCharCode(...new Uint8Array(32).fill(9)))

describe('pairing message validation', () => {
  it('accepts a valid device hello with a P-256 public key', () => {
    expect(isPairingHello({device: '0123456789abcdef', name: 'Partner', emoji: '🙂', pub: publicKey})).toBe(true)
    expect(isPairingPublicKey(publicKey)).toBe(true)
  })

  it('rejects malformed device identity, profile fields, and public keys', () => {
    const valid = {device: '0123456789abcdef', name: 'Partner', emoji: '🙂', pub: publicKey}
    expect(isPairingHello({...valid, device: '../attacker'})).toBe(false)
    expect(isPairingHello({...valid, name: 'x'.repeat(81)})).toBe(false)
    expect(isPairingHello({...valid, emoji: ''})).toBe(false)
    expect(isPairingHello({...valid, pub: 'not-base64'})).toBe(false)
    expect(isPairingHello({...valid, pub: btoa('short')})).toBe(false)
    expect(isPairingHello({...valid, unexpected: true})).toBe(false)
    expect(isPairingHello(null)).toBe(false)
  })

  it('accepts only valid encrypted pairing payload fields', () => {
    expect(isPairingPayload({secret, mode: 'couple', since: '2024-02-29', hostDevice: '0123456789abcdef', guestDevice: 'fedcba9876543210'})).toBe(true)
    expect(isPairingPayload({secret, mode: 'friends', since: '', hostDevice: '0123456789abcdef', guestDevice: 'fedcba9876543210'})).toBe(true)
  })

  it('rejects invalid secrets, modes, and impossible dates', () => {
    const ids = {hostDevice: '0123456789abcdef', guestDevice: 'fedcba9876543210'}
    expect(isPairingPayload({secret: btoa('short'), mode: 'friends', since: '', ...ids})).toBe(false)
    expect(isPairingPayload({secret, mode: 'admin', since: '', ...ids})).toBe(false)
    expect(isPairingPayload({secret, mode: 'friends', since: '2023-02-29', ...ids})).toBe(false)
    expect(isPairingPayload({secret, mode: 'friends', since: 123, ...ids})).toBe(false)
    expect(isPairingPayload({secret, mode: 'friends', since: '', hostDevice: ids.hostDevice, guestDevice: ids.hostDevice})).toBe(false)
    expect(isPairingPayload({secret, mode: 'friends', since: '', ...ids, unexpected: true})).toBe(false)
    expect(isPairingPayload(null)).toBe(false)
  })

  it('bounds and validates the encrypted welcome envelope', () => {
    const envelope = btoa(String.fromCharCode(...new Uint8Array(64).fill(3)))
    expect(isSealedWelcome({sealed: envelope})).toBe(true)
    expect(isSealedWelcome({sealed: 'x'.repeat(5000)})).toBe(false)
    expect(isSealedWelcome({sealed: 'not-base64!!'})).toBe(false)
    expect(isSealedWelcome(null)).toBe(false)
  })
})
