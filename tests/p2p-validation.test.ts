import {describe, expect, it} from 'vitest'
import {
  isMediaMetadata,
  isPeerHandshakeHello,
  isPeerHandshakeProof,
  isMediaId,
  isMediaRequest,
  isPresencePayload,
  isCallSignalPayload,
  isLocationPayload,
  isLocationFix,
  MAX_MEDIA_BYTES,
  MAX_STATE_VECTOR_BYTES,
  MAX_UPDATE_BYTES,
  toBinary
} from '../src/lib/p2p-validation'

describe('P2P inbound payload validation', () => {
  it('accepts supported binary payloads within their byte limit', () => {
    expect(toBinary(new Uint8Array([1, 2]), 2)).toEqual(new Uint8Array([1, 2]))
    expect(toBinary(new Uint8Array([1, 2]).buffer, 2)).toEqual(new Uint8Array([1, 2]))
  })

  it('rejects unsupported, empty, and oversized binary payloads', () => {
    expect(toBinary('not binary', 10)).toBeNull()
    expect(toBinary(new Uint8Array(), 10)).toBeNull()
    expect(toBinary(new Uint8Array(11), 10)).toBeNull()
  })

  it('defines explicit limits for media, Yjs updates, and state vectors', () => {
    expect(MAX_MEDIA_BYTES).toBe(200 * 1024 * 1024)
    expect(MAX_UPDATE_BYTES).toBe(16 * 1024 * 1024)
    expect(MAX_STATE_VECTOR_BYTES).toBe(1024 * 1024)
  })

  it('accepts generated media metadata', () => {
    expect(isMediaMetadata({id: 'a1b2c3d4', mime: 'image/webp'})).toBe(true)
    expect(isMediaMetadata({id: 'a1b2c3d4', mime: 'audio/webm;codecs=opus', name: 'voice.webm'})).toBe(true)
  })

  it('rejects malformed ids, mime types, and oversized names', () => {
    expect(isMediaMetadata({id: '../other', mime: 'image/png'})).toBe(false)
    expect(isMediaMetadata({id: 'valid123', mime: 'text/html<script>'})).toBe(false)
    expect(isMediaMetadata({id: 'valid123', mime: 'image/png', name: 'x'.repeat(256)})).toBe(false)
    expect(isMediaMetadata({id: 'valid123', mime: 'image/png', name: 'bad\nname.png'})).toBe(false)
    expect(isMediaMetadata(null)).toBe(false)
  })
})

describe('P2P control message validation', () => {
  it('accepts only bounded media request lists with valid ids', () => {
    expect(isMediaRequest(['abc123', 'def456'])).toBe(true)
    expect(isMediaRequest(['../other'])).toBe(false)
    expect(isMediaRequest(new Array(201).fill('valid123'))).toBe(false)
    expect(isMediaId('abc123')).toBe(true)
    expect(isMediaId('ABC123')).toBe(false)
  })

  it('validates presence fields and ranges', () => {
    expect(isPresencePayload({status: 'online', battery: 75, charging: false, visible: true})).toBe(true)
    expect(isPresencePayload({battery: 150})).toBe(false)
    expect(isPresencePayload({visible: 'yes'})).toBe(false)
    expect(isPresencePayload(null)).toBe(false)
  })

  it('accepts known call signals and rejects malformed signals', () => {
    expect(isCallSignalPayload({t: 'ring', id: 'call12345678', video: true})).toBe(true)
    expect(isCallSignalPayload({t: 'accept', id: 'call12345678'})).toBe(true)
    expect(isCallSignalPayload({t: 'admin', id: 'call123'})).toBe(false)
    expect(isCallSignalPayload({t: 'ring', id: '' , video: true})).toBe(false)
    expect(isCallSignalPayload({t: 'ring', id: 'call12345678'})).toBe(false)
    expect(isCallSignalPayload({t: 'accept', id: 'call12345678', video: true})).toBe(false)
    expect(isCallSignalPayload({t: 'end', id: 'call12345678', admin: true})).toBe(false)
    expect(isCallSignalPayload({t: 'ring', id: 'call12345678', video: true, extra: 'x'})).toBe(false)
    expect(isCallSignalPayload(null)).toBe(false)
  })
})


describe('location payload validation', () => {
  it('validates raw GPS fixes before they are stored or sent', () => {
    expect(isLocationFix({lat: -6.2, lng: 106.8, acc: 15})).toBe(true)
    expect(isLocationFix({lat: 91, lng: 106.8, acc: 15})).toBe(false)
    expect(isLocationFix({lat: -6.2, lng: 106.8, acc: Number.NaN})).toBe(false)
    expect(isLocationFix(null)).toBe(false)
  })

  it('accepts valid geographic coordinates and metadata', () => {
    expect(isLocationPayload({lat: -6.2, lng: 106.8, acc: 15, ts: 1_700_000_000_000, sharing: true, label: 'Home'})).toBe(true)
  })

  it('rejects out-of-range coordinates and invalid accuracy', () => {
    const valid = {lat: -6.2, lng: 106.8, acc: 15, ts: 1_700_000_000_000, sharing: true}
    expect(isLocationPayload({...valid, lat: 91})).toBe(false)
    expect(isLocationPayload({...valid, lng: 181})).toBe(false)
    expect(isLocationPayload({...valid, lat: Number.NaN})).toBe(false)
    expect(isLocationPayload({...valid, acc: -1})).toBe(false)
    expect(isLocationPayload({...valid, acc: 100_001})).toBe(false)
  })

  it('rejects malformed timestamps, sharing flags, labels, and non-objects', () => {
    const valid = {lat: -6.2, lng: 106.8, acc: 15, ts: 1_700_000_000_000, sharing: true}
    expect(isLocationPayload({...valid, ts: Number.POSITIVE_INFINITY})).toBe(false)
    expect(isLocationPayload({...valid, ts: Date.now() + 6 * 60_000})).toBe(false)
    expect(isLocationPayload({...valid, sharing: 'yes'})).toBe(false)
    expect(isLocationPayload({...valid, label: 'x'.repeat(81)})).toBe(false)
    expect(isLocationPayload(null)).toBe(false)
  })
})


describe('peer admission handshake validation', () => {
  it('accepts correctly sized nonce/device challenges and HMAC proofs', () => {
    expect(isPeerHandshakeHello({nonce: 'a'.repeat(32), device: '0123456789abcdef'})).toBe(true)
    expect(isPeerHandshakeProof({mac: 'b'.repeat(64)})).toBe(true)
  })

  it('rejects malformed, truncated, or oversized handshake fields', () => {
    expect(isPeerHandshakeHello({nonce: 'a'.repeat(31), device: '0123456789abcdef'})).toBe(false)
    expect(isPeerHandshakeHello({nonce: 'g'.repeat(32), device: '0123456789abcdef'})).toBe(false)
    expect(isPeerHandshakeHello({nonce: 'a'.repeat(32), device: 'attacker'})).toBe(false)
    expect(isPeerHandshakeHello(null)).toBe(false)
    expect(isPeerHandshakeProof({mac: 'b'.repeat(63)})).toBe(false)
    expect(isPeerHandshakeProof({mac: 'z'.repeat(64)})).toBe(false)
    expect(isPeerHandshakeProof('b'.repeat(64))).toBe(false)
  })
})
