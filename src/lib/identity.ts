import {createStore} from './store'
import {nativeBridge} from './native'
import {decodeIdentityStorage, encodeIdentityStorage} from './identity-storage'
import {randomCode, uid} from './util'
import {restorePairDatabase} from './pair-database-retirement'
import {isProfile, normalizeProfile} from './profile-validation'

export type Mode = 'friends' | 'couple'
export type Profile = {name: string; emoji: string; avatar?: string}
export type PairRecord = {
  id: string
  secret: string
  peerDevice: string
  peerName: string
  createdAt: number
}

type Identity = {
  deviceId: string
  code: string
  profile: Profile
  pairs: PairRecord[]
  onboarded: boolean
  defaultMode: Mode
}

const initial: Identity = {
  deviceId: uid(16),
  code: randomCode(),
  profile: {name: '', emoji: '🙂'},
  pairs: [],
  onboarded: false,
  defaultMode: 'friends'
}
const KEY = 'onepair.identity'
const store = createStore<Identity>(initial)
let ready = false
let writeQueue = Promise.resolve()

const isIdentity = (value: unknown): value is Identity => {
  if (!value || typeof value !== 'object') return false
  const v = value as Partial<Identity>
  return typeof v.deviceId === 'string' && typeof v.code === 'string' &&
    !!v.profile && Array.isArray(v.pairs) &&
    typeof v.onboarded === 'boolean' && (v.defaultMode === 'friends' || v.defaultMode === 'couple') &&
    v.pairs.every(p => !!p && typeof p.id === 'string' && typeof p.secret === 'string')
}

const persist = () => {
  if (!ready) return
  const snapshot = store.get()
  writeQueue = writeQueue.catch(() => {}).then(async () => {
    const encoded = await encodeIdentityStorage(
      snapshot,
      !!nativeBridge,
      async plain => (await nativeBridge!.encryptStorage({plain})).data
    )
    // Replace legacy plaintext only after encryption succeeds.
    localStorage.setItem(KEY, encoded)
  })
}

type IdentityPatch = Parameters<typeof store.set>[0]
export const identity = {
  get: store.get,
  set: (patch: IdentityPatch) => {
    store.set(patch)
    persist()
  },
  subscribe: store.subscribe,
  use: store.use
}

/** Must finish before bootstrap: spaces read pair secrets synchronously from this store. */
export const prepareIdentityStorage = async () => {
  const raw = localStorage.getItem(KEY)
  const decoded = await decodeIdentityStorage<unknown>(
    raw,
    !!nativeBridge,
    async ciphertext => (await nativeBridge!.decryptStorage({data: ciphertext})).plain
  )
  if (decoded) {
    if (!isIdentity(decoded.value)) throw new Error('Stored OnePair identity has an invalid structure')
    store.set({...decoded.value, profile: normalizeProfile(decoded.value.profile, initial.profile)})
  }
  ready = true
  if (!decoded || decoded.needsMigration) {
    persist()
    await writeQueue
  }
}

export const regenerateCode = () => identity.set({code: randomCode()})
export const addPair = (p: PairRecord) => {
  // A deliberate new pairing may reuse an ID only after clearing its old tombstone.
  restorePairDatabase(p.id)
  identity.set(s => ({pairs: [...s.pairs.filter(x => x.id !== p.id), p]}))
}
export const removePair = (id: string) =>
  identity.set(s => ({pairs: s.pairs.filter(p => p.id !== id)}))
