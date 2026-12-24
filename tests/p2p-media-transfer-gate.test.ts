import {describe, expect, it} from 'vitest'
import {P2PMediaTransferGate} from '../src/lib/p2p-media-transfer-gate'

describe('P2P media transfer admission gate', () => {
  it('rejects duplicate in-flight jobs in the same direction', () => {
    const gate = new P2PMediaTransferGate(2)
    const release = gate.acquire('in', 'media123')
    expect(release).not.toBeNull()
    expect(gate.acquire('in', 'media123')).toBeNull()
    expect(gate.snapshot()).toEqual({active: 1})
    release?.()
    expect(gate.acquire('in', 'media123')).not.toBeNull()
  })

  it('bounds concurrent unique jobs across both directions', () => {
    const gate = new P2PMediaTransferGate(2)
    const incoming = gate.acquire('in', 'media123')
    const outgoing = gate.acquire('out', 'media456')
    expect(incoming).not.toBeNull()
    expect(outgoing).not.toBeNull()
    expect(gate.acquire('in', 'media789')).toBeNull()
    expect(gate.snapshot()).toEqual({active: 2})
  })

  it('treats the same media ID in opposite directions as distinct jobs', () => {
    const gate = new P2PMediaTransferGate(2)
    expect(gate.acquire('in', 'media123')).not.toBeNull()
    expect(gate.acquire('out', 'media123')).not.toBeNull()
  })

  it('rejects malformed IDs and invalid capacity', () => {
    expect(new P2PMediaTransferGate(2).acquire('in', '../bad')).toBeNull()
    expect(new P2PMediaTransferGate(0).acquire('out', 'media123')).toBeNull()
    expect(new P2PMediaTransferGate(Number.NaN).acquire('out', 'media123')).toBeNull()
  })

  it('releases each reservation exactly once', () => {
    const gate = new P2PMediaTransferGate(1)
    const release = gate.acquire('out', 'media123')
    release?.()
    release?.()
    expect(gate.snapshot()).toEqual({active: 0})
    expect(gate.acquire('out', 'media456')).not.toBeNull()
  })
  it('cancels all active jobs and allows a new session to reuse their IDs', () => {
    const gate = new P2PMediaTransferGate(2)
    const oldRelease = gate.acquire('out', 'media123')
    expect(oldRelease).not.toBeNull()
    gate.cancelAll()
    expect(gate.snapshot()).toEqual({active: 0})

    const newRelease = gate.acquire('out', 'media123')
    expect(newRelease).not.toBeNull()
    oldRelease?.()
    expect(gate.snapshot()).toEqual({active: 1})
    newRelease?.()
    expect(gate.snapshot()).toEqual({active: 0})
  })

  it('cancellation is idempotent when late cleanup runs more than once', () => {
    const gate = new P2PMediaTransferGate(1)
    const release = gate.acquire('in', 'media123')
    gate.cancelAll()
    gate.cancelAll()
    release?.()
    release?.()
    expect(gate.snapshot()).toEqual({active: 0})
  })

})

