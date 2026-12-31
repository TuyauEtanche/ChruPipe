/**
 * Lines about the live connection for a diagnostics log, to learn whether an
 * iPhone keeps it while music plays with the screen locked. The app says where
 * they go (setConnectionLogger). Never pass ids, titles or device names: the
 * log gets pasted in messages.
 */
type Logger = (event: string, details?: Record<string, unknown> | string) => void

/** The log only keeps a few hundred lines */
const EVENT_EVERY_MS = 10_000

let logger: Logger | null = null
let lastEvent = -Infinity

export function setConnectionLogger(fn: Logger | null) {
  logger = fn
  lastEvent = -Infinity
}

export function logConnection(event: string, details?: Record<string, unknown> | string) {
  logger?.(event, details)
}

/** Something arrived from the server: noted only while the page is hidden, at most once every 10 s */
export function logConnectionEvent(kind: 'snapshot' | 'command') {
  if (!logger || document.visibilityState !== 'hidden') return
  const now = Date.now()
  if (now - lastEvent < EVENT_EVERY_MS) return
  lastEvent = now
  logger('connect event', { kind })
}
