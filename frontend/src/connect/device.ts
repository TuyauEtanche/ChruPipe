/**
 * This device's identity for Spotify-style device playback.
 *
 * Each browser tab is its own device (two tabs on one computer are two
 * players), so the id lives in sessionStorage: it survives reloads of the
 * tab but not closing it. The name ("Chrome on Windows") and the on/off
 * switch are per browser, in localStorage.
 */

const ID_KEY = 'chrupipe-connect-device-id'
const NAME_KEY = 'chrupipe-connect-device-name'
const ENABLED_KEY = 'chrupipe-connect-enabled'

export type DeviceKind = 'computer' | 'phone' | 'tablet'

function storage(kind: 'local' | 'session'): Storage | null {
  try {
    return kind === 'local' ? window.localStorage : window.sessionStorage
  } catch {
    return null
  }
}

function randomId(): string {
  const bytes = new Uint8Array(12)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
}

export function getDeviceId(): string {
  const store = storage('session')
  const existing = store?.getItem(ID_KEY)
  if (existing && /^[A-Za-z0-9_-]{8,64}$/.test(existing)) return existing
  const id = randomId()
  store?.setItem(ID_KEY, id)
  return id
}

/** What kind of device a browser is, from its user agent */
export function deviceKind(userAgent: string, touchPoints = 0): DeviceKind {
  const ua = userAgent.toLowerCase()
  if (/ipad|tablet/.test(ua) || (ua.includes('android') && !ua.includes('mobile'))) return 'tablet'
  // iPads present themselves as Macs; they're the Macs with a touch screen
  if (ua.includes('macintosh') && touchPoints > 1) return 'tablet'
  if (/iphone|ipod|android|mobile/.test(ua)) return 'phone'
  return 'computer'
}

/** A readable default name such as "Chrome on Windows" or "Safari on iPhone" */
export function defaultDeviceName(userAgent: string, touchPoints = 0): string {
  const ua = userAgent
  const browser =
    /Edg\//.test(ua) ? 'Edge' :
    /OPR\/|Opera/.test(ua) ? 'Opera' :
    /Firefox\/|FxiOS/.test(ua) ? 'Firefox' :
    /CriOS|Chrome\//.test(ua) ? 'Chrome' :
    /Safari\//.test(ua) ? 'Safari' : 'Browser'
  const kind = deviceKind(ua, touchPoints)
  const system =
    /iPhone/.test(ua) ? 'iPhone' :
    /iPad/.test(ua) || (kind === 'tablet' && /Macintosh/.test(ua)) ? 'iPad' :
    /Android/.test(ua) ? (kind === 'tablet' ? 'Android tablet' : 'Android') :
    /Windows/.test(ua) ? 'Windows' :
    /Mac OS X|Macintosh/.test(ua) ? 'Mac' :
    /CrOS/.test(ua) ? 'Chromebook' :
    /Linux/.test(ua) ? 'Linux' : 'this device'
  return `${browser} on ${system}`
}

function thisBrowser() {
  const nav = typeof navigator === 'undefined' ? null : navigator
  return { ua: nav?.userAgent ?? '', touch: nav?.maxTouchPoints ?? 0 }
}

export function getDeviceName(): string {
  const saved = storage('local')?.getItem(NAME_KEY)?.trim()
  if (saved) return saved
  const { ua, touch } = thisBrowser()
  return defaultDeviceName(ua, touch)
}

export function saveDeviceName(name: string) {
  const trimmed = name.trim().slice(0, 40)
  if (trimmed) storage('local')?.setItem(NAME_KEY, trimmed)
  else storage('local')?.removeItem(NAME_KEY)
}

export function getDeviceKind(): DeviceKind {
  const { ua, touch } = thisBrowser()
  return deviceKind(ua, touch)
}

/** Remote playback is on unless it was turned off on this browser */
export function isConnectEnabled(): boolean {
  return storage('local')?.getItem(ENABLED_KEY) !== 'off'
}

export function saveConnectEnabled(enabled: boolean) {
  storage('local')?.setItem(ENABLED_KEY, enabled ? 'on' : 'off')
}
