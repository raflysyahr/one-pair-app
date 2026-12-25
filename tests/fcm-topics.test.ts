import {Buffer} from 'node:buffer'
import {hkdfSync} from 'node:crypto'
import {describe, expect, it} from 'vitest'
import {fcmTopicForPairSecret} from '../src/lib/fcm-topics'

describe('pair-derived FCM topic', () => {
  it('matches the Worker HKDF-SHA256 salt, info and 32-byte output', async () => {
    const secret = Buffer.from('onepair test pair secret 32 bytes!!')
    const encoded = secret.toString('base64')
    const deviceId = 'peer-device-123'
    const expected = Buffer.from(
      hkdfSync('sha256', secret, Buffer.from('onepair/v1'), Buffer.from(`fcm-topic:${deviceId}`), 32)
    ).toString('hex')

    await expect(fcmTopicForPairSecret(encoded, deviceId)).resolves.toBe(`onepair_${expected}`)
  })

  it('is deterministic for the same pair secret and changes for another secret', async () => {
    const a = Buffer.from('pair secret alpha').toString('base64')
    const b = Buffer.from('pair secret beta').toString('base64')
    const topicA = await fcmTopicForPairSecret(a, 'device-a')

    expect(await fcmTopicForPairSecret(a, 'device-a')).toBe(topicA)
    expect(await fcmTopicForPairSecret(b, 'device-a')).not.toBe(topicA)
    expect(await fcmTopicForPairSecret(a, 'device-b')).not.toBe(topicA)
    expect(topicA).toMatch(/^onepair_[0-9a-f]{64}$/)
  })
})
