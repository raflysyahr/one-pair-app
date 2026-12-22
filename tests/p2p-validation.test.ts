import {describe, expect, it} from 'vitest'
import {
  isMediaMetadata,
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
    expect(isMediaMetadata(null)).toBe(false)
  })
})
