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
  toBinary,
  P2P_RATE_LIMITS,
  P2PRateGuard,
  isP2POutboundPayload
} from '../src/lib/p2p-validation'

describe('P2P outbound payload validation', () => {
  it('accepts valid payloads for every outbound channel', () => {
    expect(isP2POutboundPayload('sv', new Uint8Array([1]))).toBe(true)
    expect(isP2POutboundPayload('up', new Uint8Array([1]))).toBe(true)
    expect(isP2POutboundPayload('media', {id: 'media123', mime: 'image/webp', name: null})).toBe(true)
    expect(isP2POutboundPayload('need', ['media123'])).toBe(true)
    expect(isP2POutboundPayload('typing', false)).toBe(true)
    expect(isP2POutboundPayload('presence', {battery: 80, visible: true})).toBe(true)
    expect(isP2POutboundPayload('call', {t: 'ring', id: 'call12345678', video: false})).toBe(true)
  })

  it('rejects malformed and cross-channel outbound payloads', () => {
    expect(isP2POutboundPayload('sv', 'binary')).toBe(false)
    expect(isP2POutboundPayload('up', new Uint8Array())).toBe(false)
    expect(isP2POutboundPayload('media', {id: '../bad', mime: 'image/png'})).toBe(false)
    expect(isP2POutboundPayload('need', ['same1', 'same1'])).toBe(false)
    expect(isP2POutboundPayload('typing', 1)).toBe(false)
    expect(isP2POutboundPayload('presence', {battery: Number.NaN})).toBe(false)
    expect(isP2POutboundPayload('call', {t: 'ring', id: 'call12345678'})).toBe(false)
  })
})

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
    expect(isMediaMetadata({id: 'a1b2c3d4', mime: 'image/webp', name: null})).toBe(true)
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
    expect(isMediaRequest(['abc123', 'abc123'])).toBe(false)
    expect(isMediaRequest(new Array(1))).toBe(false)
    expect(isMediaRequest(new Array(201).fill('valid123'))).toBe(false)
    expect(isMediaId('abc123')).toBe(true)
    expect(isMediaId('ABC123')).toBe(false)
  })

  it('validates presence fields and ranges', () => {
    expect(isPresencePayload({status: 'online', battery: 75, charging: false, visible: true})).toBe(true)
    expect(isPresencePayload({battery: 150})).toBe(false)
    expect(isPresencePayload({visible: 'yes'})).toBe(false)
    expect(isPresencePayload({status: 'online', unexpected: 'field'})).toBe(false)
    expect(isPresencePayload([])).toBe(false)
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
    expect(isLocationPayload({...valid, unexpected: true})).toBe(false)
    expect(isLocationPayload({...valid, label: 'bad\nlabel'})).toBe(false)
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
    expect(isPeerHandshakeHello({nonce: 'a'.repeat(32), device: '0123456789abcdef', role: 'admin'})).toBe(false)
    expect(isPeerHandshakeHello(null)).toBe(false)
    expect(isPeerHandshakeProof({mac: 'b'.repeat(63)})).toBe(false)
    expect(isPeerHandshakeProof({mac: 'z'.repeat(64)})).toBe(false)
    expect(isPeerHandshakeProof({mac: 'b'.repeat(64), algorithm: 'none'})).toBe(false)
    expect(isPeerHandshakeProof('b'.repeat(64))).toBe(false)
  })
})


describe('P2P media progress rate budget', () => {
  it('bounds progress callbacks independently from media payload transfers', () => {
    const guard = new P2PRateGuard()
    for (let i = 0; i < 120; i++) expect(guard.allow('media-progress')).toBe(true)
    expect(guard.allow('media-progress')).toBe(false)
    expect(guard.allow('media', 1)).toBe(true)
  })

  it('rejects invalid progress-budget byte and clock inputs', () => {
    const guard = new P2PRateGuard()
    expect(guard.allow('media-progress', 1)).toBe(false)
    expect(guard.allow('media-progress', 0, Number.NaN)).toBe(false)
  })
})

describe('P2P inbound traffic budgets',()=>{
  it('limits message counts per channel and resets after the window',()=>{
    const guard=new P2PRateGuard()
    for(let i=0;i<P2P_RATE_LIMITS.typing.maxMessages;i++) expect(guard.allow('typing',1,1000)).toBe(true)
    expect(guard.allow('typing',1,1000)).toBe(false)
    expect(guard.allow('typing',1,11_000)).toBe(true)
  })
  it('limits aggregate bytes and rejects an oversized individual message',()=>{
    const guard=new P2PRateGuard()
    expect(guard.allow('up',16*1024*1024,2000)).toBe(true)
    expect(guard.allow('up',16*1024*1024,2001)).toBe(true)
    expect(guard.allow('up',1,2002)).toBe(false)
    expect(guard.allow('up',P2P_RATE_LIMITS.up.maxBytes+1,20_000)).toBe(false)
  })
  it('keeps channel budgets independent and rejects invalid byte counts',()=>{
    const guard=new P2PRateGuard()
    for(let i=0;i<P2P_RATE_LIMITS.call.maxMessages;i++) expect(guard.allow('call',1,3000)).toBe(true)
    expect(guard.allow('call',1,3000)).toBe(false)
    expect(guard.allow('presence',1,3000)).toBe(true)
    expect(guard.allow('presence',-1,3000)).toBe(false)
    expect(guard.allow('presence',1.5,3000)).toBe(false)
  })
  it('fails closed when the clock moves backwards without resetting the budget',()=>{
    const guard=new P2PRateGuard()
    for(let i=0;i<P2P_RATE_LIMITS.typing.maxMessages;i++) expect(guard.allow('typing',1,10_000)).toBe(true)
    expect(guard.allow('typing',1,10_000)).toBe(false)
    expect(guard.allow('typing',1,9_000)).toBe(false)
    expect(guard.allow('typing',1,10_001)).toBe(false)
    expect(guard.allow('typing',1,20_000)).toBe(true)
  })
  it('rejects invalid clock values without consuming or resetting a budget',()=>{
    const guard=new P2PRateGuard()
    expect(guard.allow('typing',1,-1)).toBe(false)
    expect(guard.allow('typing',1,1.5)).toBe(false)
    expect(guard.allow('typing',1,Number.NaN)).toBe(false)
    expect(guard.allow('typing',1,Number.POSITIVE_INFINITY)).toBe(false)
    for(let i=0;i<P2P_RATE_LIMITS.typing.maxMessages;i++) expect(guard.allow('typing',1,1_000)).toBe(true)
    expect(guard.allow('typing',1,1_000)).toBe(false)
  })
  it('starts with a fresh budget for a new connection',()=>{
    const oldGuard=new P2PRateGuard()
    for(let i=0;i<P2P_RATE_LIMITS.call.maxMessages;i++) oldGuard.allow('call',1,4000)
    expect(oldGuard.allow('call',1,4000)).toBe(false)
    expect(new P2PRateGuard().allow('call',1,4000)).toBe(true)
  })
})
