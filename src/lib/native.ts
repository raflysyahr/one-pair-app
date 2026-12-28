import {registerPlugin, type PluginListenerHandle} from '@capacitor/core'
import {isNative} from './platform'

/** Bridge to android/app/src/main/java/app/onepair/p2p/OnePairNativePlugin.java */
type OnePairNative = {
  show(o: {id: number; title: string; body: string; route?: string}): Promise<void>
  showCall(o: {name: string; video: boolean; pairId: string; callId: string}): Promise<void>
  cancelCall(): Promise<void>
  markCallHandled(o: {callId: string}): Promise<void>
  setActivePairIds(o: {pairIdsJson: string}): Promise<void>
  subscribeToTopic(o: {topic: string}): Promise<void>
  unsubscribeFromTopic(o: {topic: string}): Promise<void>
  clearMessages(): Promise<void>
  setKeepAliveEnabled(o: {enabled: boolean}): Promise<void>
  startKeepAlive(o?: {callAudio?: boolean; callVideo?: boolean; preserveCallMedia?: boolean}): Promise<void>
  stopKeepAlive(): Promise<void>
  batteryStatus(): Promise<{unrestricted: boolean; serviceRunning: boolean; callMediaTypesReady: boolean; lastStartError: string | null}>
  openBatteryOptimizationSettings(): Promise<void>
  callAlertStatus(): Promise<{notificationsEnabled: boolean; fullScreenIntentAllowed: boolean; callChannelEnabled: boolean; callChannelHighPriority: boolean; ready: boolean}>
  fcmDiagnostics(): Promise<{messageEvent: string; messageAt: number; topicEvent: string; topicAt: number; notificationEvent: string; notificationAt: number; callId: string; callEvent: string; callAt: number; serviceEvent: string; serviceAt: number; activePairCount: number; notificationsEnabled: boolean; callChannelImportance: number; keepAliveRunning: boolean}>
  openCallAlertSettings(): Promise<void>
  saveFile(o: {name: string; mime: string; data: string}): Promise<{saved: boolean}>
  encryptStorage(o: {plain: string}): Promise<{data: string}>
  decryptStorage(o: {data: string}): Promise<{plain: string}>
  addListener(event: 'callAction', fn: (e: {action: 'answer' | 'decline' | 'show'; pairId?: string}) => void): Promise<PluginListenerHandle>
  setPipState(o: {active: boolean; width: number; height: number; left: number; top: number; right: number; bottom: number; viewportWidth: number}): Promise<void>
  addListener(event: 'pipModeChanged', fn: (e: {inPip: boolean; transitioning: boolean}) => void): Promise<PluginListenerHandle>
  addListener(event: 'openRoute', fn: (e: {route: string}) => void): Promise<PluginListenerHandle>
}

const plugin = registerPlugin<OnePairNative>('OnePairNative')
export const nativeBridge: OnePairNative | null = isNative ? plugin : null
