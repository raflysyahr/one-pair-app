import {isNative, withSystemUi} from './platform'
import {withLocationFallback} from './location-fallback'
import {publishInitialFix} from './live-location-start'
import type {Space} from './space'
import {createStore} from './store'
import {haversineKm} from './util'
import {isLocationFix, isLocationPayload} from './p2p-validation'
import {AsyncResourceRegistry} from './async-resource'

type Fix = {lat: number; lng: number; acc: number}

export const getPosition = async (): Promise<Fix> => {
  const fix = await withSystemUi(getPositionRaw)
  if (!isLocationFix(fix)) throw new Error('The device returned invalid location coordinates')
  return fix
}

const getPositionRaw = async (): Promise<Fix> => {
  if (isNative) {
    const {Geolocation} = await import('@capacitor/geolocation')
    const permission = await Geolocation.checkPermissions()
    if (permission.location !== 'granted' && permission.coarseLocation !== 'granted') {
      await Geolocation.requestPermissions()
    }
    const read = async (options: {enableHighAccuracy: boolean; timeout: number; maximumAge: number}) => {
      const p = await Geolocation.getCurrentPosition(options)
      return {lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy}
    }
    return withLocationFallback(
      () => read({enableHighAccuracy: true, timeout: 12000, maximumAge: 10000}),
      () => read({enableHighAccuracy: false, timeout: 20000, maximumAge: 60000})
    )
  }
  const read = (options: PositionOptions) => new Promise<Fix>((res, rej) =>
    navigator.geolocation.getCurrentPosition(
      p => res({lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy}),
      rej,
      options
    )
  )
  return withLocationFallback(
    () => read({enableHighAccuracy: true, timeout: 12000, maximumAge: 10000}),
    () => read({enableHighAccuracy: false, timeout: 20000, maximumAge: 60000})
  )
}

// Live sharing (while the app is open). Writes are throttled by distance and time to keep the doc small.
export const liveShare = createStore({active: {} as Record<string, boolean>}, 'onepair.liveShare')

const watchers = new AsyncResourceRegistry()

export const startLiveShare = async (space: Space) => {
  const generation = watchers.begin(space.pair.id)
  liveShare.set(s => ({active: {...s.active, [space.pair.id]: false}}))
  let lastWrite = 0
  let lastFix: Fix | null = null
  let recovering = false
  const write = (f: Fix) => {
    if (!watchers.isCurrent(space.pair.id, generation)) return
    const moved = lastFix ? haversineKm(lastFix, f) * 1000 : Infinity
    if (moved < 40 && Date.now() - lastWrite < 120_000) return
    const payload = {...f, ts: Date.now(), sharing: true}
    if (!isLocationPayload(payload)) return
    lastWrite = payload.ts
    lastFix = f
    // Yjs replicates this location to the paired device over the authenticated P2P session.
    space.locations.set(space.me, payload)
  }
  const recover = () => {
    if (recovering || !watchers.isCurrent(space.pair.id, generation)) return
    recovering = true
    void getPosition().then(write).catch(() => {}).finally(() => { recovering = false })
  }

  try {
    // Publish a first fix before reporting sharing as active. A watch callback is
    // not guaranteed to fire promptly on Android when GPS is cold or unavailable.
    await publishInitialFix(getPosition, write)

    if (isNative) {
      const {Geolocation} = await import('@capacitor/geolocation')
      const id = await Geolocation.watchPosition(
        {enableHighAccuracy: true, timeout: 20000, maximumAge: 30000},
        (p, error) => {
          if (error) recover()
          else if (p) write({lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy})
        }
      )
      watchers.register(space.pair.id, generation, () => { void Geolocation.clearWatch({id}).catch(() => {}) })
    } else {
      const id = navigator.geolocation.watchPosition(
        p => write({lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy}),
        recover,
        {enableHighAccuracy: true, timeout: 20000, maximumAge: 30000}
      )
      watchers.register(space.pair.id, generation, () => navigator.geolocation.clearWatch(id))
    }
    if (watchers.isCurrent(space.pair.id, generation)) {
      liveShare.set(s => ({active: {...s.active, [space.pair.id]: true}}))
    }
  } catch (error) {
    watchers.stop(space.pair.id)
    liveShare.set(s => ({active: {...s.active, [space.pair.id]: false}}))
    space.locations.delete(space.me)
    throw error
  }
}

const stopWatch = (id: string) => watchers.stop(id)

export const stopLiveShare = (space: Space) => {
  stopWatch(space.pair.id)
  liveShare.set(s => ({active: {...s.active, [space.pair.id]: false}}))
  // Remove the precise coordinates from the shared document instead of retaining
  // an old location with sharing=false on the partner's device.
  space.locations.delete(space.me)
}

export const fmtDistance = (km: number) => (km < 1 ? `${Math.round(km * 1000)} m` : km < 100 ? `${km.toFixed(1)} km` : `${Math.round(km).toLocaleString()} km`)
