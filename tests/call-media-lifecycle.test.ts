import {afterEach, describe, expect, it, vi} from 'vitest'

vi.mock('../src/lib/native', () => ({nativeBridge: null}))
vi.mock('../src/lib/platform', () => ({withSystemUi: async <T>(fn: () => Promise<T>) => fn()}))

class FakeMediaRecorder {
  static isTypeSupported = () => false
  state = 'inactive'
  mimeType = 'audio/webm'
  ondataavailable: ((event: {data: Blob}) => void) | null = null
  onstop: ((event: Event) => void) | null = null
  start() { this.state = 'recording' }
  stop() {
    this.state = 'inactive'
    this.onstop?.(new Event('stop'))
  }
}

describe('VoiceRecorder resource lifecycle', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('stops a microphone stream that resolves after recording was cancelled', async () => {
    let resolveMedia!: (stream: MediaStream) => void
    const getUserMedia = vi.fn(() => new Promise<MediaStream>(resolve => { resolveMedia = resolve }))
    vi.stubGlobal('navigator', {mediaDevices: {getUserMedia}})
    vi.stubGlobal('MediaRecorder', FakeMediaRecorder)

    const {VoiceRecorder} = await import('../src/lib/media')
    const recorder = new VoiceRecorder()
    const starting = recorder.start()
    recorder.cancel()

    const stopTrack = vi.fn()
    resolveMedia({getTracks: () => [{stop: stopTrack}]} as unknown as MediaStream)
    await expect(starting).resolves.toBe(false)
    expect(stopTrack).toHaveBeenCalledOnce()
  })

  it('stops active microphone tracks when recording is cancelled', async () => {
    const stopTrack = vi.fn()
    vi.stubGlobal('navigator', {mediaDevices: {getUserMedia: vi.fn().mockResolvedValue({getTracks: () => [{stop: stopTrack}]})}})
    vi.stubGlobal('MediaRecorder', FakeMediaRecorder)

    const {VoiceRecorder} = await import('../src/lib/media')
    const recorder = new VoiceRecorder()
    await expect(recorder.start()).resolves.toBe(true)
    recorder.cancel()
    expect(stopTrack).toHaveBeenCalledOnce()
  })

  it('stops microphone tracks after a recording is finalized', async () => {
    const stopTrack = vi.fn()
    vi.stubGlobal('navigator', {mediaDevices: {getUserMedia: vi.fn().mockResolvedValue({getTracks: () => [{stop: stopTrack}]})}})
    vi.stubGlobal('MediaRecorder', FakeMediaRecorder)

    const {VoiceRecorder} = await import('../src/lib/media')
    const recorder = new VoiceRecorder()
    vi.spyOn(Date, 'now').mockReturnValueOnce(1000).mockReturnValueOnce(2000)
    await recorder.start()
    const result = await recorder.stop()
    expect(result).not.toBeNull()
    expect(stopTrack).toHaveBeenCalledOnce()
  })
})
