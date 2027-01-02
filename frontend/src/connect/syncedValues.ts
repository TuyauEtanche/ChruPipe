/**
 * Small values that follow the profile from device to device (#162). The server's rules are in
 * SyncedValuesRepository.kt. On this side:
 *  - a change works at once and offline: it is kept on this device until the server has answered it;
 *  - the newest change wins; a device says how long ago it made one, its clock isn't trusted as a date;
 *  - a change not yet sent always wins over a fetched value on this device;
 *  - only the names in SYNCED; not for queues, recent songs or podcast progress.
 * No feature code is imported here.
 */
import { useSyncExternalStore } from 'react'
import { api } from '../api/client'

const oneOf = <T extends string>(...allowed: T[]) => (value: unknown): value is T => allowed.includes(value as T)

export const SYNCED = {
  'playback.together': oneOf('one', 'both'),
  'movies.history': oneOf('on', 'off'),
}

export type SyncedName = keyof typeof SYNCED
export type SyncedValue<N extends SyncedName> = (typeof SYNCED)[N] extends (value: unknown) => value is infer T ? T : never

export const SEND_DELAY_MS = 300
export const RETRY_AFTER_FAILURE_MS = 30_000

export interface SyncedApi {
  get(profile: number): Promise<{ revision: number; values: Record<string, unknown> }>
  put(name: string, body: { profile: number; value: unknown; ageMs: number }): Promise<{ applied: boolean; value: unknown; revision: number }>
}

export interface SyncedTimers {
  schedule(run: () => void, ms: number): unknown
  cancel(handle: unknown): void
  now(): number
}

interface Change { value: unknown; changedAt: number }
interface Stored { known: Record<string, unknown>; pending: Record<string, Change> }

const storageKey = (userId: number) => `chrupipe-synced:user-${userId}`
const emptyStored = (): Stored => ({ known: {}, pending: {} })
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const isListed = (name: string): name is SyncedName => Object.prototype.hasOwnProperty.call(SYNCED, name)
// By JSON text: storage is read again between a send and its answer, so a list or object is never the same one
const sameChange = (a: Change | undefined, b: Change) =>
  a !== undefined && a.changedAt === b.changedAt && JSON.stringify(a.value) === JSON.stringify(b.value)

const defaultTimers: SyncedTimers = {
  schedule: (run, ms) => setTimeout(run, ms),
  cancel: handle => clearTimeout(handle as ReturnType<typeof setTimeout>),
  now: () => Date.now(),
}

function parseStored(text: string | null): Stored {
  const stored = emptyStored()
  let data: unknown
  try { data = JSON.parse(text ?? 'null') } catch { return stored }
  if (!isObject(data)) return stored
  if (isObject(data.known)) stored.known = data.known
  if (isObject(data.pending)) {
    for (const [name, change] of Object.entries(data.pending)) {
      if (isListed(name) && isObject(change) && typeof change.changedAt === 'number') {
        stored.pending[name] = { value: change.value, changedAt: change.changedAt }
      }
    }
  }
  return stored
}

export function createSyncedValues(
  server: SyncedApi,
  storage: Pick<Storage, 'getItem' | 'setItem'> | null,
  timers: SyncedTimers = defaultTimers,
) {
  let userId: number | null = null
  /** Rises with each bind: answers for an earlier one are thrown away */
  let generation = 0
  let data = emptyStored()
  /** The last write didn't reach storage, so what is in memory is newer than what storage holds */
  let unsaved = false
  let timer: unknown = null
  let running = false
  let again = false
  /** The revision of the last GET */
  let fetched: number | null = null
  /** A revision heard of during a run */
  let heard: number | null = null
  let stopListening: (() => void) | null = null
  const listeners = new Set<() => void>()

  const changed = () => listeners.forEach(listener => listener())

  function load() {
    if (userId === null || unsaved || !storage) return
    try {
      data = parseStored(storage.getItem(storageKey(userId)))
    } catch { /* blocked: carry on in memory */ }
  }

  /** Reads again first, so that another tab's changes to other names are kept */
  function write(change: (stored: Stored) => void) {
    if (userId === null) return
    load()
    change(data)
    try {
      storage?.setItem(storageKey(userId), JSON.stringify(data))
      unsaved = false
    } catch {
      unsaved = true
    }
    changed()
  }

  function get<N extends SyncedName>(name: N): SyncedValue<N> | null {
    const change = data.pending[name]
    const value = change ? change.value : data.known[name]
    return SYNCED[name](value) ? value as SyncedValue<N> : null
  }

  function clearTimer() {
    if (timer !== null) { timers.cancel(timer); timer = null }
  }

  function trigger(ms = 0) {
    if (userId === null) return
    clearTimer()
    timer = timers.schedule(() => { timer = null; void run() }, ms)
  }

  /** Sends what wasn't sent, one by one, then fetches. Returns false when it had to stop early. */
  async function once(user: number, bound: number): Promise<boolean> {
    load()
    for (const name of Object.keys(data.pending)) {
      load()
      const change = data.pending[name]
      if (!change) continue
      const settle = (answer?: { value: unknown }) => write(stored => {
        if (answer) stored.known[name] = answer.value
        if (sameChange(stored.pending[name], change)) delete stored.pending[name]
      })
      try {
        const answer = await server.put(name, { profile: user, value: change.value, ageMs: Math.max(0, timers.now() - change.changedAt) })
        if (bound !== generation) return false
        settle(answer)
      } catch (error) {
        if (bound !== generation) return false
        const status = (error as { response?: { status?: number } })?.response?.status
        if (status !== 400 && status !== 404 && status !== 413) throw error
        console.warn(`Synced value ${name} was refused (${status})`)
        settle()
      }
    }
    const answer = await server.get(user)
    if (bound !== generation) return false
    if (!isObject(answer?.values) || typeof answer.revision !== 'number') throw new Error('malformed answer')
    write(stored => { stored.known = answer.values })
    fetched = answer.revision
    return true
  }

  async function run(): Promise<void> {
    if (userId === null) return
    if (running) { again = true; return }
    clearTimer()
    const user = userId
    const bound = generation
    running = true
    let done = false
    try {
      done = await once(user, bound)
    } catch (error) {
      if (bound !== generation) return
      const status = (error as { response?: { status?: number } })?.response?.status
      // Signed out, or another profile signed in: keep everything until something happens. Otherwise try later.
      if (status !== 401 && status !== 409) trigger(RETRY_AFTER_FAILURE_MS)
    }
    if (bound !== generation) return
    running = false
    const newer = heard !== null && heard !== fetched
    heard = null
    const asked = again
    again = false
    if (done && (asked || newer)) await run()
  }

  return {
    get,
    run,

    /** A profile signed in (or out: null): switch to its own storage, then catch up */
    bind(next: number | null) {
      if (next === userId) return
      clearTimer()
      generation++
      userId = next
      data = emptyStored()
      unsaved = false
      running = false
      again = false
      fetched = null
      heard = null
      load()
      changed()
      trigger()
    },

    set<N extends SyncedName>(name: N, value: SyncedValue<N> | null) {
      if (userId === null || (value !== null && !SYNCED[name](value))) return
      write(stored => { stored.pending[name] = { value, changedAt: timers.now() } })
      trigger(SEND_DELAY_MS)
    },

    /** The server's revision, from a live snapshot. Different, not higher: a restored database can lower it. */
    noticed(revision: number | null | undefined) {
      if (revision === null || revision === undefined) return
      if (running) { heard = revision; return }
      if (revision !== fetched) trigger()
    },

    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },

    useSyncedValue<N extends SyncedName>(name: N): SyncedValue<N> | null {
      return useSyncExternalStore(this.subscribe, () => get(name), () => null)
    },

    /** Catches up when the network or the page comes back, and follows other tabs. Safe to call twice. */
    start(): () => void {
      if (stopListening) return stopListening
      const online = () => trigger()
      const visible = () => { if (document.visibilityState === 'visible') trigger() }
      const stored = (event: StorageEvent) => {
        if (userId === null || event.key !== storageKey(userId)) return
        load()
        changed()
      }
      window.addEventListener('online', online)
      window.addEventListener('storage', stored)
      document.addEventListener('visibilitychange', visible)
      stopListening = () => {
        window.removeEventListener('online', online)
        window.removeEventListener('storage', stored)
        document.removeEventListener('visibilitychange', visible)
        stopListening = null
      }
      return stopListening
    },
  }
}

function browserStorage(): Storage | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null }
}

export const syncedValues = createSyncedValues({
  get: profile => api.get('/synced', { params: { profile } }).then(r => r.data),
  put: (name, body) => api.put(`/synced/${encodeURIComponent(name)}`, body).then(r => r.data),
}, browserStorage())
