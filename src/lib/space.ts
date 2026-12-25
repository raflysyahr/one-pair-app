import * as Y from 'yjs'
import {IndexeddbPersistence} from 'y-indexeddb'
import {joinRoom, type Room, type MessageAction} from 'trystero'
import {hkdf, hkdfHex, hmacHex, timingSafeEqual} from './crypto'
import {identity, type PairRecord, type Profile} from './identity'
import {normalizeProfile} from './profile-validation'
import {iceServers} from './settings'
import {getMedia, hasMedia, pinMediaReferences, putMedia} from './idb'
import {isValidYjsStateVector, isValidYjsUpdate} from './backup-validation'
import {fromB64, todayKey, toHex, uid} from './util'
import {CallController} from './call'
import {ConnectionEpoch} from './connection-lifecycle'
import {withPairDatabaseLock} from './pair-database-lock'
import {isPairDatabaseRetired} from './pair-database-retirement'
import {ReconnectBackoff} from './reconnect-backoff'
import {PeerAdmission} from './peer-admission'
import {P2PSessionGuard} from './session-authorization'
import {MediaTransferGuard} from './media-transfer-guard'
import {P2PMediaMemoryBudget} from './p2p-media-memory-budget'
import {P2PMediaTransferGate} from './p2p-media-transfer-gate'
import {P2PProtocolStateMachine} from './protocol-state-machine'
import {isCallSignalPayload, isPeerHandshakeHello, isPeerHandshakeProof, isMediaId, isMediaMetadata, isMediaRequest, isPresencePayload, isP2POutboundPayload, MAX_MEDIA_BYTES, MAX_STATE_VECTOR_BYTES, MAX_UPDATE_BYTES, P2PRateGuard, toBinary} from './p2p-validation'
import type {
  DailyEntry,
  DailyPhoto,
  ListItem,
  Loc,
  Mood,
  Msg,
  Note,
  Presence,
  SpaceMeta,
  SpecialDay,
  Stroke
} from './types'

export const APP_ID = 'onepair-p2p-v1'

export type ConnState = 'offline' | 'searching' | 'online'

/** Delete one pair's persisted Yjs document under the cross-tab database lock. */
export const deleteSpaceDatabase = (pairId: string) =>
  withPairDatabaseLock(pairId, () => new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase(`onepair-${pairId}`)
    req.onsuccess = () => resolve()
    req.onerror = () => reject(req.error ?? new Error('Could not delete local space database'))
    req.onblocked = () => reject(new Error('Local space database is still in use. Close other OnePair tabs and try again.'))
  }))

type Listener = () => void
type IncomingListener = (m: Msg) => void

export class Space {
  pair: PairRecord
  readonly doc = new Y.Doc()
  persistence!: IndexeddbPersistence
  readonly ready: Promise<void>
  readonly call: CallController

  // shared collections
  readonly meta = this.doc.getMap<unknown>('meta')
  readonly profiles = this.doc.getMap<Profile & {ts: number}>('profiles')
  readonly messages = this.doc.getArray<Msg>('messages')
  readonly reactions = this.doc.getMap<Record<string, string>>('reactions')
  readonly deleted = this.doc.getMap<boolean>('deleted')
  readonly reads = this.doc.getMap<number>('reads')
  readonly lastSeen = this.doc.getMap<number>('lastSeen')
  readonly days = this.doc.getMap<SpecialDay>('days')
  readonly lists = this.doc.getMap<ListItem>('lists')
  readonly notes = this.doc.getMap<Note>('notes')
  readonly moods = this.doc.getMap<Mood>('moods')
  readonly moodLog = this.doc.getArray<Mood & {by: string}>('moodLog')
  readonly daily = this.doc.getMap<DailyEntry>('daily')
  readonly photos = this.doc.getMap<DailyPhoto>('photos')
  readonly games = this.doc.getMap<unknown>('games')
  readonly doodle = this.doc.getArray<Stroke>('doodle')
  readonly locations = this.doc.getMap<Loc>('locations')

  // live (non-persisted) state
  conn: ConnState = 'offline'
  peerId: string | null = null
  peerTyping = false
  peerPresence: Presence = {}
  transfers = new Map<string, number>() // mediaId -> progress 0..1
  version = 0

  private room: Room | null = null
  private secret: Uint8Array
  private listeners = new Set<Listener>()
  private incoming = new Set<IncomingListener>()
  private act!: {
    sv: MessageAction<Uint8Array>
    up: MessageAction<Uint8Array>
    media: MessageAction<Uint8Array>
    need: MessageAction<string[]>
    typing: MessageAction<boolean>
    presence: MessageAction<Presence>
    call: MessageAction<Record<string, string | boolean | number>>
  }
  private typingTimer?: ReturnType<typeof setTimeout>
  private needTimer?: ReturnType<typeof setTimeout>
  private requested = new Set<string>()
  private myPresence: Presence = {}
  private destroyPromise: Promise<void> | null = null
  private destroyed = false
  private readonly connectionEpoch = new ConnectionEpoch()
  private connectPromise: Promise<void> | null = null
  private disconnectPromise: Promise<void> | null = null
  private reconnectPromise: Promise<void> | null = null
  private readonly reconnectBackoff = new ReconnectBackoff()
  private mediaRequestTimers = new Set<ReturnType<typeof setTimeout>>()
  private readonly mediaMemory = new P2PMediaMemoryBudget()
  private readonly mediaTransferGate = new P2PMediaTransferGate(2)
  private readonly pinnedMediaReferences = new Set<string>()
  private mediaReferenceSync: Promise<void> = Promise.resolve()

  constructor(pair: PairRecord) {
    this.pair = pair
    this.secret = fromB64(pair.secret)
    this.ready = withPairDatabaseLock(pair.id, async () => {
      // Opening and deleting the same pair database are serialized across tabs.
      if (this.destroyed || isPairDatabaseRetired(pair.id)) return
      this.persistence = new IndexeddbPersistence(`onepair-${pair.id}`, this.doc)
      await this.persistence.whenSynced
    }).then(async () => {
      if (this.destroyed || isPairDatabaseRetired(pair.id)) return
      // A reference-index failure must never prevent the pair document from loading;
      // it only disables future reclamation, which remains globally disabled.
      await this.syncMediaReferences().catch(() => {})
    })
    this.call = new CallController(this)

    this.doc.on('update', (update: Uint8Array, origin: unknown) => {
      if (origin !== 'remote' && this.canSendToPeer() && isP2POutboundPayload('up', update)) this.act?.up.send(update, {target: this.peerId!}).catch(() => {})
      if (origin === 'remote') this.scheduleNeedCheck()
      // Record media references from local, remote, import, and persisted Yjs changes.
      // The index is append-only; deletions never release a pin automatically.
      void this.syncMediaReferences().catch(() => {})
      this.bump()
    })

    this.messages.observe(ev => {
      if (ev.transaction.origin !== 'remote') return
      ev.changes.added.forEach(item => item.content.getContent().forEach(m => this.incoming.forEach(f => f(m as Msg))))
    })
  }

  get me() {
    return identity.get().deviceId
  }

  get peer() {
    return this.pair.peerDevice
  }

  // ---------- subscriptions ----------

  bump = () => {
    this.version++
    this.listeners.forEach(f => f())
  }

  subscribe = (f: Listener) => {
    this.listeners.add(f)
    return () => {
      this.listeners.delete(f)
    }
  }

  onIncoming(f: IncomingListener) {
    this.incoming.add(f)
    return () => this.incoming.delete(f)
  }

  // ---------- networking ----------

  /** Outbound actions are allowed only for the currently admitted, online peer session. */
  private canSendToPeer(peerId = this.peerId, generation = this.connectionEpoch.current()) {
    return !!peerId && this.isCurrentConnection(generation) && this.online &&
      this.peerId === peerId && !!this.room
  }

  async connect() {
    if (this.disconnectPromise) await this.disconnectPromise
    if (this.room) return
    if (this.connectPromise) return this.connectPromise
    const generation = this.connectionEpoch.begin()
    const pending = this.connectInternal(generation)
    this.connectPromise = pending
    try {
      await pending
    } finally {
      if (this.connectPromise === pending) this.connectPromise = null
    }
  }

  private isCurrentConnection(generation: number) {
    return !this.destroyed && this.connectionEpoch.isCurrent(generation)
  }

  private async connectInternal(generation: number) {
    await this.ready
    if (!this.isCurrentConnection(generation) || isPairDatabaseRetired(this.pair.id)) return
    const [roomId, password, authKey] = await Promise.all([
      hkdfHex(this.secret, 'room', 20),
      hkdfHex(this.secret, 'sdp', 32),
      hkdf(this.secret, 'auth')
    ])
    if (!this.isCurrentConnection(generation)) return
    const me = this.me
    const peer = this.peer
    const admission = new PeerAdmission()
    const protocol = new P2PProtocolStateMachine()
    const sessionGuard = new P2PSessionGuard()
    let sessionGuardToken: number | null = null
    const traffic = new P2PRateGuard()
    const mediaGuard = new MediaTransferGuard()

    this.conn = 'searching'
    this.bump()

    const room = joinRoom(
      {appId: APP_ID, password, rtcConfig: {iceServers: iceServers()}, maxReceiveBytes: MAX_MEDIA_BYTES + 1024 * 1024},
      roomId,
      {
        handshakeTimeoutMs: 15000,
        // Mutual challenge-response: only the device holding the pair secret can join.
        onPeerHandshake: async (pid, send, receive) => {
          // Admit only one authenticated remote peer at a time. A second tab/device
          // cannot race the active peer or receive shared document/actions.
          if (!this.isCurrentConnection(generation) || !admission.begin(pid) || !protocol.begin(pid, generation)) {
            admission.fail(pid)
            throw new Error('another peer is already connecting')
          }
          try {
            const myNonce = toHex(crypto.getRandomValues(new Uint8Array(16)))
            await send({nonce: myNonce, device: me})
            const {data: hello} = await receive()
            if (!this.isCurrentConnection(generation)) throw new Error('connection session expired')
            if (!isPeerHandshakeHello(hello) || hello.device !== peer) throw new Error('unknown device')
            const h = hello
            const responseMac = await hmacHex(authKey, `${h.nonce}|${me}`)
            if (!this.isCurrentConnection(generation)) throw new Error('connection session expired')
            await send({mac: responseMac})
            const {data: proof} = await receive()
            if (!this.isCurrentConnection(generation)) throw new Error('connection session expired')
            const expected = await hmacHex(authKey, `${myNonce}|${peer}`)
            if (!isPeerHandshakeProof(proof) || !timingSafeEqual(proof.mac, expected)) throw new Error('bad proof')
            if (!this.isCurrentConnection(generation) || !admission.complete(pid) || !protocol.admit(pid, generation)) throw new Error('peer admission expired')
          } catch (error) {
            admission.leave(pid)
            protocol.fail(pid, generation)
            throw error
          }
        }
      }
    )
    this.room = room

    this.act = {
      sv: room.makeAction<Uint8Array>('sv'),
      up: room.makeAction<Uint8Array>('up'),
      media: room.makeAction<Uint8Array>('media'),
      need: room.makeAction<string[]>('need'),
      typing: room.makeAction<boolean>('typing'),
      presence: room.makeAction<Presence>('presence'),
      call: room.makeAction<Record<string, string | boolean | number>>('call')
    }

    this.act.sv.onMessage = (sv, {peerId}) => {
      if (!this.isCurrentConnection(generation) || !admission.isActive(peerId) || peerId !== this.peerId || !sessionGuard.authorize(peerId, generation, 'sv') || !protocol.isOnline(peerId, generation)) return
      const vector = toBinary(sv, MAX_STATE_VECTOR_BYTES)
      if (!vector || !traffic.allow('sv', vector.byteLength) || !isValidYjsStateVector(vector)) return
      try {
        const response = Y.encodeStateAsUpdate(this.doc, vector)
        // Do not let a valid but very old state vector trigger an unbounded response.
        if (isP2POutboundPayload('up', response) && this.canSendToPeer(peerId, generation)) this.act.up.send(response, {target: peerId})
      } catch {
        // Ignore malformed state vectors from the remote peer.
      }
    }
    this.act.up.onMessage = (up, {peerId}) => {
      if (!this.isCurrentConnection(generation) || !admission.isActive(peerId) || peerId !== this.peerId || !sessionGuard.authorize(peerId, generation, 'up') || !protocol.isOnline(peerId, generation)) return
      const update = toBinary(up, MAX_UPDATE_BYTES)
      if (!update || !traffic.allow('up', update.byteLength) || !isValidYjsUpdate(update, MAX_UPDATE_BYTES)) return
      try {
        Y.applyUpdate(this.doc, update, 'remote')
      } catch {
        // A malformed update must not crash the receive loop.
      }
    }

    this.act.media.onReceiveProgress = (p, {peerId, metadata}) => {
      if (!this.isCurrentConnection(generation) || !admission.isActive(peerId) || peerId !== this.peerId || !sessionGuard.authorize(peerId, generation, 'media') || !protocol.isOnline(peerId, generation)) return
      if (!Number.isFinite(p) || p < 0 || p > 1 || !traffic.allow('media-progress')) return
      if (!isMediaMetadata(metadata) || !mediaGuard.observe(metadata)) return
      const progress = mediaGuard.updateProgress(metadata.id, p)
      if (progress === null) return
      this.transfers.set(metadata.id, progress)
      this.bump()
    }
    this.act.media.onMessage = async (data, {peerId, metadata}) => {
      if (!this.isCurrentConnection(generation) || !admission.isActive(peerId) || peerId !== this.peerId || !sessionGuard.authorize(peerId, generation, 'media') || !protocol.isOnline(peerId, generation)) return
      if (!isMediaMetadata(metadata) || !mediaGuard.observe(metadata)) return
      const token = sessionGuardToken
      if (token === null) return
      const releaseTransfer = this.mediaTransferGate.acquire('in', metadata.id)
      if (!releaseTransfer) return
      try {
        const bytes = toBinary(data, MAX_MEDIA_BYTES)
        if (!bytes || !traffic.allow('media', bytes.byteLength)) return
        const releaseMemory = this.mediaMemory.acquire(bytes.byteLength)
        if (!releaseMemory) return
        try {
          const stored = await putMedia(
            metadata.id,
            new Blob([bytes as BlobPart], {type: metadata.mime}),
            metadata.name ?? undefined,
            () => this.isCurrentConnection(generation) && peerId === this.peerId && sessionGuard.isCurrent(peerId, generation, token)
          )
          if (!stored || !this.isCurrentConnection(generation) || peerId !== this.peerId || !sessionGuard.isCurrent(peerId, generation, token)) return
          if (!mediaGuard.complete(metadata.id)) return
          this.transfers.delete(metadata.id)
          this.requested.delete(metadata.id)
          this.bump()
        } finally {
          releaseMemory()
        }
      } finally {
        releaseTransfer()
      }
    }
    this.act.need.onMessage = async (ids, {peerId}) => {
      if (!this.isCurrentConnection(generation) || !admission.isActive(peerId) || peerId !== this.peerId || !sessionGuard.authorize(peerId, generation, 'need') || !protocol.isOnline(peerId, generation)) return
      if (!isMediaRequest(ids) || !traffic.allow('need', ids.length * 64)) return
      const token = sessionGuardToken
      if (token === null) return
      for (const id of ids) {
        if (!sessionGuard.isCurrent(peerId, generation, token)) return
        await this.pushMedia(id, generation, peerId, () => sessionGuard.isCurrent(peerId, generation, token))
      }
    }
    this.act.typing.onMessage = (t, {peerId}) => {
      if (!this.isCurrentConnection(generation) || !admission.isActive(peerId) || peerId !== this.peerId || !sessionGuard.authorize(peerId, generation, 'typing') || !protocol.isOnline(peerId, generation)) return
      if (typeof t !== 'boolean' || !traffic.allow('typing', 1)) return
      this.peerTyping = t
      clearTimeout(this.typingTimer)
      if (t) {
        const generation = this.connectionEpoch.current()
        this.typingTimer = setTimeout(() => {
          if (!this.isCurrentConnection(generation)) return
          this.peerTyping = false
          this.bump()
        }, 6000)
      }
      this.bump()
    }
    this.act.presence.onMessage = (p, {peerId}) => {
      if (!this.isCurrentConnection(generation) || !admission.isActive(peerId) || peerId !== this.peerId || !sessionGuard.authorize(peerId, generation, 'presence') || !protocol.isOnline(peerId, generation)) return
      if (!isPresencePayload(p) || !traffic.allow('presence', 256)) return
      this.peerPresence = p
      this.bump()
    }
    this.act.call.onMessage = (msg, {peerId}) => {
      if (!this.isCurrentConnection(generation) || !admission.isActive(peerId) || peerId !== this.peerId || !sessionGuard.authorize(peerId, generation, 'call') || !protocol.isOnline(peerId, generation)) return
      if (isCallSignalPayload(msg) && traffic.allow('call', 256)) this.call.onSignal(msg)
    }

    room.onPeerJoin = peerId => {
      if (!this.isCurrentConnection(generation) || !admission.isActive(peerId) || this.peerId) return
      if (!protocol.markOnline(peerId, generation)) return
      const token = sessionGuard.bind(peerId, generation)
      if (token === null) {
        protocol.leave(peerId, generation)
        return
      }
      sessionGuardToken = token
      this.peerId = peerId
      this.reconnectBackoff.reset()
      this.conn = 'online'
      const stateVector = Y.encodeStateVector(this.doc)
      if (isP2POutboundPayload('sv', stateVector) && this.canSendToPeer(peerId, generation)) this.act.sv.send(stateVector, {target: peerId})
      this.act.presence.send(this.myPresence, {target: peerId})
      this.scheduleNeedCheck(2500)
      this.bump()
    }
    room.onPeerLeave = peerId => {
      if (!this.isCurrentConnection(generation)) return
      if (peerId !== this.peerId) {
        // A peer can disappear while its handshake is still pending, before peerId is published.
        admission.leave(peerId)
        protocol.leave(peerId, generation)
        return
      }
      admission.leave(peerId)
      protocol.leave(peerId, generation)
      sessionGuard.invalidate(generation)
      sessionGuardToken = null
      this.cancelMediaTransfers()
      this.peerId = null
      this.peerTyping = false
      this.conn = 'searching'
      this.lastSeen.set(this.peer, Date.now())
      this.call.onPeerLeft()
      this.bump()
    }
    room.onPeerStream = (stream, peerId) => {
      if (!this.isCurrentConnection(generation) || !admission.isActive(peerId) || peerId !== this.peerId || !sessionGuard.authorize(peerId, generation, 'media') || !protocol.isOnline(peerId, generation)) return
      this.call.onRemoteStream(stream)
    }
    // Track-level events are required for tracks added after the initial stream,
    // e.g. switching an established audio call to video.
    room.onPeerTrack = (track, stream, peerId) => {
      if (!this.isCurrentConnection(generation) || !admission.isActive(peerId) || peerId !== this.peerId || !sessionGuard.authorize(peerId, generation, 'media') || !protocol.isOnline(peerId, generation)) return
      this.call.onRemoteTrack(track, stream)
    }
  }

  /** Called when the partner re-paired from a new install (same space, new device id). */
  updatePair(p: PairRecord) {
    this.pair = p
    this.reconnect()
  }

  async disconnect() {
    if (this.disconnectPromise) return this.disconnectPromise
    const pending = this.disconnectInternal()
    this.disconnectPromise = pending
    try {
      await pending
    } finally {
      if (this.disconnectPromise === pending) this.disconnectPromise = null
    }
  }

  private async disconnectInternal() {
    this.connectionEpoch.invalidate()
    this.cancelMediaTransfers()
    this.call.onPeerLeft()
    const connecting = this.connectPromise
    if (connecting) await connecting.catch(() => {})
    const r = this.room
    this.room = null
    this.peerId = null
    this.peerTyping = false
    this.peerPresence = {}
    this.transfers.clear()
    this.requested.clear()
    clearTimeout(this.typingTimer)
    clearTimeout(this.needTimer)
    for (const timer of this.mediaRequestTimers) clearTimeout(timer)
    this.mediaRequestTimers.clear()
    this.conn = 'offline'
    await r?.leave()
    this.bump()
  }

  /** Cancel visible and admitted media work when its owning peer session ends. */
  private cancelMediaTransfers() {
    this.mediaTransferGate.cancelAll()
    this.transfers.clear()
    this.requested.clear()
    for (const timer of this.mediaRequestTimers) clearTimeout(timer)
    this.mediaRequestTimers.clear()
    this.bump()
  }

  async reconnect(force = false) {
    if (this.reconnectPromise) return this.reconnectPromise
    // A user-initiated retry should not be blocked by automatic reconnect backoff.
    if (force) this.reconnectBackoff.reset()
    if (!this.reconnectBackoff.tryAcquire()) return
    const pending = (async () => {
      await this.disconnect()
      await this.connect()
    })()
    this.reconnectPromise = pending
    try {
      await pending
    } finally {
      if (this.reconnectPromise === pending) this.reconnectPromise = null
    }
  }

  get online() {
    return this.conn === 'online' && !!this.peerId
  }

  /** Derive a purpose-bound value from the pair secret (e.g. ntfy topics). */
  derive(info: string, len = 16) {
    return hkdfHex(this.secret, info, len)
  }

  rtc() {
    return this.room
  }

  sendCallSignal(msg: Record<string, string | boolean | number>) {
    if (isP2POutboundPayload('call', msg) && this.canSendToPeer()) this.act.call.send(msg, {target: this.peerId!}).catch(() => {})
  }

  setTyping(t: boolean) {
    if (isP2POutboundPayload('typing', t) && this.canSendToPeer()) this.act.typing.send(t, {target: this.peerId!}).catch(() => {})
  }

  setPresence(p: Presence) {
    const next = {...this.myPresence, ...p}
    if (!isP2POutboundPayload('presence', next)) return
    this.myPresence = next
    if (this.canSendToPeer()) this.act.presence.send(this.myPresence, {target: this.peerId!}).catch(() => {})
  }

  sendTouch(kind: string) {
    this.addMessage({kind: 'touch', text: kind})
  }

  // ---------- media ----------

  private async pushMedia(
    id: string,
    expectedGeneration = this.connectionEpoch.current(),
    expectedPeerId = this.peerId,
    sessionIsCurrent: () => boolean = () => true
  ) {
    const generation = expectedGeneration
    const peerId = expectedPeerId
    if (!peerId || !isMediaId(id) || !this.canSendToPeer(peerId, generation) || !sessionIsCurrent()) return
    const releaseTransfer = this.mediaTransferGate.acquire('out', id)
    if (!releaseTransfer) return
    try {
      const rec = await getMedia(id)
      if (!rec || !this.canSendToPeer(peerId, generation) || !sessionIsCurrent()) return
      const releaseMemory = this.mediaMemory.acquire(rec.blob.size)
      if (!releaseMemory) return
      try {
        const buf = new Uint8Array(await rec.blob.arrayBuffer())
        if (!this.canSendToPeer(peerId, generation) || !sessionIsCurrent()) return
        const metadata = {id, mime: rec.mime, name: rec.name ?? null}
        if (buf.byteLength > MAX_MEDIA_BYTES || !isP2POutboundPayload('media', metadata) || !this.canSendToPeer(peerId, generation)) return
        await this.act.media
          .send(buf, {
            target: peerId,
            metadata,
            onProgress: p => {
              if (!this.isCurrentConnection(generation) || peerId !== this.peerId || !sessionIsCurrent()) return
              this.transfers.set(id, p)
              if (p >= 1) this.transfers.delete(id)
              this.bump()
            }
          })
          .catch(() => {
            if (this.isCurrentConnection(generation) && peerId === this.peerId && sessionIsCurrent()) this.transfers.delete(id)
          })
      } finally {
        releaseMemory()
      }
    } finally {
      releaseTransfer()
    }
  }

  /** Stores a blob locally and, if the peer is online, streams it to them. */
  async addMedia(blob: Blob, name?: string) {
    const id = uid(16)
    await putMedia(id, blob, name)
    this.pushMedia(id)
    return id
  }

  private syncMediaReferences() {
    const pending = this.mediaReferenceSync.catch(() => {}).then(async () => {
      const ids = [...this.referencedMediaIds()].filter(id => !this.pinnedMediaReferences.has(id))
      if (!ids.length) return
      await pinMediaReferences(this.pair.id, ids)
      ids.forEach(id => this.pinnedMediaReferences.add(id))
    })
    this.mediaReferenceSync = pending
    return pending
  }

  referencedMediaIds() {
    const ids = new Set<string>()
    for (const m of this.messages) if (m.mediaId && !this.deleted.get(m.id)) ids.add(m.mediaId)
    for (const d of this.days.values()) if (d.mediaId) ids.add(d.mediaId)
    for (const p of this.photos.values()) ids.add(p.mediaId)
    const wp = this.meta.get('wallpaper')
    if (typeof wp === 'string' && wp) ids.add(wp)
    return ids
  }

  private collectMediaIds() {
    return this.referencedMediaIds()
  }

  private scheduleNeedCheck(delay = 1500) {
    clearTimeout(this.needTimer)
    const generation = this.connectionEpoch.current()
    this.needTimer = setTimeout(async () => {
      if (!this.isCurrentConnection(generation) || !this.peerId) return
      const peerId = this.peerId
      const missing: string[] = []
      for (const id of this.collectMediaIds()) {
        if (this.requested.has(id) || this.transfers.has(id)) continue
        if (!(await hasMedia(id))) missing.push(id)
        if (!this.isCurrentConnection(generation) || peerId !== this.peerId) return
      }
      if (missing.length && this.canSendToPeer(peerId, generation)) {
        const batch = missing.slice(0, 200)
        if (!isP2POutboundPayload('need', batch)) return
        batch.forEach(id => this.requested.add(id))
        this.act.need.send(batch, {target: peerId}).catch(() => {})
        // Keep retry timers owned by this connection so disconnect can clean them up.
        const retryTimer = setTimeout(() => {
          this.mediaRequestTimers.delete(retryTimer)
          if (this.isCurrentConnection(generation)) missing.forEach(id => this.requested.delete(id))
        }, 60_000)
        this.mediaRequestTimers.add(retryTimer)
      }
    }, delay)
  }

  // ---------- data helpers ----------

  getMeta(): SpaceMeta {
    return this.meta.toJSON() as SpaceMeta
  }

  addMessage(m: Omit<Msg, 'id' | 'from' | 'ts'> & Partial<Pick<Msg, 'ts'>>) {
    const msg: Msg = {id: uid(), from: this.me, ts: Date.now(), ...m}
    this.messages.push([msg])
    return msg
  }

  markRead() {
    const last = this.messages.length ? this.messages.get(this.messages.length - 1).ts : 0
    if ((this.reads.get(this.me) ?? 0) < last) this.reads.set(this.me, last)
  }

  unreadCount() {
    const r = this.reads.get(this.me) ?? 0
    let n = 0
    for (let i = this.messages.length - 1; i >= 0; i--) {
      const m = this.messages.get(i)
      if (m.ts <= r) break
      if (m.from !== this.me && m.kind !== 'system') n++
    }
    return n
  }

  react(msgId: string, emoji: string | null) {
    const cur = {...(this.reactions.get(msgId) ?? {})}
    if (emoji && cur[this.me] !== emoji) cur[this.me] = emoji
    else delete cur[this.me]
    this.reactions.set(msgId, cur)
  }

  setMood(mood: Mood) {
    this.doc.transact(() => {
      this.moods.set(this.me, mood)
      this.moodLog.push([{...mood, by: this.me}])
      if (this.moodLog.length > 500) this.moodLog.delete(0, this.moodLog.length - 500)
    })
  }

  answerDaily(question: string, text: string) {
    const key = todayKey()
    const cur = this.daily.get(key) ?? {q: question, answers: {}}
    this.daily.set(key, {...cur, answers: {...cur.answers, [this.me]: {text, ts: Date.now()}}})
  }

  myProfile() {
    return {...normalizeProfile(this.profiles.get(this.me), normalizeProfile(identity.get().profile)), ts: this.profiles.get(this.me)?.ts ?? 0}
  }

  peerProfile(): Profile {
    return normalizeProfile(this.profiles.get(this.peer), {name: this.pair.peerName || 'Partner', emoji: '💫'})
  }

  publishProfile(p: Profile) {
    this.profiles.set(this.me, {...normalizeProfile(p, normalizeProfile(identity.get().profile)), ts: Date.now()})
  }

  /** Full encrypted-at-rest-agnostic backup of the shared document. */
  exportUpdate() {
    return Y.encodeStateAsUpdate(this.doc)
  }

  importUpdate(u: Uint8Array) {
    Y.applyUpdate(this.doc, u, 'import')
  }

  async destroy(deleteLocalData = false) {
    if (this.destroyPromise) return this.destroyPromise
    this.destroyPromise = (async () => {
      if (!this.destroyed) {
        this.destroyed = true
        this.connectionEpoch.invalidate()
        this.call.destroy()
        clearTimeout(this.typingTimer)
        clearTimeout(this.needTimer)
        await this.disconnect()
        // Wait for any in-progress cross-tab-serialized database open to finish
        // before closing persistence and optionally deleting the database.
        await this.ready.catch(() => {})
        if (this.persistence) await this.persistence.destroy()
        this.doc.destroy()
      }

      if (deleteLocalData) {
        // A Yjs update may have queued an asynchronous media-reference pin
        // immediately before teardown. Drain that queue before the database
        // is deleted and the pair's pins can be released by unpairSpace.
        // Index failures remain non-fatal because media reclamation is disabled.
        await this.mediaReferenceSync.catch(() => {})
        await deleteSpaceDatabase(this.pair.id)
      }
    })()
    try {
      await this.destroyPromise
    } catch (error) {
      // Allow a later retry, e.g. after another tab releases the IndexedDB handle.
      this.destroyPromise = null
      throw error
    }
  }
}
