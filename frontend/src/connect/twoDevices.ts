/** Knowing that two devices play at once, and when to ask about it (#162). Pure. */
import type { ConnectDevice } from './types'

export interface Playing {
  kind: 'sound' | 'video'
  title: string
  updatedAt: number
}

/** What a device is playing now, or null. With both, the one reported last. */
export function playingOn(device: Pick<ConnectDevice, 'audio' | 'state'>): Playing | null {
  const { audio, state } = device
  const sound: Playing | null = audio?.playing
    ? { kind: 'sound', title: audio.item.title, updatedAt: audio.updatedAt } : null
  const video: Playing | null = state?.playing && state.video
    ? { kind: 'video', title: state.video.title || 'A video', updatedAt: state.updatedAt } : null
  if (sound && video) return sound.updatedAt >= video.updatedAt ? sound : video
  return sound ?? video
}

interface Seen {
  enabled: boolean
  connected: boolean
  devices: ConnectDevice[]
  deviceId: string
  /** Devices of this profile in the same watch party: they are meant to play at once */
  partyDevices?: string[]
}

/** The other devices that play, the latest first */
export function othersPlaying(s: Seen): ConnectDevice[] {
  if (!s.enabled || !s.connected) return []
  return s.devices
    .filter(d => d.id !== s.deviceId && !s.partyDevices?.includes(d.id) && playingOn(d))
    .sort((a, b) => playingOn(b)!.updatedAt - playingOn(a)!.updatedAt)
}

/** How many devices play, this one included */
export function devicesPlaying(s: Seen): number {
  return s.enabled && s.connected ? s.devices.filter(d => playingOn(d) && (d.id === s.deviceId || !s.partyDevices?.includes(d.id))).length : 0
}

/** Two must have played this long: a move has both playing for a moment */
export const BAR_DELAY_MS = 2000
/** "Not now" holds until a device has been silent this long, so the gap between two videos doesn't ask again */
export const QUIET_MS = 60_000

export interface BarState {
  /** Since when there has been something to ask about */
  since: number | null
  /** Devices "Not now" was said about, each with since when it has been silent (null while it plays) */
  dismissed: Record<string, number | null>
}

export const NO_BAR: BarState = { since: null, dismissed: {} }

interface BarInput {
  now: number
  /** Nothing was chosen for the profile yet */
  unset: boolean
  herePlays: boolean
  /** Ids of the other devices that play */
  others: string[]
}

/** The next state, whether the bar shows, and when to look again without anything else changing */
export function stepBar(state: BarState, { now, unset, herePlays, others }: BarInput): { state: BarState; show: boolean; wakeAt: number | null } {
  const dismissed: BarState['dismissed'] = {}
  const wakes: number[] = []
  for (const [id, quiet] of Object.entries(state.dismissed)) {
    if (others.includes(id)) { dismissed[id] = null; continue }
    const from = quiet ?? now
    if (now - from >= QUIET_MS) continue
    dismissed[id] = from
    wakes.push(from + QUIET_MS)
  }
  const ask = unset && herePlays && others.some(id => !(id in dismissed))
  const since = ask ? state.since ?? now : null
  const show = since !== null && now - since >= BAR_DELAY_MS
  if (since !== null && !show) wakes.push(since + BAR_DELAY_MS)
  return { state: { since, dismissed }, show, wakeAt: wakes.length ? Math.min(...wakes) : null }
}

/** "Not now" for these devices */
export function dismissBar(state: BarState, others: string[]): BarState {
  const dismissed = { ...state.dismissed }
  others.forEach(id => { dismissed[id] = null })
  return { since: null, dismissed }
}
