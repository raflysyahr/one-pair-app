import {joinRoom, type MessageAction, type Room} from 'trystero'
import {ecdhSecret, exportPub, fingerprintEmoji, hkdf, hkdfHex, newEcdh, pairingTranscriptHash, open, seal, sha256Hex} from './crypto'
import {addPair, identity, type Mode, type Profile} from './identity'
import {ensureNotifyPermission, toast} from './notify'
import {iceServers, settings} from './settings'
import {APP_ID} from './space'
import {fromB64, toB64} from './util'
import {getSpace} from './spaces'
import {isPairingHello, isPairingPayload, isSealedWelcome, type PairingHello} from './pairing-validation'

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
    this.view = {...this.view, ...v}
    this.onChange(this.view)
  }

  async start() {
    this.kp = await newEcdh()
    this.pub = await exportPub(this.kp)
    const roomId = await sha256Hex(`pair|${this.code}`)
    const room = joinRoom({appId: APP_ID, password: `pair:${this.code}`, rtcConfig: {iceServers: iceServers()}}, roomId)
    this.room = room
    const me = identity.get()
    const myHello: PairingHello = {device: me.deviceId, name: me.profile.name, emoji: me.profile.emoji, pub: this.pub}

    const hello = room.makeAction<PairingHello>('hello')
    const key = room.makeAction<PairingHello>('key')
    const welcome = room.makeAction<{sealed: string}>('welcome')
    const decline = room.makeAction<string>('decline')
    this.act = {welcome, decline}

    this.set({phase: 'waiting'})

    if (this.role === 'guest') {
      room.onPeerJoin = pid => {
        // Bind the session to the first rendezvous peer; later peers cannot replace it.
        if (this.peerPid) return
        this.peerPid = pid
        hello.send(myHello, {target: pid})
      }
      key.onMessage = async (h, {peerId}) => {
        if (this.view.phase !== 'waiting' || peerId !== this.peerPid || !isPairingHello(h) || h.device === me.deviceId) return
        this.peerHello = h
        this.set({phase: 'confirm', peer: {name: h.name, emoji: h.emoji, device: h.device}})
        const emoji = await fingerprintEmoji(this.pub, h.pub, me.deviceId, h.device)
        if (this.peerPid === peerId && this.isPhase('confirm')) this.set({emoji})
      }
      welcome.onMessage = async (message, {peerId}) => {
        if (this.view.phase !== 'confirm' || this.processingWelcome || peerId !== this.peerPid || !isSealedWelcome(message)) return
        this.processingWelcome = true
        try {
          if (!this.peerHello) throw new Error('No key exchange')
          const transcript = await pairingTranscriptHash(this.pub, me.deviceId, this.peerHello.pub, this.peerHello.device)
          const k = await hkdf(await ecdhSecret(this.kp, this.peerHello.pub), `pairing/v1/${transcript}`)
          const decoded = JSON.parse(new TextDecoder().decode(await open(k, message.sealed))) as unknown
          if (!isPairingPayload(decoded) || decoded.hostDevice !== this.peerHello.device || decoded.guestDevice !== me.deviceId) throw new Error('Invalid pairing payload')
          const pairId = await this.storePair(decoded.secret, this.peerHello)
          const space = getSpace(pairId)
          await space?.ready
          this.set({phase: 'done', pairId})
          this.leave(1500)
        } catch (e) {
          this.set({phase: 'error', error: (e as Error).message})
        } finally {
          this.processingWelcome = false
        }
      }
      decline.onMessage = (_message, {peerId}) => {
        if (peerId === this.peerPid && !this.processingWelcome && this.view.phase === 'confirm') this.set({phase: 'declined'})
      }
    } else {
      hello.onMessage = async (h, {peerId}) => {
        if (this.view.phase !== 'waiting' || this.peerPid || !isPairingHello(h) || h.device === me.deviceId) return
        this.peerHello = h
        this.peerPid = peerId
        key.send(myHello, {target: peerId})
        this.set({phase: 'request', peer: {name: h.name, emoji: h.emoji, device: h.device}})
        const emoji = await fingerprintEmoji(this.pub, h.pub, me.deviceId, h.device)
        if (this.peerPid === peerId && this.isPhase('request')) this.set({emoji})
      }
      room.onPeerLeave = pid => {
        if (pid === this.peerPid && this.view.phase === 'request') {
          this.peerHello = null
          this.peerPid = null
          this.set({phase: 'waiting', peer: undefined, emoji: undefined})
        }
      }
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
    this.accepting = true
    try {
      const pairs = identity.get().pairs
      const existing = pairs.find(p => p.id === restorePairId) ?? pairs.find(p => p.peerDevice === h.device)
      const secret = existing?.secret ?? toB64(crypto.getRandomValues(new Uint8Array(32)))
      const transcript = await pairingTranscriptHash(this.pub, identity.get().deviceId, h.pub, h.device)
      const k = await hkdf(await ecdhSecret(this.kp, h.pub), `pairing/v1/${transcript}`)
      const payload = {secret, mode: this.mode, since: this.since, hostDevice: identity.get().deviceId, guestDevice: h.device}
      const sealed = await seal(k, new TextEncoder().encode(JSON.stringify(payload)))
      if (this.peerPid !== pid || this.view.phase !== 'request' || !this.room) return
      await this.act.welcome.send({sealed}, {target: pid})
      if (this.peerPid !== pid || !this.room) return
      const pairId = await this.storePair(secret, h)
      const space = getSpace(pairId)
      await space?.ready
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
    this.peerHello = null
    this.peerPid = null
    this.set({phase: 'waiting', peer: undefined, emoji: undefined})
  }

  private async storePair(secret: string, h: PairingHello) {
    const id = await hkdfHex(fromB64(secret), 'id', 16)
    addPair({id, secret, peerDevice: h.device, peerName: h.name, createdAt: Date.now()})
    // Done here rather than in the UI: on first pairing the Pair screen unmounts as soon as the pair exists.
    settings.set({activePairId: id})
    toast({title: 'Paired! 🎉', body: `You and ${h.name || 'your pair'} are connected`, icon: '💞'})
    ensureNotifyPermission()
    return id
  }

  leave(delay = 0) {
    const r = this.room
    this.room = null
    this.peerPid = null
    setTimeout(() => r?.leave(), delay)
  }
}
