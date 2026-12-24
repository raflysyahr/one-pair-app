import type {CallPhase} from './call'

/** Call media is acquired during outgoing ringing, not only after the peer answers. */
export const needsCallMediaForegroundService = (phase: CallPhase) =>
  phase === 'outgoing' || phase === 'active'
