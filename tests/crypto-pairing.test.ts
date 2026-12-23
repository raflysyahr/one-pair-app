import {describe, expect, it} from 'vitest'
import {fingerprintEmoji, pairingTranscriptHash} from '../src/lib/crypto'

const host = {device: '0123456789abcdef', pub: 'aGVsbG8='}
const guest = {device: 'fedcba9876543210', pub: 'd29ybGQ='}

describe('pairing transcript binding', () => {
  it('is deterministic regardless of participant ordering', async () => {
    const a = await pairingTranscriptHash(host.pub, host.device, guest.pub, guest.device)
    const b = await pairingTranscriptHash(guest.pub, guest.device, host.pub, host.device)
    expect(a).toBe(b)
  })

  it('changes when either device identity or ephemeral public key changes', async () => {
    const original = await pairingTranscriptHash(host.pub, host.device, guest.pub, guest.device)
    expect(await pairingTranscriptHash(host.pub, 'aaaaaaaaaaaaaaaa', guest.pub, guest.device)).not.toBe(original)
    expect(await pairingTranscriptHash('bmV3', host.device, guest.pub, guest.device)).not.toBe(original)
  })

  it('produces an eight-emoji authentication string bound to device identities', async () => {
    const a = await fingerprintEmoji(host.pub, guest.pub, host.device, guest.device)
    const b = await fingerprintEmoji(guest.pub, host.pub, guest.device, host.device)
    const changed = await fingerprintEmoji(host.pub, guest.pub, 'aaaaaaaaaaaaaaaa', guest.device)
    expect(a).toHaveLength(8)
    expect(b).toEqual(a)
    expect(changed).not.toEqual(a)
  })

  it('rejects identical participant identities', async () => {
    await expect(pairingTranscriptHash(host.pub, host.device, guest.pub, host.device)).rejects.toThrow()
  })
})
