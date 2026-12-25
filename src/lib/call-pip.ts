export type PipRect = {
  left: number
  top: number
  right: number
  bottom: number
}

export type PipStatePayload = {
  active: boolean
  width: number
  height: number
  left: number
  top: number
  right: number
  bottom: number
  viewportWidth: number
}

const finitePositive = (value: number, fallback: number) =>
  Number.isFinite(value) && value > 0 ? value : fallback

const finiteCoordinate = (value: number) =>
  Number.isFinite(value) ? value : 0

/** Build a safe PiP geometry payload from the active remote video or audio-call avatar. */
export const createPipStatePayload = (input: {
  active: boolean
  videoReady: boolean
  videoWidth: number
  videoHeight: number
  videoRect?: PipRect | null
  fallbackRect?: PipRect | null
  viewportWidth: number
}): PipStatePayload => {
  const useVideo = input.active && input.videoReady &&
    finitePositive(input.videoWidth, 0) > 0 && finitePositive(input.videoHeight, 0) > 0
  const rect = useVideo ? input.videoRect : input.fallbackRect
  const left = finiteCoordinate(rect?.left ?? 0)
  const top = finiteCoordinate(rect?.top ?? 0)
  const right = finiteCoordinate(rect?.right ?? 0)
  const bottom = finiteCoordinate(rect?.bottom ?? 0)
  const validRect = right > left && bottom > top

  return {
    active: input.active,
    width: useVideo ? input.videoWidth : 1,
    height: useVideo ? input.videoHeight : 1,
    left: validRect ? left : 0,
    top: validRect ? top : 0,
    right: validRect ? right : 0,
    bottom: validRect ? bottom : 0,
    viewportWidth: finitePositive(input.viewportWidth, 1)
  }
}

/** Keep video-call PiP ready while the caller is still ringing so answering remotely can update it in place. */
export const isCallPipEligible = (phase: 'idle' | 'outgoing' | 'incoming' | 'active', video: boolean) =>
  phase === 'active' || (phase === 'outgoing' && video)
