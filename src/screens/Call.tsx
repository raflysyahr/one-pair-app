import {useEffect, useRef, useState} from 'react'
import {Mic, MicOff, Phone, PhoneOff, SwitchCamera, Video, VideoOff} from 'lucide-react'
import {Avatar} from '../components/ui'
import type {Space} from '../lib/space'
import {cx, fmtDuration} from '../lib/util'
import {onAppVisibility} from '../lib/platform'
import {nativeBridge} from '../lib/native'
import {createPipStatePayload, isCallPipEligible} from '../lib/call-pip'

const MediaEl = ({stream, muted, className, video}: {stream: MediaStream | null; muted?: boolean; className?: string; video: boolean}) => {
  const ref = useRef<HTMLVideoElement & HTMLAudioElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (el.srcObject !== stream) el.srcObject = stream
    const resumePlayback = () => {
      if (el.srcObject === stream && stream && !el.paused) return
      if (el.srcObject === stream && stream) void el.play().catch(() => {})
    }
    // Android WebView can suspend HTML media playback while the Activity is backgrounded.
    // Retry playback when OnePair returns to the foreground and when a new track arrives.
    const removeVisibilityListener = onAppVisibility(hidden => {
      if (!hidden) resumePlayback()
    })
    stream?.addEventListener('addtrack', resumePlayback)
    stream?.getTracks().forEach(track => track.addEventListener('unmute', resumePlayback))
    resumePlayback()
    return () => {
      removeVisibilityListener()
      stream?.removeEventListener('addtrack', resumePlayback)
      stream?.getTracks().forEach(track => track.removeEventListener('unmute', resumePlayback))
    }
  }, [stream, video])
  return video ? <video ref={ref} className={className} autoPlay playsInline muted={muted} /> : <audio ref={ref} autoPlay muted={muted} />
}

export default function CallOverlay({space}: {space: Space}) {
  const s = space.call.state
  const peer = space.peerProfile()
  const [, tick] = useState(0)
  const [hud, setHud] = useState(true)
  const pipCallState = useRef(s)
  const syncPipRef = useRef<() => void>(() => {})
  pipCallState.current = s

  useEffect(() => {
    if (s.phase !== 'active') return
    const t = setInterval(() => tick(n => n + 1), 1000)
    return () => clearInterval(t)
  }, [s.phase])

  // Keep the screen awake during calls where supported.
  useEffect(() => {
    let lock: {release: () => Promise<void>} | null = null
    const nav = navigator as Navigator & {wakeLock?: {request: (t: 'screen') => Promise<{release: () => Promise<void>}>}}
    nav.wakeLock?.request('screen').then(l => (lock = l)).catch(() => {})
    return () => {
      lock?.release().catch(() => {})
    }
  }, [])

  const remoteHasVideo = !!s.remote?.getVideoTracks().some(t => t.readyState === 'live')
  const localHasVideo = !!s.local?.getVideoTracks().length && !s.camOff

  // Android PiP displays the same WebView and remote <video> element used by the full-screen call.
  // An active audio call is also PiP-eligible: the partner avatar is shown until video arrives.
  useEffect(() => {
    const pipBridge = nativeBridge
    if (!pipBridge) return
    let disposed = false
    let frame = 0
    let modeListener: {remove: () => Promise<void>} | undefined
    let resizeObserver: ResizeObserver | undefined
    let mutationObserver: MutationObserver | undefined

    const sync = () => {
      if (disposed) return
      const current = pipCallState.current
      const active = isCallPipEligible(current.phase, current.video)
      const root = document.querySelector<HTMLElement>('.call')
      const video = root?.querySelector<HTMLVideoElement>('video.remote') ?? null
      const videoReady = !!video && !!current.remote &&
        video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
        video.videoWidth > 0 && video.videoHeight > 0
      const info = root?.querySelector<HTMLElement>('.info') ?? null
      const target = videoReady ? video : info
      const rect = target?.getBoundingClientRect() ?? null
      const payload = createPipStatePayload({
        active,
        videoReady,
        videoWidth: video?.videoWidth ?? 0,
        videoHeight: video?.videoHeight ?? 0,
        videoRect: videoReady && rect ? rect : null,
        fallbackRect: !videoReady && rect ? rect : null,
        viewportWidth: window.innerWidth
      })
      pipBridge.setPipState(payload).catch(() => {})
    }

    const scheduleSync = () => {
      if (disposed || frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        sync()
      })
    }

    const updateObservers = () => {
      resizeObserver?.disconnect()
      const root = document.querySelector<HTMLElement>('.call')
      const video = root?.querySelector<HTMLVideoElement>('video.remote')
      const info = root?.querySelector<HTMLElement>('.info')
      if (root) resizeObserver?.observe(root)
      if (video) resizeObserver?.observe(video)
      if (info) resizeObserver?.observe(info)
      scheduleSync()
    }

    const onMediaReady = () => updateObservers()
    const onPipModeChanged = (event: {inPip: boolean; transitioning: boolean}) => {
      document.documentElement.classList.toggle('android-pip', event.inPip || event.transitioning)
      scheduleSync()
    }

    void pipBridge.addListener('pipModeChanged', onPipModeChanged).then(handle => {
      if (disposed) void handle.remove()
      else modeListener = handle
    }).catch(() => {})

    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(scheduleSync)
    }
    if (typeof MutationObserver !== 'undefined') {
      mutationObserver = new MutationObserver(updateObservers)
      const root = document.querySelector<HTMLElement>('.call')
      if (root) mutationObserver.observe(root, {childList: true, subtree: true})
    }

    document.addEventListener('loadedmetadata', onMediaReady, true)
    document.addEventListener('loadeddata', onMediaReady, true)
    document.addEventListener('playing', onMediaReady, true)
    document.addEventListener('emptied', onMediaReady, true)
    window.addEventListener('resize', updateObservers)
    updateObservers()

    syncPipRef.current = scheduleSync
    return () => {
      disposed = true
      if (frame) cancelAnimationFrame(frame)
      modeListener?.remove().catch(() => {})
      resizeObserver?.disconnect()
      mutationObserver?.disconnect()
      document.removeEventListener('loadedmetadata', onMediaReady, true)
      document.removeEventListener('loadeddata', onMediaReady, true)
      document.removeEventListener('playing', onMediaReady, true)
      document.removeEventListener('emptied', onMediaReady, true)
      window.removeEventListener('resize', updateObservers)
      document.documentElement.classList.remove('android-pip')
      syncPipRef.current = () => {}
      pipBridge.setPipState({
        active: false, width: 1, height: 1,
        left: 0, top: 0, right: 0, bottom: 0, viewportWidth: window.innerWidth
      }).catch(() => {})
    }
  }, [])

  useEffect(() => {
    syncPipRef.current()
  }, [s.phase, s.remote, remoteHasVideo])

  const label =
    s.phase === 'incoming'
      ? `Incoming ${s.video ? 'video' : 'voice'} call`
      : s.phase === 'outgoing'
        ? (s.local ? 'Ringing…' : 'Connecting…')
        : s.remote
          ? fmtDuration((Date.now() - s.startedAt) / 1000)
          : 'Connecting…'

  return (
    <div
      className="call"
      data-pip-video={remoteHasVideo ? 'true' : 'false'}
      data-pip-phase={s.phase}
      onClick={() => remoteHasVideo && setHud(h => !h)}
    >
      {s.remote && <MediaEl stream={s.remote} video={remoteHasVideo} className="remote" />}
      {localHasVideo && <MediaEl stream={s.local} muted video className={cx('local', s.facing === 'environment' && 'env')} />}

      <div className="info" style={{opacity: hud || !remoteHasVideo ? 1 : 0, transition: 'opacity .3s'}}>
        {!remoteHasVideo && (
          <div className={cx(s.phase !== 'active' && 'pulse')}>
            <Avatar p={peer} size={120} />
          </div>
        )}
        <h1>{peer.name}</h1>
        <div style={{opacity: 0.85}}>{label}</div>
      </div>

      <div className="controls" style={{opacity: hud || !remoteHasVideo ? 1 : 0, transition: 'opacity .3s'}} onClick={e => e.stopPropagation()}>
        {s.phase === 'incoming' ? (
          <>
            <button className="cbtn end" onClick={() => space.call.decline()} aria-label="Decline">
              <PhoneOff />
            </button>
            <button className="cbtn accept" onClick={() => space.call.accept()} aria-label="Accept">
              {s.video ? <Video /> : <Phone />}
            </button>
          </>
        ) : (
          <>
            <button className={cx('cbtn', s.muted && 'on')} onClick={() => space.call.toggleMute()} aria-label="Mute">
              {s.muted ? <MicOff /> : <Mic />}
            </button>
            {s.local?.getVideoTracks().length ? (
              <>
                <button className={cx('cbtn', s.camOff && 'on')} onClick={() => space.call.toggleCamera()} aria-label="Camera">
                  {s.camOff ? <VideoOff /> : <Video />}
                </button>
                <button className="cbtn" onClick={() => space.call.flipCamera()} aria-label="Flip camera">
                  <SwitchCamera />
                </button>
              </>
            ) : (
              s.phase === 'active' && (
                <button className="cbtn" onClick={() => space.call.enableVideo()} aria-label="Turn on video">
                  <Video />
                </button>
              )
            )}
            <button className="cbtn end" onClick={() => space.call.hangup()} aria-label="End call">
              <PhoneOff />
            </button>
          </>
        )}
      </div>
    </div>
  )
}
