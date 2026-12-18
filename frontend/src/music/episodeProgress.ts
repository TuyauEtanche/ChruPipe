/**
 * Per-episode listening progress (podcasts only): a local cache of the server's state.
 *
 * Updates happen in memory many times a second; localStorage is written at most every FLUSH_EVERY_MS, plus when
 * playback pauses, changes episode or the page hides (see player.ts). That cadence is unchanged; after each
 * write the sync layer (episodeProgressSync.ts) is told, so uploads follow the same rhythm.
 *
 * The cache also holds what reset-aware synchronization needs (design D9, docs/PODCAST_USER_STATE.md):
 *  - the server's progress EPOCH last seen (a different epoch means "clear all" happened elsewhere: local state
 *    is stale and is dropped, unsent listening included);
 *  - the per-episode RESET TOKEN last seen (an update sent without the current token is stale: the server drops
 *    it and the cache drops the local entry; a stale event is never retried);
 *  - what still has to be sent: changed episodes, resets, a clear-all.
 * Everything is kept per profile (the storage key carries the profile id) and the cache starts unbound: until
 * `bind(userId)` it lives in memory only, so nothing can be written under, or read from, the wrong profile.
 *
 * Unit tested in episodeProgress.test.ts and episodeProgressSync.test.ts.
 */
export interface EpisodeProgress {
  /** Seconds listened to */
  position: number
  duration: number
  /** When it was last updated (ms); the last-writer-wins clock */
  at: number
  /** Finished: resuming starts from the beginning */
  done: boolean
}

/** One progress update as sent to the server */
export interface SyncEvent {
  videoId: string
  position: number
  duration: number
  done: boolean
  at: number
  /** The reset token last seen for the episode, or null */
  resetToken: string | null
}

/** What the server answers per item (see PodcastItemResult) */
export interface ServerItemResult {
  videoId: string
  status: 'applied' | 'ignored' | 'stale' | 'unknown_episode' | 'limit' | 'reset' | string
  resetToken?: string | null
  current?: ServerProgress | null
}

export interface ServerProgress {
  videoId: string
  position: number
  duration: number
  done: boolean
  at: number
  resetToken?: string | null
}

/** What applying the answers to sent work found, for the synchronizer to act on */
export interface AppliedOutcome {
  /** Refused for good by the server (unknown_episode, limit): not retried, to be reported */
  refused: { videoId: string; code: string }[]
  /** No usable answer (missing item, malformed response): still queued, to be retried later */
  unconfirmed: string[]
}

export interface PendingWork {
  events: SyncEvent[]
  resets: string[]
  /** A queued clear-all: the epoch it was issued under and its own random id (answers are matched by the id) */
  clear: QueuedClear | null
}

export interface QueuedClear { epoch: string | null; id: string }

/**
 * The server's answer to one clear-all request, kept per profile until it has been applied to that profile's
 * cache: `sentEpoch` is the epoch the request went out under, `epoch` the one the server then reported
 * (the new one on success, the current one on a stale refusal; null if it did not say).
 */
export interface ClearAck {
  id: string
  sentEpoch: string | null
  outcome: 'ok' | 'stale'
  epoch: string | null
}

export const PROGRESS_KEY = 'chrupipe-episode-progress'
/** Which profile took over the single-profile cache (see migrateLegacy) */
const LEGACY_OWNER_KEY = 'chrupipe-episode-progress:legacy-owner'
export const FLUSH_EVERY_MS = 15_000
/** Oldest entries are dropped past this many episodes */
export const MAX_EPISODES = 500
/** Reset tokens remembered for episodes without an entry; an evicted one is simply relearned from a stale answer */
export const MAX_TOKENS = 2_000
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
  /** Removes the local entry only (nothing is sent) */
  forget(id: string): void
  /** Writes to storage now if anything changed */
  flush(): void
  /** Writes to storage only if FLUSH_EVERY_MS passed since the last write */
  flushIfDue(): void
  all(): Record<string, EpisodeProgress>

  // ── profile ──
  /** Points the cache at one profile's storage (null: nobody; memory only). Another profile starts from its own state. */
  bind(userId: number | null): void
  profile(): number | null
  /** +1 whenever `bind()` really changes the bound profile; in-flight requests compare it, not only the id (A -> B -> A) */
  bindGen(): number

  // ── synchronization ──
  epoch(): string | null
  token(id: string): string | null
  /** The user reset this episode: forget it here and send a reset */
  reset(id: string): void
  /** The user cleared all progress: forget everything here and send a clear-all */
  clearAll(): void
  pending(maxEvents?: number): PendingWork
  /** Called after each write to storage and after each reset or clear */
  onChange(listener: () => void): () => void
  /** The server's full progress under `epoch`: merges, or replaces the cache when the epoch changed */
  applySnapshot(epoch: string, items: ServerProgress[]): void
  /** Answers for sent events */
  applyPut(sent: SyncEvent[], epoch: string, results: ServerItemResult[]): AppliedOutcome
  /** Answers for sent resets (`results` carry the new token) */
  applyReset(ids: string[], results: ServerItemResult[]): AppliedOutcome
  /** The server confirmed it will never take these (whole-request refusal): stop sending them. Nothing else changes. */
  discard(kind: 'events' | 'resets', ids: string[]): void
  /**
   * Counts clear-alls made here. A request that started before one must not apply its answer afterwards: the
   * answer describes state the clear-all has since removed (the barrier the synchronizer checks).
   */
  clearGen(): number
  /**
   * The clear-all `clearId` went through under a new epoch. Later local listening is kept. If another clear-all
   * (a different id) is queued, it is not consumed: it stays queued, rebased onto the new epoch.
   */
  applyClear(epoch: string, clearId?: string): void
  /** A refused or older clear-all met a newer server epoch: the queued clear-all keeps its id and goes out under `epoch` */
  rebaseClear(epoch: string): void

  // ── clear-all acknowledgements (per profile, persisted under their own key) ──
  /**
   * Remembers the answer to a clear-all request for `userId` (any profile, bound or not) and writes it under that
   * profile's own key, read back. Returns true when it is durable; otherwise it is kept in memory and
   * `persistClearAcks()` tries again.
   */
  recordClearAck(userId: number, ack: ClearAck): boolean
  /** The bound profile's acknowledgement, from memory or storage */
  clearAck(): ClearAck | null
  /** Tries again to write acknowledgements that could not be stored; true when none is waiting */
  persistClearAcks(): boolean
  /** Forgets the bound profile's acknowledgement, but only once the profile's own state is safely in storage */
  dropClearAck(): boolean
  /** The server refused the requests as stale (epoch changed): queued work is dropped, never retried */
  dropQueued(): void
}

interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem?(key: string): void
}

interface Persisted {
  v: 2
  epoch: string | null
  entries: Record<string, EpisodeProgress>
  tokens: Record<string, string>
  pending: string[]
  resets: string[]
  /** `id` is absent in data written before clear-alls had identities */
  clear: { epoch: string | null; id?: string } | null
}

const userKey = (id: number) => `${PROGRESS_KEY}:user-${id}`
const ackKey = (id: number) => `${PROGRESS_KEY}:clear-ack:user-${id}`

/** 128 random bits, hex */
function randomId(): string {
  const bytes = new Uint8Array(16)
  try { crypto.getRandomValues(bytes) } catch { for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256) }
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
}

function validEntry(v: unknown): v is EpisodeProgress {
  const e = v as EpisodeProgress | null
  return !!e && typeof e === 'object' && Number.isFinite(e.position) && Number.isFinite(e.at)
}

function cleanEntry(v: EpisodeProgress): EpisodeProgress {
  return {
    position: Math.max(0, v.position),
    duration: Number.isFinite(v.duration) ? v.duration : 0,
    at: v.at,
    done: v.done === true,
  }
}

/**
 * `opts.key`: where this cache lives. Default PROGRESS_KEY (the single-profile key used before profiles were
 * synchronized); the app-wide instance passes null and is bound per profile.
 */
export function createProgressStore(
  storage: StorageLike | null,
  now: () => number = Date.now,
  opts: { key?: string | null; id?: () => string } = {},
): ProgressStore {
  let key: string | null = opts.key === undefined ? PROGRESS_KEY : opts.key
  let userId: number | null = null
  let map = new Map<string, EpisodeProgress>()
  let tokens = new Map<string, string>()
  let pending = new Set<string>()
  let resets = new Set<string>()
  const newId = opts.id ?? randomId
  let clear: QueuedClear | null = null
  /** Clear-all answers not (yet) in storage, per profile */
  const acks = new Map<number, ClearAck>()
  let epoch: string | null = null
  /** Clear-alls asked for here, per profile (a clear-all of another profile must not disturb this one's barrier) */
  const clearCounts = new Map<number, number>()
  const clears = () => clearCounts.get(userId ?? -1) ?? 0
  let bindings = 0
  /** A profile's state that could not be written when another profile signed in: kept here, per profile, until it can */
  const unsaved = new Map<number, Persisted>()
  let dirty = false
  let lastWrite = 0
  const listeners = new Set<() => void>()

  const emit = () => { for (const l of [...listeners]) { try { l() } catch { /* a listener must not break playback */ } } }

  const load = () => {
    map = new Map(); tokens = new Map(); pending = new Set(); resets = new Set(); clear = null; epoch = null
    if (!storage || !key) return
    try {
      const raw = storage.getItem(key)
      hydrate(raw ? JSON.parse(raw) : null)
    } catch { /* unreadable: start empty */ }
  }

  /** Fills the (empty) cache from a persisted object, the current format or the one written before synchronization */
  const hydrate = (parsed: unknown) => {
    try {
      if (!parsed || typeof parsed !== 'object') return
      const isV2 = (parsed as Persisted).v === 2
      const entries = isV2 ? (parsed as Persisted).entries : parsed as Record<string, EpisodeProgress>
      if (entries && typeof entries === 'object') {
        for (const [id, v] of Object.entries(entries)) if (validEntry(v)) map.set(id, cleanEntry(v))
      }
      if (isV2) {
        const p = parsed as Persisted
        epoch = typeof p.epoch === 'string' ? p.epoch : null
        for (const [id, t] of Object.entries(p.tokens ?? {})) if (typeof t === 'string') tokens.set(id, t)
        for (const id of p.pending ?? []) if (map.has(id)) pending.add(id)
        for (const id of p.resets ?? []) if (typeof id === 'string') resets.add(id)
        if (p.clear && typeof p.clear === 'object') {
          // A clear-all queued before clear-alls had ids keeps its place: it gets one now
          clear = { epoch: typeof p.clear.epoch === 'string' ? p.clear.epoch : null, id: typeof p.clear.id === 'string' && p.clear.id ? p.clear.id : newId() }
        }
      } else {
        // Written before synchronization: everything still has to be sent
        for (const id of map.keys()) pending.add(id)
      }
    } catch { /* unreadable: start empty */ }
  }

  const trim = () => {
    if (map.size > MAX_EPISODES) {
      const keep = [...map.entries()].sort((a, b) => b[1].at - a[1].at).slice(0, MAX_EPISODES)
      map = new Map(keep)
      for (const id of [...pending]) if (!map.has(id)) pending.delete(id)
    }
    if (tokens.size > MAX_TOKENS) {
      const drop = tokens.size - MAX_TOKENS
      let i = 0
      for (const id of [...tokens.keys()]) { if (i++ >= drop) break; tokens.delete(id) }
    }
  }

  const persisted = (): Persisted => ({
    v: 2,
    epoch,
    entries: Object.fromEntries(map),
    tokens: Object.fromEntries(tokens),
    pending: [...pending],
    resets: [...resets],
    clear,
  })

  /** Stores `value` under `k` and reads it back: true only when it really is there */
  const putVerified = (k: string, value: string): boolean => {
    if (!storage) return false
    try {
      storage.setItem(k, value)
      return storage.getItem(k) === value
    } catch { return false /* full or blocked */ }
  }

  /** Writes the cache now. Returns whether it is in storage; a failed write leaves it dirty, to be tried again. */
  const write = (): boolean => {
    if (!dirty) return true
    lastWrite = now()
    let ok = true
    if (storage && key) {
      try { storage.setItem(key, JSON.stringify(persisted())) } catch { ok = false /* full or blocked */ }
    }
    if (ok) dirty = false
    emit()
    return ok
  }

  const touch = () => { dirty = true }

  const setToken = (id: string, token: string | null | undefined) => {
    if (token) { tokens.delete(id); tokens.set(id, token) } else tokens.delete(id)
  }

  const adopt = (s: ServerProgress) => {
    map.set(s.videoId, cleanEntry({ position: s.position, duration: s.duration, at: s.at, done: s.done }))
    pending.delete(s.videoId)
  }

  const eventFor = (id: string): SyncEvent | null => {
    const p = map.get(id)
    return p ? { videoId: id, position: p.position, duration: p.duration, done: p.done, at: p.at, resetToken: tokens.get(id) ?? null } : null
  }

  /**
   * The first profile to sign in after this update inherits what the single-profile cache held. Safe to repeat
   * and to interrupt: the legacy key is removed only after the destination was written AND read back, the claim
   * marker keeps any other profile from taking the same data, and entries already under the profile's own key
   * are never replaced by older legacy ones.
   */
  const migrateLegacy = (user: number) => {
    if (!storage || !key) return
    try {
      const legacyRaw = storage.getItem(PROGRESS_KEY)
      if (!legacyRaw) return
      const parsed = JSON.parse(legacyRaw)
      if (!parsed || typeof parsed !== 'object' || (parsed as Persisted).v === 2) return
      const owner = storage.getItem(LEGACY_OWNER_KEY)               // "<id>", or "<id>:own" (claimed, nothing taken)
      if (owner !== null && owner.split(':')[0] !== String(user)) return   // another profile claimed it
      const hasOwn = storage.getItem(key) !== null
      if (owner === null) {
        // The first profile to see the legacy cache claims it, even if it already has data of its own
        if (!putVerified(LEGACY_OWNER_KEY, hasOwn ? `${user}:own` : String(user))) return   // cannot claim: retry next time
        if (hasOwn) return                                           // its own data is never overwritten by legacy data
      } else if (owner.endsWith(':own')) {
        return
      } else if (hasOwn) {
        storage.removeItem?.(PROGRESS_KEY)                           // an earlier run wrote it and was interrupted before removing
        return
      }
      for (const [id, v] of Object.entries(parsed as Record<string, EpisodeProgress>)) {
        if (!validEntry(v)) continue
        const e = cleanEntry(v)
        const have = map.get(id)
        if (!have || e.at > have.at) { map.set(id, e); pending.add(id) }
      }
      trim()
      dirty = true
      if (write() && storage.getItem(key) === JSON.stringify(persisted())) storage.removeItem?.(PROGRESS_KEY)
    } catch { /* unreadable legacy data or blocked storage: the legacy key stays; try again next time */ }
  }

  load()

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
      pending.add(id)
      touch()
      trim()
    },
    markDone(id) {
      const p = map.get(id)
      if (!p) return
      map.set(id, { ...p, done: true, at: now() })
      pending.add(id)
      touch()
    },
    forget(id) {
      if (map.delete(id)) { pending.delete(id); touch() }
    },
    flush: write,
    flushIfDue() {
      if (dirty && now() - lastWrite >= FLUSH_EVERY_MS) write()
    },
    all: () => Object.fromEntries(map),

    bind(next) {
      if (next === userId && (next === null || key === userKey(next))) return
      // The profile that was bound keeps what it had; if storage refuses, it is kept in memory under that profile
      if (!write() && userId !== null) unsaved.set(userId, persisted())
      bindings++
      userId = next
      key = next === null ? null : userKey(next)
      load()
      dirty = false
      lastWrite = now()
      const kept = next === null ? undefined : unsaved.get(next)
      if (kept) {
        // Newer than anything in storage (its write failed): take it back and try to write it again at the usual cadence
        unsaved.delete(next!)
        map = new Map(); tokens = new Map(); pending = new Set(); resets = new Set(); clear = null; epoch = null
        hydrate(kept)
        dirty = true
      }
      if (next !== null) migrateLegacy(next)
    },
    profile: () => userId,
    bindGen: () => bindings,

    epoch: () => epoch,
    token: id => tokens.get(id) ?? null,
    reset(id) {
      if (!id) return
      map.delete(id); pending.delete(id)
      resets.add(id)
      touch(); write()
    },
    clearAll() {
      clearCounts.set(userId ?? -1, clears() + 1)
      // Whatever was queued before is moot: the clear-all supersedes it
      clear = { epoch, id: newId() }
      map = new Map(); pending = new Set(); resets = new Set(); tokens = new Map()
      touch(); write()
    },
    clearGen: () => clears(),
    pending(max = 200) {
      const events: SyncEvent[] = []
      for (const id of pending) {
        const e = eventFor(id)
        if (e) events.push(e)
        if (events.length >= max) break
      }
      return { events, resets: [...resets].slice(0, max), clear }
    },
    onChange(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },

    applySnapshot(serverEpoch, items) {
      if (epoch !== null && epoch !== serverEpoch) {
        // A clear-all happened elsewhere: everything here, unsent listening included, is from before it
        map = new Map(); tokens = new Map(); pending = new Set(); resets = new Set(); clear = null
      }
      const first = epoch === null
      epoch = serverEpoch
      const seen = new Set<string>()
      for (const s of items) {
        if (!s || typeof s.videoId !== 'string' || !Number.isFinite(s.position) || !Number.isFinite(s.at)) continue
        seen.add(s.videoId)
        setToken(s.videoId, s.resetToken)
        if (resets.has(s.videoId)) continue          // our reset is on its way; the server's copy is about to go
        const local = map.get(s.videoId)
        if (!local || s.at > local.at) adopt(s)
        else if (local.at > s.at) pending.add(s.videoId)
        else pending.delete(s.videoId)
      }
      if (!first) {
        // Synced before and gone from the server now: reset elsewhere. Unsent listening is kept (it is not stale).
        for (const id of [...map.keys()]) if (!seen.has(id) && !pending.has(id)) map.delete(id)
      }
      trim()
      touch(); write()
    },

    applyPut(sent, serverEpoch, results) {
      const out: AppliedOutcome = { refused: [], unconfirmed: [] }
      if (epoch !== serverEpoch) return out
      const byId = new Map((Array.isArray(results) ? results : []).map(r => [r?.videoId, r]))
      for (const ev of sent) {
        const r = byId.get(ev.videoId)
        const local = map.get(ev.videoId)
        const unchanged = !!local && local.at === ev.at
        switch (r?.status) {
          case 'applied':
            if (unchanged) pending.delete(ev.videoId)
            break
          case 'ignored':
            // The server holds something newer: take it unless we have gone further since (or reset it since)
            if (r.current && !resets.has(ev.videoId) && (!local || r.current.at > local.at)) adopt(r.current)
            else if (unchanged) pending.delete(ev.videoId)
            break
          case 'stale':
            // Reset since: this event (and any local entry that carried the old token) is dropped, not retried
            map.delete(ev.videoId); pending.delete(ev.videoId)
            setToken(ev.videoId, r.resetToken)
            break
          case 'unknown_episode':
          case 'limit':
            // Refused for good: never retried (the entry stays in the cache) and reported
            if (unchanged) pending.delete(ev.videoId)
            out.refused.push({ videoId: ev.videoId, code: r.status })
            break
          default:
            // No answer for it, or one we do not understand: not proof of a refusal, so it stays queued
            out.unconfirmed.push(ev.videoId)
        }
      }
      touch(); write()
      return out
    },

    applyReset(ids, results) {
      const out: AppliedOutcome = { refused: [], unconfirmed: [] }
      const byId = new Map((Array.isArray(results) ? results : []).map(r => [r?.videoId, r]))
      for (const id of ids) {
        const r = byId.get(id)
        if (r?.status === 'reset') {
          resets.delete(id)
          setToken(id, r.resetToken)
          // Listening after the reset (recorded while it was queued) carries the old token: it is stale, drop it
          if (map.has(id)) { map.delete(id); pending.delete(id) }
        } else if (r?.status === 'unknown_episode') {
          resets.delete(id)
          out.refused.push({ videoId: id, code: r.status })
        } else {
          out.unconfirmed.push(id)
        }
      }
      trim()
      touch(); write()
      return out
    },

    discard(kind, ids) {
      for (const id of ids) {
        if (kind === 'resets') resets.delete(id)
        else pending.delete(id)
      }
      touch(); write()
    },

    applyClear(serverEpoch, clearId) {
      epoch = serverEpoch
      clear = clear && clearId !== undefined && clear.id !== clearId ? { epoch: serverEpoch, id: clear.id } : null
      touch(); write()
    },

    rebaseClear(serverEpoch) {
      epoch = serverEpoch
      if (clear) clear = { epoch: serverEpoch, id: clear.id }
      touch(); write()
    },

    recordClearAck(user, ack) {
      acks.set(user, ack)
      if (!storage) return true                    // memory only: the in-memory record is the only one there can be
      if (!putVerified(ackKey(user), JSON.stringify(ack))) return false
      acks.delete(user)
      return true
    },
    clearAck() {
      if (userId === null) return null
      const held = acks.get(userId)
      if (held) return held
      if (!storage) return null
      try {
        const raw = storage.getItem(ackKey(userId))
        const a = raw ? JSON.parse(raw) as ClearAck : null
        const ok = !!a && typeof a.id === 'string' && (a.outcome === 'ok' || a.outcome === 'stale') &&
          (a.epoch === null || typeof a.epoch === 'string') && (a.sentEpoch === null || typeof a.sentEpoch === 'string') &&
          (a.outcome === 'stale' || typeof a.epoch === 'string')
        return ok ? a : null
      } catch { return null }
    },
    persistClearAcks() {
      if (!storage) return true
      for (const [user, ack] of [...acks]) {
        if (putVerified(ackKey(user), JSON.stringify(ack))) acks.delete(user)
      }
      return acks.size === 0
    },
    dropClearAck() {
      if (userId === null) return true
      if (dirty && !write()) return false          // the settlement must be in storage before its record goes
      acks.delete(userId)
      try { storage?.removeItem?.(ackKey(userId)) } catch { return false }
      return true
    },

    dropQueued() {
      resets = new Set(); clear = null; pending = new Set()
      touch(); write()
    },
  }
}

function browserStorage(): StorageLike | null {
  try {
    return typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function' ? localStorage : null
  } catch {
    return null
  }
}

/** The app-wide instance: unbound (memory only) until a profile signs in */
export const episodeProgress = createProgressStore(browserStorage(), Date.now, { key: null })
