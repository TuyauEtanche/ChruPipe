/**
 * A small log of what the Music player and the browser did (play, pause,
 * seek, song changes, the screen locking...), kept on this device so a
 * problem that only happens on a phone can be looked at afterwards.
 * Settings → Player → "Music diagnostics" copies it.
 */
const KEY = 'chrupipe-music-log'
const MAX_ENTRIES = 300

export type LogEntry = [time: string, event: string, details?: string]

let entries: LogEntry[] | null = null

function load(): LogEntry[] {
  if (entries) return entries
  try {
    const raw = localStorage.getItem(KEY)
    entries = raw ? (JSON.parse(raw) as LogEntry[]) : []
  } catch {
    entries = []
  }
  return entries
}

let saveTimer: ReturnType<typeof setTimeout> | null = null
function save() {
  if (saveTimer) return
  saveTimer = setTimeout(() => {
    saveTimer = null
    try { localStorage.setItem(KEY, JSON.stringify(load())) } catch { /* full or private mode */ }
  }, 500)
}

function clock(d = new Date()): string {
  return d.toTimeString().slice(0, 8) + '.' + String(d.getMilliseconds()).padStart(3, '0')
}

export function musicLog(event: string, details?: Record<string, unknown> | string) {
  const list = load()
  const text = details == null ? undefined
    : typeof details === 'string' ? details
    : Object.entries(details).map(([k, v]) => `${k}=${typeof v === 'number' ? Math.round(v * 10) / 10 : String(v)}`).join(' ')
  list.push(text ? [clock(), event, text] : [clock(), event])
  if (list.length > MAX_ENTRIES) list.splice(0, list.length - MAX_ENTRIES)
  save()
}

export function musicLogEntries(): LogEntry[] {
  return [...load()]
}

export function clearMusicLog() {
  entries = []
  try { localStorage.removeItem(KEY) } catch { /* ignore */ }
}

/** The log as text to paste in a message */
export function musicLogText(): string {
  const nav = typeof navigator === 'undefined' ? undefined : navigator as Navigator & { standalone?: boolean }
  const standalone = nav?.standalone
    ?? (typeof matchMedia === 'function' ? matchMedia('(display-mode: standalone)').matches : 'unknown')
  const header = [
    `StaveCast ${__APP_VERSION__} ${__GIT_SHA__}`,
    nav?.userAgent ?? 'unknown browser',
    `home screen app=${standalone}`,
  ]
  return [...header, ...load().map(e => e.join('  '))].join('\n')
}
