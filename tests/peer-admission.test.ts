import {describe, expect, it} from 'vitest'
import {PeerAdmission} from '../src/lib/peer-admission'

describe('single-peer admission', () => {
  it('allows only one pending handshake at a time', () => {
    const admission = new PeerAdmission()
    expect(admission.begin('peer-a')).toBe(true)
    expect(admission.begin('peer-b')).toBe(false)
    expect(admission.isActive('peer-a')).toBe(false)
  })

  it('activates only the peer that owns the pending handshake', () => {
    const admission = new PeerAdmission()
    expect(admission.begin('peer-a')).toBe(true)
    expect(admission.complete('peer-b')).toBe(false)
    expect(admission.complete('peer-a')).toBe(true)
    expect(admission.isActive('peer-a')).toBe(true)
    expect(admission.isActive('peer-b')).toBe(false)
  })

  it('releases a failed or departed peer so a legitimate reconnect can proceed', () => {
    const admission = new PeerAdmission()
    expect(admission.begin('peer-a')).toBe(true)
    admission.fail('peer-a')
    expect(admission.begin('peer-b')).toBe(true)
    expect(admission.complete('peer-b')).toBe(true)
    admission.leave('peer-b')
    expect(admission.isActive('peer-b')).toBe(false)
    expect(admission.begin('peer-c')).toBe(true)
  })

  it('does not let a different peer clear or replace the active peer', () => {
    const admission = new PeerAdmission()
    admission.begin('peer-a')
    admission.complete('peer-a')
    admission.leave('peer-b')
    expect(admission.isActive('peer-a')).toBe(true)
    expect(admission.begin('peer-b')).toBe(false)
  })
})
