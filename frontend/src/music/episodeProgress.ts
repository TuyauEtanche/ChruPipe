/**
 * Per-episode listening progress, kept on this device (podcasts only).
 *
 * Updates happen in memory many times a second; localStorage is written at
 * most every FLUSH_EVERY_MS, plus when playback pauses, changes episode or
 * the page hides (see player.ts). Unit tested in episodeProgress.test.ts.
 */
export interface EpisodeProgress {
  /** Seconds listened to */
  position: number
  duration: number
  /** When it was last updated (ms) */
  at: number
  /** Finished: resuming starts from the beginning */
  done: boolean
}

export const PROGRESS_KEY = 'chrupipe-episode-progress'
export const FLUSH_EVERY_MS = 15_000
/** Oldest entries are dropped past this many episodes */
export const MAX_EPISODES = 500
/** Not worth resuming before this many seconds */
export const MIN_RESUME_S = 5
/** An episode counts as finished this close to its end */
export const DONE_REMAINING_S = 20
export const DONE_FRACTION = 0.97

export function isFinished(position: number, duration: number): boolean {
  if (!(duration > 0) || !Number.isFinite(position)) return false
  return duration - position <= DONE_REMAINING_S || position / duration >= DONE_FRACTION
}

export interface ProgressStore {
  get(id: string): EpisodeProgress | undefined
  /** Where to resume `id`: 0 when unknown, too early, or finished */
  resumePosition(id: string): number
  record(id: string, position: number, duration: number): void
  markDone(id: string): void
  forget(id: string): void
  /** Writes to storage now if anything changed */
  flush(): void
  /** Writes to storage only if FLUSH_EVERY_MS passed since the last write */
  flushIfDue(): void
  all(): Record<string, EpisodeProgress>
}

interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export function createProgressStore(
  storage: StorageLike | null,
  now: () => number = Date.now,
): ProgressStore {
  let map = new Map<string, EpisodeProgress>()
  let dirty = false
  let lastWrite = 0

  if (storage) {
    try {
      const raw = storage.getItem(PROGRESS_KEY)
      const parsed = raw ? JSON.parse(raw) : null
      if (parsed && typeof parsed === 'object') {
        for (const [id, v] of Object.entries(parsed as Record<string, EpisodeProgress>)) {
          if (v && Number.isFinite(v.position) && Number.isFinite(v.at)) {
            map.set(id, {
              position: Math.max(0, v.position),
              duration: Number.isFinite(v.duration) ? v.duration : 0,
              at: v.at,
              done: v.done === true,
            })
          }
        }
      }
    } catch { /* unreadable: start empty */ }
  }

  const trim = () => {
    if (map.size <= MAX_EPISODES) return
    const keep = [...map.entries()].sort((a, b) => b[1].at - a[1].at).slice(0, MAX_EPISODES)
    map = new Map(keep)
  }

  const write = () => {
    if (!dirty) return
    dirty = false
    lastWrite = now()
    if (!storage) return
    try { storage.setItem(PROGRESS_KEY, JSON.stringify(Object.fromEntries(map))) } catch { /* full or blocked */ }
  }

  return {
    get: id => map.get(id),
    resumePosition(id) {
      const p = map.get(id)
      if (!p || p.done || p.position < MIN_RESUME_S) return 0
      return p.position
    },
    record(id, position, duration) {
      if (!id || !Number.isFinite(position) || position < 0) return
      const dur = Number.isFinite(duration) && duration > 0 ? duration : (map.get(id)?.duration ?? 0)
      map.set(id, { position, duration: dur, at: now(), done: isFinished(position, dur) })
      dirty = true
      trim()
    },
    markDone(id) {
      const p = map.get(id)
      if (!p) return
      map.set(id, { ...p, done: true, at: now() })
      dirty = true
    },
    forget(id) {
      if (map.delete(id)) dirty = true
    },
    flush: write,
    flushIfDue() {
      if (dirty && now() - lastWrite >= FLUSH_EVERY_MS) write()
    },
    all: () => Object.fromEntries(map),
  }
}

function browserStorage(): StorageLike | null {
  try {
    return typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function' ? localStorage : null
  } catch {
    return null
  }
}

/** The app-wide instance */
export const episodeProgress = createProgressStore(browserStorage())
