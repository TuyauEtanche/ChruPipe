/**
 * The live library (#162): the server's snapshot carries a number per part of the profile's
 * library, which goes up with each change. This turns a changed number into a refresh of that
 * part. A feature adds a topic with one line on the server (LibraryTopic.kt) and one here in
 * LIBRARY_TOPICS, then registers its refresh with onLibraryChange (registry.ts).
 * No data travels here and no feature code is imported.
 */
import { api } from '../api/client'
import { getDeviceId } from './device'
import { publishLibraryChange } from './registry'
import type { LibraryVersions } from './types'

export const LIBRARY_TOPICS = [
  'history', 'watchlist', 'playlists', 'subscriptions', 'popularHidden', 'hiddenVideos',
  'musicLikes', 'musicPlaylists', 'musicArtists', 'musicSaved', 'podcastFollows', 'podcastProgress',
] as const
export type LibraryTopic = (typeof LIBRARY_TOPICS)[number]

/** A first snapshot this long after starting: what is on screen was loaded without it */
export const LATE_FIRST_MS = 10_000
/** Notices this close together become one refresh */
export const GATHER_MS = 300
/** A topic is refreshed at most this often */
export const APART_MS = 2_000

export interface LibraryNoticesOptions {
  deviceId: () => string
  now: () => number
  /** Runs later; returns how to cancel */
  schedule: (run: () => void, ms: number) => () => void
  isVisible: () => boolean
  publish?: (topic: LibraryTopic) => void
}

export function createLibraryNotices({ deviceId, now, schedule, isVisible, publish = publishLibraryChange }: LibraryNoticesOptions) {
  let seen: LibraryVersions | null = null
  let startedAt = now()
  const pending = new Set<LibraryTopic>()
  const timers = new Map<LibraryTopic, () => void>()
  const lastRun = new Map<LibraryTopic, number>()

  function arrange(topic: LibraryTopic) {
    // While the page is hidden, only remember: background tabs then cost nothing
    if (timers.has(topic) || !isVisible()) return
    const last = lastRun.get(topic)
    const wait = last === undefined ? GATHER_MS : Math.max(GATHER_MS, last + APART_MS - now())
    timers.set(topic, schedule(() => {
      timers.delete(topic)
      if (!isVisible() || !pending.delete(topic)) return
      lastRun.set(topic, now())
      publish(topic)
    }, wait))
  }

  function want(topic: LibraryTopic) {
    pending.add(topic)
    arrange(topic)
  }

  /** Call when the page shows again */
  function shown() {
    pending.forEach(arrange)
  }

  return {
    shown,

    /** A snapshot arrived. Different, not higher: a restarted server begins its numbers again. */
    noticed(library: LibraryVersions | null | undefined) {
      if (!library) return // an older server
      const before = seen
      seen = library
      if (!before) {
        if (now() - startedAt > LATE_FIRST_MS) LIBRARY_TOPICS.forEach(want)
        return
      }
      if (before.start !== library.start) {
        LIBRARY_TOPICS.forEach(want)
        return
      }
      for (const topic of LIBRARY_TOPICS) {
        const was = before.topics[topic]?.n ?? 0
        const is = library.topics[topic]?.n ?? 0
        if (is === was) continue
        // This device's own change: the screen that made it already updated itself
        if (is === was + 1 && library.topics[topic]?.by === deviceId()) continue
        want(topic)
      }
    },

    /** Begins afresh; returns how to stop */
    start(): () => void {
      seen = null
      startedAt = now()
      const visible = () => { if (document.visibilityState === 'visible') shown() }
      document.addEventListener('visibilitychange', visible)
      return () => {
        document.removeEventListener('visibilitychange', visible)
        timers.forEach(cancel => cancel())
        timers.clear()
        pending.clear()
        lastRun.clear()
        seen = null
      }
    },
  }
}

export const libraryNotices = createLibraryNotices({
  deviceId: getDeviceId,
  now: () => Date.now(),
  schedule: (run, ms) => {
    const timer = setTimeout(run, ms)
    return () => clearTimeout(timer)
  },
  isVisible: () => document.visibilityState !== 'hidden',
})

// Says who made a change, so this device doesn't refresh for its own. Never used for access.
try {
  api.defaults.headers.common['X-Device-Id'] = getDeviceId()
} catch { /* a test's stand-in for the client */ }
