/**
 * Pure queue logic for the Music player (unit tested in queue.test.ts).
 * The queue is a list of tracks with the playing one at `index`.
 */
import type { MusicTrack } from '../types'

export type RepeatMode = 'off' | 'all' | 'one'

/** How many recently played songs the Music tab remembers */
export const RECENT_LIMIT = 30

/** Most songs kept in the queue (radio keeps adding more) */
export const QUEUE_LIMIT = 500

/**
 * The track to play after `index`, or -1 to stop. `auto` is true when the
 * song ended by itself: repeat-one replays it then, but the Next button
 * still moves on.
 */
export function nextIndex(length: number, index: number, repeat: RepeatMode, auto: boolean): number {
  if (length === 0) return -1
  if (auto && repeat === 'one') return index
  if (index + 1 < length) return index + 1
  return repeat === 'off' ? -1 : 0
}

/** The track before `index` (wraps around with repeat), or -1 */
export function previousIndex(length: number, index: number, repeat: RepeatMode): number {
  if (length === 0) return -1
  if (index > 0) return index - 1
  return repeat === 'off' ? -1 : length - 1
}

/** Puts `tracks` right after the playing one ("Play next") */
export function insertAfter(queue: MusicTrack[], index: number, tracks: MusicTrack[]): MusicTrack[] {
  const at = Math.min(Math.max(index + 1, 0), queue.length)
  return [...queue.slice(0, at), ...tracks, ...queue.slice(at)].slice(0, QUEUE_LIMIT)
}

/** Removes one track; returns the new queue and where the playing one now is */
export function removeAt(queue: MusicTrack[], index: number, remove: number): { queue: MusicTrack[]; index: number } {
  if (remove < 0 || remove >= queue.length) return { queue, index }
  const next = queue.filter((_, i) => i !== remove)
  let newIndex = index
  if (remove < index) newIndex = index - 1
  else if (remove === index) newIndex = Math.min(index, next.length - 1)
  return { queue: next, index: next.length === 0 ? -1 : newIndex }
}

/** Shuffles everything after the playing track; the playing one stays put */
export function shuffleUpcoming(queue: MusicTrack[], index: number, random: () => number = Math.random): MusicTrack[] {
  const head = queue.slice(0, index + 1)
  const rest = queue.slice(index + 1)
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[rest[i], rest[j]] = [rest[j], rest[i]]
  }
  return [...head, ...rest]
}

/** Radio songs to add: leaves out ones already coming up, so nothing repeats right away */
export function radioAdditions(queue: MusicTrack[], index: number, radio: MusicTrack[]): MusicTrack[] {
  const upcoming = new Set(queue.slice(Math.max(index, 0)).map(t => t.id))
  const seen = new Set<string>()
  return radio.filter(t => {
    if (upcoming.has(t.id) || seen.has(t.id)) return false
    seen.add(t.id)
    return true
  })
}

/** Adds a song to the front of the recently played list, once */
export function addRecent(recent: MusicTrack[], track: MusicTrack): MusicTrack[] {
  return [track, ...recent.filter(t => t.id !== track.id)].slice(0, RECENT_LIMIT)
}

/** "3:05", or "1:02:03" for long ones */
export function formatTrackTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00'
  const s = Math.floor(seconds)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = String(s % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`
}

/**
 * Which downloaded songs to keep in memory: the playing one, the next one
 * (so it starts instantly, even with the screen locked) and the one before
 * (for Previous). Everything else is freed.
 */
export function songsToKeep(queue: MusicTrack[], index: number, repeat: RepeatMode, loadedId: string | null): Set<string> {
  const keep = new Set<string>()
  if (loadedId) keep.add(loadedId)
  if (index >= 0 && index < queue.length) keep.add(queue[index].id)
  const n = nextIndex(queue.length, index, repeat, false)
  if (n >= 0) keep.add(queue[n].id)
  if (index > 0) keep.add(queue[index - 1].id)
  return keep
}
