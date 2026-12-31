export type CallDiagnosticEvent = {id: string; event: string; at: number}

const STORAGE_KEY = 'onepair.callLifecycleDiagnostics'
const MAX_EVENTS = 40

/** Store a short, privacy-safe call lifecycle timeline locally on this device. */
export const recordCallDiagnostic = (id: string, event: string) => {
  if (!id || !event) return
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : []
    const events = Array.isArray(parsed) ? parsed as CallDiagnosticEvent[] : []
    events.push({id: id.slice(0, 128), event: event.replace(/[^a-zA-Z0-9_:-]/g, '_').slice(0, 64), at: Date.now()})
    localStorage.setItem(STORAGE_KEY, JSON.stringify(events.slice(-MAX_EVENTS)))
  } catch {
    // Diagnostics must never interfere with call setup.
  }
}

export const readCallDiagnostics = (): CallDiagnosticEvent[] => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : []
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is CallDiagnosticEvent =>
      !!item && typeof item.id === 'string' && typeof item.event === 'string' && typeof item.at === 'number'
    ).slice(-MAX_EVENTS)
  } catch {
    return []
  }
}
