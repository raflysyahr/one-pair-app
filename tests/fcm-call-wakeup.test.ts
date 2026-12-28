import {afterEach, describe, expect, it, vi} from 'vitest'
import type {Space} from '../src/lib/space'

vi.mock('../src/lib/identity', () => ({
  identity: {get: () => ({profile: {name: 'Caller'}})}
}))

import {FCM_CALL_WORKER_URL, sendFcmCallWakeup} from '../src/lib/fcm-call-wakeup'

const space = (id = 'pair-1', secret = 'cGFpci1zZWNyZXQ=') =>
  ({pair: {id, secret, peerDevice: 'receiver-device-1'}} as Space)

afterEach(() => vi.unstubAllGlobals())

describe('FCM call wake-up request', () => {
  it('sends only pair-bound call metadata to the configured Worker', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ok: true})
    vi.stubGlobal('fetch', fetchMock)

    await expect(sendFcmCallWakeup(space(), true, 'call_123')).resolves.toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, request] = fetchMock.mock.calls[0]
    expect(url).toBe(`${FCM_CALL_WORKER_URL}/call`)
    expect(request.method).toBe('POST')
    expect(request.headers).toEqual({'Content-Type': 'application/json'})
    expect(JSON.parse(request.body)).toEqual({
      pairId: 'pair-1',
      callId: 'call_123',
      type: 'call',
      pairSecret: 'cGFpci1zZWNyZXQ=',
      recipientDevice: 'receiver-device-1',
      callerName: 'Caller',
      video: true
    })
  })

  it('can send a cancellation for the same call ID', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ok: true})
    vi.stubGlobal('fetch', fetchMock)

    await expect(sendFcmCallWakeup(space(), false, 'call_123', 'cancel')).resolves.toBe(true)
    const [, request] = fetchMock.mock.calls[0]
    expect(JSON.parse(request.body)).toMatchObject({callId: 'call_123', type: 'cancel'})
  })

  it('does not send when pair credentials are missing', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(sendFcmCallWakeup(space('', ''), false, 'call_123')).resolves.toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects unsafe call IDs before sending', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(sendFcmCallWakeup(space(), false, 'bad call id')).resolves.toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('fails closed when the Worker cannot be reached', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    await expect(sendFcmCallWakeup(space(), false, 'call_123')).resolves.toBe(false)
  })
})
