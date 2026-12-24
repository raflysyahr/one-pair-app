import {joinRoom, type MessageAction, type Room} from 'trystero'
import {ecdhSecret, exportPub, fingerprintEmoji, hkdf, hkdfHex, newEcdh, pairingTranscriptHash, open, seal, sha256Hex} from './crypto'
import {addPair, identity, type Mode, type Profile} from './identity'
import {ensureNotifyPermission, toast} from './notify'
import {iceServers, settings} from './settings'
import {APP_ID} from './space'
import {fromB64, toB64} from './util'
import {getSpace} from './spaces'
import {isPairingHello, isPairingPayload, isSealedWelcome, type PairingHello} from './pairing-validation'
import {PairingSessionLifecycle, shouldResetGuestAfterPeerLeave} from './pairing-lifecycle'

export type PairingPhase = 'connecting' | 'waiting' | 'request' | 'confirm' | 'done' | 'declined' | 'error'

export type PairingView = {
  phase: PairingPhase
  peer?: Profile & {device: string}
  emoji?: string[]
  pairId?: string
  error?: string
}

/**
 * Serverless pairing over a rendezvous room derived from the host's code.
 * 1. guest → host: hello (profile + ECDH pub)
 * 2. host  → guest: key (profile + ECDH pub) – both screens now show the same emoji fingerprint
 * 3. host accepts → welcome: pair secret sealed with the ECDH-derived key
 */
export class PairingSession {
  view: PairingView = {phase: 'connecting'}
  private room: Room | null = null
  private kp!: CryptoKeyPair
  private pub = ''
  private peerHello: PairingHello | null = null
  private peerPid: string | null = null
  private accepting = false
  private processingWelcome = false
  private readonly lifecycle = new PairingSessionLifecycle()
  private peerGeneration = 0
  private actions: Array<MessageAction<any>> = []
  private onChange: (v: PairingView) => void
  private role: 'host' | 'guest'
  private code: string
  private mode: Mode
  private since: string
  private act!: {
    welcome: MessageAction<{sealed: string}>
    decline: MessageAction<string>
  }

  constructor(opts: {role: 'host' | 'guest'; code: string; mode?: Mode; since?: string; onChange: (v: PairingView) => void}) {
    this.role = opts.role
    this.code = opts.code
    this.mode = opts.mode ?? 'friends'
    this.since = opts.since ?? ''
    this.onChange = opts.onChange
  }

  setMode(mode: Mode, since: string) {
    this.mode = mode
    this.since = since
  }

  private isPhase(phase: PairingPhase): boolean {
    return this.view.phase === phase
  }

  private set(v: Partial<PairingView>) {
    if (!this.lifecycle.isActive()) return
    this.view = {...this.view, ...v}
    this.onChange(this.view)
  }

  private resetPendingPeer() {
    this.lifecycle.clearTimer()
    this.peerGeneration++
    this.peerHello = null
    this.peerPid = null
    this.accepting = false
    this.processingWelcome = false
  }

  private cleanupHandlers() {
    if (this.room) {
      this.room.onPeerJoin = () => {}
      this.room.onPeerLeave = () => {}
    }
    for (const action of this.actions) action.onMessage = () => {}
  }

  async start() {
    try {
      this.kp = await newEcdh()
      if (!this.lifecycle.isActive()) return
      this.pub = await exportPub(this.kp)
      if (!this.lifecycle.isActive()) return
      const roomId = await sha256Hex(`pair|${this.code}`)
      if (!this.lifecycle.isActive()) return
      const room = joinRoom({appId: APP_ID, password: `pair:${this.code}`, rtcConfig: {iceServers: iceServers()}}, roomId)
      this.room = room
      const me = identity.get()
    const myHello: PairingHello = {device: me.deviceId, name: me.profile.name, emoji: me.profile.emoji, pub: this.pub}

    const hello = room.makeAction<PairingHello>('hello')
    const key = room.makeAction<PairingHello>('key')
    const welcome = room.makeAction<{sealed: string}>('welcome')
    const decline = room.makeAction<string>('decline')
      this.act = {welcome, decline}
      this.actions = [hello, key, welcome, decline]

      this.set({phase: 'waiting'})

    if (this.role === 'guest') {
      this.lifecycle.arm(90_000, () => {
        this.set({phase: 'error', error: 'Pairing timed out. Check the code and try again.'})
        this.leave()
      })
      room.onPeerJoin = pid => {
        // Bind the session to the first rendezvous peer; later peers cannot replace it.
        if (this.peerPid) return
        this.peerPid = pid
        this.lifecycle.arm(30_000, () => {
          this.set({phase: 'error', error: 'The other device did not respond. Try pairing again.'})
          this.leave()
        })
        hello.send(myHello, {target: pid})
      }
      room.onPeerLeave = pid => {
        // The host leaves after sending welcome; do not reset a guest that is
        // already decrypting and persisting that completed pairing.
        if (!shouldResetGuestAfterPeerLeave(pid === this.peerPid, this.processingWelcome)) return
        this.resetPendingPeer()
        this.set({phase: 'waiting', peer: undefined, emoji: undefined})
        this.lifecycle.arm(90_000, () => {
          this.set({phase: 'error', error: 'Pairing timed out. Check the code and try again.'})
          this.leave()
        })
      }
      key.onMessage = async (h, {peerId}) => {
        if (this.view.phase !== 'waiting' || peerId !== this.peerPid || !isPairingHello(h) || h.device === me.deviceId) return
        this.lifecycle.arm(60_000, () => {
          this.set({phase: 'error', error: 'Pairing confirmation timed out. Try again.'})
          this.leave()
        })
        this.peerHello = h
        this.set({phase: 'confirm', peer: {name: h.name, emoji: h.emoji, device: h.device}})
        const emoji = await fingerprintEmoji(this.pub, h.pub, me.deviceId, h.device)
        if (this.lifecycle.isActive() && this.peerPid === peerId && this.isPhase('confirm')) this.set({emoji})
      }
      welcome.onMessage = async (message, {peerId}) => {
        if (this.view.phase !== 'confirm' || this.processingWelcome || peerId !== this.peerPid || !isSealedWelcome(message)) return
        this.processingWelcome = true
        this.lifecycle.clearTimer()
        try {
          if (!this.peerHello) throw new Error('No key exchange')
          const transcript = await pairingTranscriptHash(this.pub, me.deviceId, this.peerHello.pub, this.peerHello.device)
          const k = await hkdf(await ecdhSecret(this.kp, this.peerHello.pub), `pairing/v1/${transcript}`)
          const decoded = JSON.parse(new TextDecoder().decode(await open(k, message.sealed))) as unknown
          if (!this.lifecycle.isActive() || this.peerPid !== peerId || !this.isPhase('confirm')) return
          if (!isPairingPayload(decoded) || decoded.hostDevice !== this.peerHello.device || decoded.guestDevice !== me.deviceId) throw new Error('Invalid pairing payload')
          const pairId = await this.storePair(decoded.secret, this.peerHello, () => this.lifecycle.isActive() && this.peerPid === peerId && this.isPhase('confirm'))
          const space = getSpace(pairId)
          await space?.ready
          if (!this.lifecycle.isActive()) return
          this.set({phase: 'done', pairId})
          this.leave(1500)
        } catch (e) {
          if (this.lifecycle.isActive()) {
            this.set({phase: 'error', error: (e as Error).message})
            this.leave()
          }
        } finally {
          this.processingWelcome = false
        }
      }
      decline.onMessage = (_message, {peerId}) => {
        if (peerId === this.peerPid && !this.processingWelcome && this.view.phase === 'confirm') {
          this.set({phase: 'declined'})
          this.leave()
        }
      }
    } else {
      hello.onMessage = async (h, {peerId}) => {
        if (this.view.phase !== 'waiting' || this.peerPid || !isPairingHello(h) || h.device === me.deviceId) return
        this.peerHello = h
        this.peerPid = peerId
        const generation = ++this.peerGeneration
        this.lifecycle.arm(60_000, () => {
          if (this.peerGeneration !== generation || this.accepting) return
          this.resetPendingPeer()
          this.set({phase: 'waiting', peer: undefined, emoji: undefined})
        })
        key.send(myHello, {target: peerId})
        this.set({phase: 'request', peer: {name: h.name, emoji: h.emoji, device: h.device}})
        const emoji = await fingerprintEmoji(this.pub, h.pub, me.deviceId, h.device)
        if (this.lifecycle.isActive() && this.peerGeneration === generation && this.peerPid === peerId && this.isPhase('request')) this.set({emoji})
      }
      room.onPeerLeave = pid => {
        if (pid === this.peerPid && this.view.phase === 'request') {
          this.resetPendingPeer()
          this.set({phase: 'waiting', peer: undefined, emoji: undefined})
        }
      }
    }
    } catch (e) {
      if (this.lifecycle.isActive()) this.set({phase: 'error', error: (e as Error).message})
      this.leave()
    }
  }

  /**
   * Host accepts the pending request. Passing `restorePairId` re-uses an existing space so a reinstalled
   * device gets the full shared history synced back from this one.
   */
  async accept(restorePairId?: string) {
    const h = this.peerHello
    if (!h || !this.peerPid || this.role !== 'host' || this.view.phase !== 'request' || this.accepting) return
    const pid = this.peerPid
    const generation = this.peerGeneration
    this.accepting = true
    this.lifecycle.clearTimer()
    try {
      const pairs = identity.get().pairs
      const existing = pairs.find(p => p.id === restorePairId) ?? pairs.find(p => p.peerDevice === h.device)
      const secret = existing?.secret ?? toB64(crypto.getRandomValues(new Uint8Array(32)))
      const transcript = await pairingTranscriptHash(this.pub, identity.get().deviceId, h.pub, h.device)
      if (!this.lifecycle.isActive() || this.peerGeneration !== generation || this.peerPid !== pid) return
      const k = await hkdf(await ecdhSecret(this.kp, h.pub), `pairing/v1/${transcript}`)
      if (!this.lifecycle.isActive() || this.peerGeneration !== generation || this.peerPid !== pid) return
      const payload = {secret, mode: this.mode, since: this.since, hostDevice: identity.get().deviceId, guestDevice: h.device}
      const sealed = await seal(k, new TextEncoder().encode(JSON.stringify(payload)))
      if (!this.lifecycle.isActive() || this.peerGeneration !== generation || this.peerPid !== pid || this.view.phase !== 'request' || !this.room) return
      await this.act.welcome.send({sealed}, {target: pid})
      if (!this.lifecycle.isActive() || this.peerGeneration !== generation || this.peerPid !== pid || this.view.phase !== 'request' || !this.room) return
      const pairId = await this.storePair(secret, h, () => this.lifecycle.isActive() && this.peerGeneration === generation && this.peerPid === pid)
      const space = getSpace(pairId)
      await space?.ready
      if (!this.lifecycle.isActive() || this.peerGeneration !== generation) return
      if (space && !space.meta.get('mode')) {
        space.doc.transact(() => {
          space.meta.set('mode', this.mode)
          if (this.since) space.meta.set('since', this.since)
        })
      }
      this.set({phase: 'done', pairId})
      this.leave(3000)
    } finally {
      this.accepting = false
    }
  }

  reject() {
    if (this.accepting) return
    if (this.peerPid) this.act.decline.send('no', {target: this.peerPid})
    this.resetPendingPeer()
    this.set({phase: 'waiting', peer: undefined, emoji: undefined})
  }

  private async storePair(secret: string, h: PairingHello, isCurrent: () => boolean = () => true) {
    const id = await hkdfHex(fromB64(secret), 'id', 16)
    if (!isCurrent()) throw new Error('Pairing session was cancelled')
    addPair({id, secret, peerDevice: h.device, peerName: h.name, createdAt: Date.now()})
    // Done here rather than in the UI: on first pairing the Pair screen unmounts as soon as the pair exists.
    settings.set({activePairId: id})
    toast({title: 'Paired! 🎉', body: `You and ${h.name || 'your pair'} are connected`, icon: '💞'})
    ensureNotifyPermission()
    return id
  }

  leave(delay = 0) {
    if (!this.lifecycle.isActive()) return
    this.lifecycle.close()
    this.peerGeneration++
    this.peerPid = null
    this.peerHello = null
    this.cleanupHandlers()
    const r = this.room
    this.room = null
    if (delay > 0) setTimeout(() => r?.leave(), delay)
    else void r?.leave()
  }
}
