/**
 * Keeps the episode progress cache (episodeProgress.ts) in step with the server (design D9,
 * docs/PODCAST_USER_STATE.md). One run at a time; each run:
 *   1. sends a queued clear-all (gated by the epoch it was issued under),
 *   2. learns the server's state if the epoch is unknown,
 *   3. sends queued per-episode resets,
 *   4. sends changed episodes in batches.
 * A request the server refuses as stale (409 stale_epoch) is dropped, never retried: the queued work is
 * discarded and the server's state is fetched, which replaces the cache. A network failure leaves everything
 * queued; the next trigger (a flush, going back online, the page showing again) tries again. A run for one
 * profile never applies its answers to another: it stops as soon as the bound profile changes.
 *
 * Clear-all is a barrier: every request remembers the cache's clear count (store.clearGen()) when it starts, and
 * an answer that arrives after a newer local clear-all is discarded, not applied. Otherwise a snapshot or an
 * answer read before the clear would put the cleared listening back. The next run sends the clear first.
 *
 * What the server confirms as refused for good (unknown_episode, limit, a typed 400) is not retried and is reported
 * through `onRefused`. Anything else that is not a confirmation (a missing item, a malformed answer, the network)
 * leaves the work queued and is retried after RETRY_AFTER_FAILURE_MS.
 */
import type { ClearAck, PendingWork, ProgressStore, ServerItemResult, ServerProgress } from './episodeProgress'
import { podcastStateApi } from '../api/client'
import { episodeProgress } from './episodeProgress'

export interface ProgressApi {
  getProgress(cursor: string | null): Promise<{ epoch: string; items: ServerProgress[]; nextCursor: string | null }>
  putProgress(epoch: string, items: PendingWork['events']): Promise<{ epoch: string; results: ServerItemResult[] }>
  resetProgress(epoch: string, videoIds: string[]): Promise<{ epoch: string; results: ServerItemResult[] }>
  clearProgress(epoch: string | null): Promise<{ epoch: string }>
}

export type RefusalCode = 'tombstone_limit' | 'invalid' | 'unknown_episode' | 'limit'

/** The default handler: a diagnostic with the profile, the error and the episode ids (no listening data, no URLs) */
export function logRefusal(what: RefusalCode, ids: string[], profile: number) {
  console.warn('[episode-progress] refused by the server, not retried', { profile, code: what, count: ids.length, videoIds: ids.slice(0, 10) })
}

export type SyncResult = 'idle' | 'synced' | 'offline' | 'dropped'

const BATCH = 200
const MAX_PAGES = 60
export const RETRY_AFTER_FAILURE_MS = 30_000

function statusOf(e: unknown): { status: number | null; code: string | null; epoch: string | null } {
  const r = (e as { response?: { status?: number; data?: { code?: string; epoch?: string } } } | null)?.response
  return { status: r?.status ?? null, code: r?.data?.code ?? null, epoch: typeof r?.data?.epoch === 'string' ? r.data.epoch : null }
}

export interface ProgressSync {
  /** Schedules a run soon (coalesced); does nothing when nobody is bound */
  trigger(): void
  run(): Promise<SyncResult>
  /** Asks for the server's state again on the next run (for example after reconnecting) */
  refresh(): void
  stop(): void
}

export function createProgressSync(
  store: ProgressStore,
  api: ProgressApi,
  deps: {
    schedule?: (fn: () => void, ms: number) => unknown
    cancel?: (handle: unknown) => void
    onRefused?: (what: RefusalCode, ids: string[], profile: number) => void
  } = {},
): ProgressSync {
  const schedule = deps.schedule ?? ((fn, ms) => setTimeout(fn, ms))
  const cancel = deps.cancel ?? (h => clearTimeout(h as ReturnType<typeof setTimeout>))
  let running: Promise<SyncResult> | null = null
  let again = false
  let wantSnapshot = false
  let timer: unknown = null
  let stopped = false
  /**
   * A request belongs to one binding: the profile AND the binding generation (store.bindGen(), +1 whenever the bound
   * profile really changes). The id alone is not enough: A -> B -> A has the same id again, but A's state was
   * reloaded meanwhile and the request is not about that state.
   */
  const same = (user: number, gen: number) => store.profile() === user && store.bindGen() === gen
  /** The binding changed while a request was out: its answer or error is dropped untouched, and the bound profile's queue is processed by a fresh run */
  const abandon = (): SyncResult => { again = true; return 'idle' }
  const refused = (what: RefusalCode, ids: string[], user: number) => {
    if (!ids.length) return
    try { (deps.onRefused ?? logRefusal)(what, ids, user) } catch { /* a diagnostic must not stop synchronization */ }
  }
  const byCode = (list: { videoId: string; code: string }[], user: number) => {
    for (const code of new Set(list.map(r => r.code))) refused(code as RefusalCode, list.filter(r => r.code === code).map(r => r.videoId), user)
  }

  async function fetchSnapshot(user: number, gen: number): Promise<boolean> {
    let cursor: string | null = null
    let epoch: string | null = null
    const items: ServerProgress[] = []
    const barrier = store.clearGen()
    for (let page = 0; page < MAX_PAGES; page++) {
      const r = await api.getProgress(cursor)
      if (!same(user, gen)) { again = true; return false }
      if (typeof r?.epoch !== 'string' || !Array.isArray(r.items)) throw new Error('malformed progress answer')
      if (store.clearGen() !== barrier) { again = true; return false }   // cleared here meanwhile: this is pre-clear state
      if (epoch !== null && r.epoch !== epoch) return fetchSnapshot(user, gen)   // cleared while we were reading: start over
      epoch = r.epoch
      items.push(...r.items)
      if (!r.nextCursor) { store.applySnapshot(epoch, items); return true }
      cursor = r.nextCursor
    }
    return false   // an implausibly long list: leave the cache as it is
  }

  async function once(user: number, gen: number): Promise<SyncResult> {
    let outcome: SyncResult = 'idle'

    // 1. a queued clear-all, or the recorded answer to one
    //    Answers are kept per profile under the id of the clear-all they answer, so one can be applied later (the
    //    profile was not bound when it came, the page was reloaded) and never consumes a newer clear-all.
    if (!store.persistClearAcks()) throw new Error('clear-all answer not stored yet')   // retried later, listening stays queued
    let queued = store.pending().clear
    let ack = store.clearAck()
    if (ack && !(queued && (ack.id === queued.id || (ack.sentEpoch === queued.epoch && ack.epoch !== null)))) {
      // Answers no queued clear-all (already settled, or unrelated): forget it, once the cache is safely stored
      store.dropClearAck()
      ack = null
    }
    if (queued && !ack) {
      const sent = queued
      let got: ClearAck
      try {
        const r = await api.clearProgress(sent.epoch)
        if (typeof r?.epoch !== 'string') throw new Error('malformed clear answer')
        got = { id: sent.id, sentEpoch: sent.epoch, outcome: 'ok', epoch: r.epoch }
      } catch (e) {
        const { code, epoch } = statusOf(e)
        if (code !== 'stale_epoch') { if (!same(user, gen)) return abandon(); throw e }
        got = { id: sent.id, sentEpoch: sent.epoch, outcome: 'stale', epoch }
      }
      // Recorded for the profile that sent it, bound or not, before anything is applied
      const stored = store.recordClearAck(user, got)
      if (!same(user, gen)) return abandon()    // applied when that profile is bound again
      if (!stored) throw new Error('clear-all answer not stored yet')   // clear and listening stay queued; retried later
      ack = got
    }
    if (ack) {
      queued = store.pending().clear
      if (queued && ack.id === queued.id) {
        if (ack.outcome === 'ok') { store.applyClear(ack.epoch as string, ack.id); outcome = 'synced' }
        else { store.dropQueued(); wantSnapshot = true; outcome = 'dropped' }
        if (!store.dropClearAck()) throw new Error('clear-all not stored yet')
      } else if (queued) {
        // The answer is to an older clear-all and a newer one is queued: that one is not consumed, it goes out
        // first under the epoch the server reported
        if (ack.epoch === null) { store.dropClearAck(); throw new Error('stale clear without an epoch') }   // retried later, as one that was never answered
        store.rebaseClear(ack.epoch)
        if (!store.dropClearAck()) throw new Error('clear-all not stored yet')
        again = true; return outcome
      }
    }

    // 2. what the server has, when we do not know its epoch (or were asked to look again)
    if (store.epoch() === null || wantSnapshot) {
      wantSnapshot = false
      if (!(await fetchSnapshot(user, gen))) return outcome
      if (outcome === 'idle') outcome = 'synced'
    }

    // 3. queued per-episode resets
    for (;;) {
      const { resets } = store.pending(BATCH)
      const epoch = store.epoch()
      if (!resets.length || epoch === null) break
      const barrier = store.clearGen()
      try {
        const r = await api.resetProgress(epoch, resets)
        if (!same(user, gen)) return abandon()
        if (store.clearGen() !== barrier) { again = true; return outcome }   // the clear-all supersedes these resets
        if (!Array.isArray(r?.results)) throw new Error('malformed reset answer')
        const applied = store.applyReset(resets, r.results)
        byCode(applied.refused, user)
        if (applied.unconfirmed.length) throw new Error('reset not confirmed')
        outcome = 'synced'
      } catch (e) {
        if (!same(user, gen)) return abandon()
        const { code } = statusOf(e)
        if (code === 'stale_epoch') {
          // Only the queue that existed when the request began is stale; after a clear-all made here it holds the
          // clear and the listening after it, which belong to the new epoch
          if (store.clearGen() !== barrier) { again = true; return outcome }
          store.dropQueued(); wantSnapshot = true; outcome = 'dropped'; break
        }
        if (code === 'tombstone_limit') {
          // Refused outright: not retried (nothing was changed on the server; the local forget stands)
          store.discard('resets', resets)
          refused('tombstone_limit', resets, user)
          outcome = 'dropped'
          continue
        }
        throw e
      }
    }
    if (wantSnapshot) {
      wantSnapshot = false
      await fetchSnapshot(user, gen)
      return outcome
    }

    // 4. changed episodes
    for (;;) {
      const { events } = store.pending(BATCH)
      const epoch = store.epoch()
      if (!events.length || epoch === null) break
      const barrier = store.clearGen()
      try {
        const r = await api.putProgress(epoch, events)
        if (!same(user, gen)) return abandon()
        if (store.clearGen() !== barrier) { again = true; return outcome }   // answered for state the clear-all removed
        if (typeof r?.epoch !== 'string' || !Array.isArray(r.results)) throw new Error('malformed progress answer')
        const applied = store.applyPut(events, r.epoch, r.results)
        byCode(applied.refused, user)
        if (applied.unconfirmed.length) throw new Error('progress not confirmed')   // stays queued; retried later, not at once
        outcome = 'synced'
      } catch (e) {
        if (!same(user, gen)) return abandon()
        const { status, code } = statusOf(e)
        if (code === 'stale_epoch') {
          // Only the queue that existed when the request began is stale; after a clear-all made here it holds the
          // clear and the listening after it, which belong to the new epoch
          if (store.clearGen() !== barrier) { again = true; return outcome }
          store.dropQueued(); wantSnapshot = true; outcome = 'dropped'; break
        }
        if (status === 400 && code) {
          // A typed refusal of the request itself (malformed for good): not retried
          store.discard('events', events.map(ev => ev.videoId))
          refused('invalid', events.map(ev => ev.videoId), user)
          outcome = 'dropped'
          continue
        }
        throw e
      }
    }
    if (wantSnapshot) {
      wantSnapshot = false
      if (await fetchSnapshot(user, gen)) outcome = 'dropped'
    }
    return outcome
  }

  function run(): Promise<SyncResult> {
    if (running) { again = true; return running }
    const user = store.profile()
    const gen = store.bindGen()
    if (user === null || stopped) return Promise.resolve('idle')
    running = (async () => {
      let result: SyncResult = 'idle'
      try {
        result = await once(user, gen)
      } catch {
        result = 'offline'
        // Unreachable or refused for now: everything stays queued, try again later
        if (!stopped) timer = schedule(() => { timer = null; void run() }, RETRY_AFTER_FAILURE_MS)
      } finally {
        running = null
      }
      if (again) { again = false; if (result !== 'offline') void run() }
      return result
    })()
    return running
  }

  return {
    trigger() {
      if (stopped || store.profile() === null) return
      if (timer !== null) { cancel(timer); timer = null }
      timer = schedule(() => { timer = null; void run() }, 0)
    },
    run,
    refresh() { wantSnapshot = true },
    stop() { stopped = true; if (timer !== null) { cancel(timer); timer = null } },
  }
}

/** The app-wide synchronizer, started by `startEpisodeProgressSync()` */
let started: (() => void) | null = null

export const episodeProgressSync = createProgressSync(episodeProgress, {
  getProgress: cursor => podcastStateApi.getProgress(cursor),
  putProgress: (epoch, items) => podcastStateApi.putProgress(epoch, items),
  resetProgress: (epoch, ids) => podcastStateApi.resetProgress(epoch, ids),
  clearProgress: epoch => podcastStateApi.clearProgress(epoch),
}, { onRefused: logRefusal })

/** Wires the cache's writes, going back online and the page showing again to the synchronizer. Safe to call twice. */
export function startEpisodeProgressSync(): () => void {
  if (started) return started
  const offChange = episodeProgress.onChange(() => episodeProgressSync.trigger())
  const online = () => { episodeProgressSync.refresh(); episodeProgressSync.trigger() }
  const visible = () => { if (document.visibilityState === 'visible') online() }
  if (typeof window !== 'undefined') {
    window.addEventListener('online', online)
    document.addEventListener('visibilitychange', visible)
  }
  started = () => {
    offChange()
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', online)
      document.removeEventListener('visibilitychange', visible)
    }
    started = null
  }
  return started
}

/** A profile signed in (or out: null). The cache switches to that profile's own storage, then catches up with the server. */
export function bindEpisodeProgress(userId: number | null) {
  episodeProgress.bind(userId)
  if (userId !== null) { episodeProgressSync.refresh(); episodeProgressSync.trigger() }
}
