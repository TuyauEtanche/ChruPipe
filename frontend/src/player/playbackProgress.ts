/**
 * Where the player keeps how far each episode was listened to. The player owns
 * this interface; the podcast side provides the implementation (registered in
 * App.tsx), so the player imports nothing from features/.
 */
import { musicLog } from './diagnostics'

export interface PlaybackProgress {
  /** Undefined when nothing is kept for `id`; the player reads nothing else from it */
  get(id: string): unknown
  /** Where to resume `id`, in seconds (0: from the start) */
  resumePosition(id: string): number
  record(id: string, position: number, duration: number): void
  markDone(id: string): void
  flush(): void
  flushIfDue(): void
}

/** Keeps nothing: playback matters more than progress, so a missing keeper never throws */
const none: PlaybackProgress = {
  get: () => undefined,
  resumePosition: () => 0,
  record() {},
  markDone() {},
  flush() {},
  flushIfDue() {},
}

let keeper: PlaybackProgress | null = null
let warned = false

export function setPlaybackProgress(p: PlaybackProgress) { keeper = p }

export function playbackProgress(): PlaybackProgress {
  if (keeper) return keeper
  if (!warned) {
    warned = true
    musicLog('no progress keeper')
  }
  return none
}
