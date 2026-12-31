import type {Space} from './space'
import {identity} from './identity'
import {CallSignalGuard} from './call-signal-guard'
import {recordCallDiagnostic} from './call-lifecycle-diagnostics'
import {needsCallMediaForegroundService} from './call-service-lifecycle'
import {shouldSuppressIncomingCallAlert} from './call-accept-state'
import {nativeBridge} from './native'
import {notifyNow, pingPartner} from './notify'
import {sendFcmCallWakeup} from './fcm-call-wakeup'
import {isAppHidden, onAppVisibility, withSystemUi} from './platform'
import {settings} from './settings'
import {startRing, stopRing} from './sound'
import {uid, vibrate} from './util'

export type CallPhase = 'idle' | 'outgoing' | 'incoming' | 'active'

export type CallState = {
  phase: CallPhase
  id: string
  video: boolean
  outgoing: boolean
  startedAt: number
  muted: boolean
  camOff: boolean
  facing: 'user' | 'environment'
  local: MediaStream | null
  remote: MediaStream | null
  error: string
}

const IDLE: CallState = {
  phase: 'idle',
  id: '',
  video: false,
  outgoing: false,
  startedAt: 0,
  muted: false,
  camOff: false,
  facing: 'user',
  local: null,
  remote: null,
  error: ''
}

const RING_TIMEOUT = 45_000

/** Ring/accept/end signalling layered on the space's data channel; media flows over the same peer connection. */
export class CallController {
  state: CallState = {...IDLE}
  private space: Space
  private ringTimeout?: ReturnType<typeof setTimeout>
  private pendingRemote: MediaStream | null = null
  private readonly incomingRingGuard = new CallSignalGuard()
  private mediaGeneration = 0
  private flipGeneration = 0
  private removeVisibilityListener: () => void
  private removeSpaceListener: () => void
  private pendingStart: {id: string; video: boolean; ntfySent: boolean} | null = null
  private pendingStartTimeout?: ReturnType<typeof setTimeout>
  private pendingNtfyFallbackTimeout?: ReturnType<typeof setTimeout>
  private outgoingMediaStartingId: string | null = null
  // Prevent Android pause/resume callbacks from restarting alerts while Accept is acquiring media.
  private acceptingCallId: string | null = null

  constructor(space: Space) {
    this.space = space
    // Ringing in the background uses the native call notification; once the app is in front, ring in-app instead.
    this.removeVisibilityListener = onAppVisibility(hidden => {
      if (this.state.phase === 'incoming') {
        if (shouldSuppressIncomingCallAlert(this.state.phase, this.state.id, this.acceptingCallId)) {
          stopRing()
          vibrate(0)
          void nativeBridge?.cancelCall().catch(() => {})
          return
        }
        if (hidden) {
          stopRing()
          this.showCallNotification()
        } else {
          nativeBridge?.cancelCall()
          startRing(false)
        }
        return
      }
      // Do not request microphone/camera from a backgrounded Activity.
      if (!hidden) {
        const pending = this.pendingStart
        if (pending && this.space.online) void this.resumePendingStart(pending)
        else if (this.state.phase === 'outgoing' && !this.state.local && this.space.online) {
          void this.beginOutgoing(this.state.id, this.state.video)
        }
      }
    })
    this.removeSpaceListener = this.space.subscribe(() => {
      const pending = this.pendingStart
      if (pending && this.space.online && !isAppHidden()) void this.resumePendingStart(pending)
    })
  }

  private showCallNotification() {
    const name = this.space.peerProfile().name
    if (nativeBridge) nativeBridge.showCall({name, video: this.state.video, pairId: this.space.pair.id, callId: this.state.id}).catch(() => notifyNow(name, 'Incoming call'))
    else notifyNow(name, `${this.state.video ? '🎥 Video' : '📞 Voice'} call – open OnePair to answer`)
  }

  /** Keep mic/camera alive if the user leaves the app mid-call (Android foreground service types). */
  private setServiceForCall(active: boolean) {
    if (!nativeBridge) return
    if (active) {
      const callId = this.state.id
      nativeBridge.startKeepAlive({callAudio: true, callVideo: this.state.video}).catch(() => {
        if (this.state.id === callId && needsCallMediaForegroundService(this.state.phase)) {
          this.set({error: 'Android could not confirm microphone/camera background service access. Keep OnePair open during this call.'})
        }
      })
    } else if (settings.get().keepAlive) nativeBridge.startKeepAlive({callAudio: false, callVideo: false}).catch(() => {})
    else nativeBridge.stopKeepAlive().catch(() => {})
  }

  private set(p: Partial<CallState>) {
    this.state = {...this.state, ...p}
    this.space.bump()
  }

  private async getMedia(video: boolean, facing: 'user' | 'environment' = 'user') {
    return navigator.mediaDevices.getUserMedia({
      audio: {echoCancellation: true, noiseSuppression: true, autoGainControl: true},
      video: video ? {facingMode: facing, width: {ideal: 1280}, height: {ideal: 720}, frameRate: {ideal: 30}} : false
    })
  }

  async start(video: boolean) {
    if (this.state.phase !== 'idle') return
    const id = uid()
    recordCallDiagnostic(id, this.space.online ? 'caller_start_online' : 'caller_start_offline')
    this.set({...IDLE, phase: 'outgoing', id, video, outgoing: true})
    // Send one wake-up for every call attempt, even if the peer currently appears online.
    const fcmWakeup = sendFcmCallWakeup(this.space, video, id)

    if (!this.space.online) {
      const pending = {id, video, ntfySent: false}
      this.pendingStart = pending
      const name = this.space.peerProfile().name
      const fallbackToNtfy = () => {
        if (this.pendingStart !== pending || this.space.online || pending.ntfySent) return
        pending.ntfySent = true
        void pingPartner(this.space, `📞 ${identity.get().profile.name || 'Your pair'} is trying to call you`, true)
      }
      this.set({error: `Connecting to ${name}…`})
      recordCallDiagnostic(id, 'caller_waiting_for_peer')
      this.pendingStartTimeout = setTimeout(() => {
        if (this.pendingStart !== pending) return
        this.set({error: `${name} did not reconnect within 45 seconds. Call cancelled.`})
        void sendFcmCallWakeup(this.space, video, id, 'cancel')
        this.finish(true)
      }, RING_TIMEOUT)
      // FCM is primary. If it fails, use ntfy immediately; if FCM accepts but
      // the peer still has not reconnected, use ntfy as a delayed delivery fallback.
      this.pendingNtfyFallbackTimeout = setTimeout(fallbackToNtfy, 10_000)
      void fcmWakeup.then(sent => {
        recordCallDiagnostic(id, sent ? 'caller_fcm_worker_accepted' : 'caller_fcm_worker_failed')
        if (!sent) {
          clearTimeout(this.pendingNtfyFallbackTimeout)
          this.pendingNtfyFallbackTimeout = undefined
          fallbackToNtfy()
        }
      })
      recordCallDiagnostic(id, 'caller_reconnect_started')
      void this.space.reconnect(true).then(() => recordCallDiagnostic(id, this.space.online ? 'caller_reconnect_online' : 'caller_reconnect_finished_offline')).catch(() => recordCallDiagnostic(id, 'caller_reconnect_failed'))
      return
    }

    void fcmWakeup.then(sent => recordCallDiagnostic(id, sent ? 'caller_fcm_worker_accepted' : 'caller_fcm_worker_failed'))
    await this.beginOutgoing(id, video)
  }

  private async resumePendingStart(pending: {id: string; video: boolean}) {
    if (this.pendingStart !== pending || !this.space.online ||
        this.state.phase !== 'outgoing' || this.state.id !== pending.id) return
    recordCallDiagnostic(pending.id, 'caller_pending_resumed_peer_online')
    this.pendingStart = null
    clearTimeout(this.pendingStartTimeout)
    this.pendingStartTimeout = undefined
    clearTimeout(this.pendingNtfyFallbackTimeout)
    this.pendingNtfyFallbackTimeout = undefined
    await this.beginOutgoing(pending.id, pending.video)
  }

  private async beginOutgoing(id: string, video: boolean) {
    if (this.state.phase !== 'outgoing' || this.state.id !== id || !this.space.online ||
        isAppHidden() || this.outgoingMediaStartingId === id) return
    this.outgoingMediaStartingId = id
    recordCallDiagnostic(id, 'caller_media_request_started')
    const generation = ++this.mediaGeneration
    try {
      const local = await withSystemUi(() => this.getMedia(video))
      if (generation !== this.mediaGeneration || this.state.phase !== 'outgoing' ||
          this.state.id !== id || !this.space.online || isAppHidden()) {
        local.getTracks().forEach(t => t.stop())
        void sendFcmCallWakeup(this.space, video, id, 'cancel')
        return
      }
      recordCallDiagnostic(id, 'caller_media_acquired')
      this.set({local, error: ''})
      // Promote while the user is still in the foreground: outgoing calls already hold mic/camera while ringing.
      this.setServiceForCall(true)
      recordCallDiagnostic(id, 'caller_ring_signal_sent')
      this.space.sendCallSignal({t: 'ring', id, video})
      startRing(true)
      this.ringTimeout = setTimeout(() => {
        this.space.sendCallSignal({t: 'cancel', id})
        void sendFcmCallWakeup(this.space, video, id, 'cancel')
        this.finish()
      }, RING_TIMEOUT)
    } catch (e) {
      if (generation === this.mediaGeneration && this.state.phase === 'outgoing' && this.state.id === id) {
        recordCallDiagnostic(id, `caller_media_failed_${(e as Error).name || 'error'}`)
        void sendFcmCallWakeup(this.space, video, id, 'cancel')
        this.set({...IDLE, error: `Couldn't access ${video ? 'camera/microphone' : 'microphone'}: ${(e as Error).message}`})
      }
    } finally {
      if (this.outgoingMediaStartingId === id) this.outgoingMediaStartingId = null
    }
  }

  async accept() {
    if (this.state.phase !== 'incoming') return
    const callId = this.state.id
    if (!callId || this.acceptingCallId === callId) return
    // Set this synchronously before getUserMedia can trigger Android pause/resume callbacks.
    this.acceptingCallId = callId
    // The ring timeout must not keep running once answered – it would hang up the live call.
    clearTimeout(this.ringTimeout)
    stopRing()
    vibrate(0)
    void nativeBridge?.markCallHandled({callId}).catch(() => {})
    void nativeBridge?.cancelCall().catch(() => {})
    const generation = ++this.mediaGeneration
    try {
      const local = await withSystemUi(() => this.getMedia(this.state.video))
      if (generation !== this.mediaGeneration || this.state.phase !== 'incoming' || this.state.id !== callId) {
        if (this.acceptingCallId === callId) this.acceptingCallId = null
        local.getTracks().forEach(t => t.stop())
        return
      }
      if (this.acceptingCallId === callId) this.acceptingCallId = null
      stopRing()
      vibrate(0)
      void nativeBridge?.cancelCall().catch(() => {})
      this.set({local, phase: 'active', startedAt: Date.now()})
      this.setServiceForCall(true)
      this.space.sendCallSignal({t: 'accept', id: this.state.id})
      if (this.pendingRemote) this.set({remote: this.pendingRemote})
      await this.publishLocalStream(local, callId, generation)
    } catch (e) {
      if (this.acceptingCallId === callId) {
        this.acceptingCallId = null
        stopRing()
        vibrate(0)
        void nativeBridge?.cancelCall().catch(() => {})
      }
      if (generation !== this.mediaGeneration || this.state.phase !== 'incoming' || this.state.id !== callId) return
      this.space.sendCallSignal({t: 'decline', id: callId})
      this.set({...IDLE, error: (e as Error).message})
    }
  }

  decline() {
    if (this.state.phase !== 'incoming') return
    void nativeBridge?.markCallHandled({callId: this.state.id}).catch(() => {})
    this.space.sendCallSignal({t: 'decline', id: this.state.id})
    this.finish()
  }

  hangup() {
    if (this.state.phase === 'idle') return
    void nativeBridge?.markCallHandled({callId: this.state.id}).catch(() => {})
    const wasPending = !!this.pendingStart
    this.space.sendCallSignal({t: this.state.phase === 'outgoing' ? 'cancel' : 'end', id: this.state.id})
    if (this.state.outgoing) void sendFcmCallWakeup(this.space, this.state.video, this.state.id, 'cancel')
    this.finish()
    if (wasPending) this.set({error: ''})
  }

  toggleMute() {
    const muted = !this.state.muted
    this.state.local?.getAudioTracks().forEach(t => (t.enabled = !muted))
    this.set({muted})
  }

  toggleCamera() {
    const camOff = !this.state.camOff
    this.state.local?.getVideoTracks().forEach(t => (t.enabled = !camOff))
    this.set({camOff})
  }

  private flipping = false

  /**
   * Switch front/back camera. Most phones can't open a second camera while the first is held,
   * so the current track is stopped *before* opening the other one, then swapped into the call.
   */
  async flipCamera() {
    const {local, facing} = this.state
    const old = local?.getVideoTracks()[0]
    if (!local || !old || this.flipping) return
    this.flipping = true
    const generation = ++this.flipGeneration
    const next = facing === 'user' ? 'environment' : 'user'
    const open = async (f: 'user' | 'environment') => {
      const constraints: MediaTrackConstraints[] = [{facingMode: {exact: f}}, {facingMode: f}]
      // Fallback: pick a camera by label when facingMode isn't honoured.
      const cams = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput')
      const byLabel = cams.find(c => (f === 'environment' ? /back|rear|environment/i : /front|user|face/i).test(c.label))
      if (byLabel) constraints.push({deviceId: {exact: byLabel.deviceId}})
      const other = cams.find(c => c.deviceId && c.deviceId !== old.getSettings().deviceId)
      if (other) constraints.push({deviceId: {exact: other.deviceId}})
      for (const video of constraints) {
        try {
          return (await navigator.mediaDevices.getUserMedia({video})).getVideoTracks()[0]
        } catch {
          /* try next */
        }
      }
      return null
    }
    try {
      old.stop()
      const first = await open(next)
      if (generation !== this.flipGeneration) { first?.stop(); return }
      const track = first ?? (await open(facing))
      if (!track) throw new Error('No camera available')
      if (generation !== this.flipGeneration || this.state.phase !== 'active' || this.state.local !== local) {
        track.stop()
        return
      }
      track.enabled = !this.state.camOff
      await Promise.all(this.space.rtc()?.replaceTrack(old, track) ?? [])
      local.removeTrack(old)
      local.addTrack(track)
      const actual = track.getSettings().facingMode
      this.set({facing: actual === 'environment' || actual === 'user' ? actual : next, local: new MediaStream(local.getTracks())})
    } catch (e) {
      if (generation === this.flipGeneration && this.state.phase === 'active') this.set({error: `Couldn't switch camera: ${(e as Error).message}`})
    } finally {
      this.flipping = false
    }
  }

  /** Upgrade an audio call to video mid-call. */
  async enableVideo() {
    const {local} = this.state
    if (!local || local.getVideoTracks().length || this.state.phase !== 'active') return
    const generation = ++this.mediaGeneration
    try {
      // On Android, promote the existing microphone foreground service to CAMERA
      // before requesting camera access. Requesting getUserMedia first can fail
      // when the app is backgrounded because Android checks while-in-use access.
      if (nativeBridge) await nativeBridge.startKeepAlive({callAudio: true, callVideo: true})
      const cam = await navigator.mediaDevices.getUserMedia({video: {facingMode: 'user'}})
      const track = cam.getVideoTracks()[0]
      if (!track) { cam.getTracks().forEach(t => t.stop()); return }
      if (generation !== this.mediaGeneration || this.state.phase !== 'active' || this.state.local !== local) {
        cam.getTracks().forEach(t => t.stop())
        return
      }
      local.addTrack(track)
      try {
        // Trystero 0.26 returns one async negotiation result per peer.
        // Wait for SDP renegotiation before advertising video as active in the UI.
        await Promise.all(this.space.rtc()?.addTrack(track, local) ?? [])
      } catch (error) {
        local.removeTrack(track)
        track.stop()
        throw error
      }
      if (generation !== this.mediaGeneration || this.state.phase !== 'active' || this.state.local !== local) {
        local.removeTrack(track)
        track.stop()
        return
      }
      this.set({video: true, camOff: false, local: new MediaStream(local.getTracks())})
      this.setServiceForCall(true)
    } catch (e) {
      if (generation === this.mediaGeneration && this.state.phase === 'active') {
        // If camera acquisition failed after promotion, return to microphone-only service.
        this.setServiceForCall(true)
        this.set({error: `Couldn't enable video: ${(e as Error).message || 'camera access unavailable'}`})
      }
    }
  }

  onSignal(msg: Record<string, string | boolean | number>) {
    const {t, id} = msg as {t: string; id: string}
    switch (t) {
      case 'ring':
        recordCallDiagnostic(id, 'receiver_ring_signal_received')
        void nativeBridge?.markCallHandled({callId: id}).catch(() => {})
        if (!this.incomingRingGuard.acceptIncomingRing(id)) {
          this.space.sendCallSignal({t: 'busy', id})
          return
        }
        if (this.state.phase !== 'idle') {
          this.space.sendCallSignal({t: 'busy', id})
          return
        }
        this.pendingRemote = null
        this.set({...IDLE, phase: 'incoming', id, video: !!msg.video})
        recordCallDiagnostic(id, 'receiver_incoming_phase_set')
        if (isAppHidden()) this.showCallNotification()
        else {
          startRing(false)
          vibrate([400, 200, 400, 200, 400])
        }
        this.ringTimeout = setTimeout(() => this.finish(), RING_TIMEOUT + 2000)
        break
      case 'accept':
        if (this.state.phase !== 'outgoing' || id !== this.state.id) return
        clearTimeout(this.ringTimeout)
        stopRing()
        this.set({phase: 'active', startedAt: Date.now()})
        if (this.state.local) void this.publishLocalStream(this.state.local, id, this.mediaGeneration)
        break
      case 'decline':
      case 'busy':
        if (id !== this.state.id) return
        this.set({error: t === 'busy' ? 'Busy on another call' : 'Call declined'})
        this.finish()
        break
      case 'cancel':
      case 'end':
        if (id !== this.state.id) return
        this.finish()
        break
    }
  }

  /** Publish the local camera/microphone and surface Trystero negotiation failures. */
  private async publishLocalStream(local: MediaStream, callId: string, generation: number) {
    try {
      await Promise.all(this.space.rtc()?.addStream(local) ?? [])
    } catch (e) {
      if (generation === this.mediaGeneration && this.state.phase === 'active' && this.state.id === callId) {
        this.set({error: `Couldn't send ${this.state.video ? 'video' : 'audio'}: ${(e as Error).message || 'media negotiation failed'}`})
      }
    }
  }

  onRemoteStream(stream: MediaStream) {
    if (this.state.phase === 'active') this.set({remote: stream})
    else this.pendingRemote = stream
  }

  /** A video/audio track can be added to an existing stream after the initial stream event. */
  onRemoteTrack(track: MediaStreamTrack, stream: MediaStream) {
    if (track.readyState === 'ended') return
    // Always publish a state update: Trystero may reuse the same MediaStream object
    // when a new track is attached, but React still needs to re-evaluate video tracks.
    if (this.state.phase === 'active') this.set({remote: stream})
    else this.pendingRemote = stream
  }

  onPeerLeft() {
    // A reconnect attempt temporarily tears down the old room. Preserve a call
    // intent that is still waiting for its first authenticated peer session.
    if (this.pendingStart) return
    // Also invalidate permission prompts that are still pending before a call UI exists.
    this.outgoingMediaStartingId = null
    this.acceptingCallId = null
    this.mediaGeneration++
    this.flipGeneration++
    if (this.state.phase !== 'idle') this.finish()
  }

  destroy() {
    this.removeVisibilityListener()
    this.removeSpaceListener()
    if (this.state.phase !== 'idle') this.hangup()
    else {
      this.mediaGeneration++
      this.flipGeneration++
    }
  }

  private finish(recordPending = false) {
    const wasPending = !!this.pendingStart
    this.pendingStart = null
    clearTimeout(this.pendingStartTimeout)
    this.pendingStartTimeout = undefined
    clearTimeout(this.pendingNtfyFallbackTimeout)
    this.pendingNtfyFallbackTimeout = undefined
    this.outgoingMediaStartingId = null
    this.mediaGeneration++
    this.flipGeneration++
    this.flipping = false
    clearTimeout(this.ringTimeout)
    stopRing()
    nativeBridge?.cancelCall()
    const s = this.state
    if (s.id) void nativeBridge?.markCallHandled({callId: s.id}).catch(() => {})
    if (needsCallMediaForegroundService(s.phase)) this.setServiceForCall(false)
    // Missed incoming call while away → leave a normal notification behind.
    if (s.phase === 'incoming' && isAppHidden()) notifyNow(this.space.peerProfile().name, `Missed ${s.video ? 'video' : 'voice'} call`, {pairId: this.space.pair.id, tab: 'chat'})
    if (s.local) {
      try {
        this.space.rtc()?.removeStream(s.local)
      } catch {
        /* already gone */
      }
      s.local.getTracks().forEach(t => t.stop())
    }
    // The caller writes the call log entry so it is recorded exactly once.
    if (s.outgoing && s.id && (!wasPending || recordPending)) {
      const dur = s.startedAt ? Math.round((Date.now() - s.startedAt) / 1000) : 0
      this.space.addMessage({kind: 'call', call: {video: s.video, dur, missed: !s.startedAt}})
    }
    this.pendingRemote = null
    this.set({...IDLE, error: s.error})
  }

  clearError() {
    this.set({error: ''})
  }
}
