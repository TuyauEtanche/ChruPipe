import { describe, expect, it, vi } from 'vitest'
import { createProgressStore, FLUSH_EVERY_MS, type ServerItemResult, type ServerProgress } from './episodeProgress'
import { createProgressSync, RETRY_AFTER_FAILURE_MS, type ProgressApi } from './episodeProgressSync'

/** A server in a few lines: one epoch per profile, per-episode tokens, last-writer-wins, scriptable failures */
class FakeServer {
  epoch = 'E1'
  rows = new Map<string, ServerProgress>()
  tokens = new Map<string, string>()
  calls: string[] = []
  failNext: unknown[] = []
  pageSize = 500
  private n = 0

  private maybeFail() {
    const f = this.failNext.shift()
    if (f) throw f
  }

  api: ProgressApi = {
    getProgress: async cursor => {
      this.calls.push(`get:${cursor ?? ''}`)
      this.maybeFail()
      const ids = [...this.rows.keys()].sort().filter(id => !cursor || id > cursor)
      const page = ids.slice(0, this.pageSize)
      return {
        epoch: this.epoch,
        items: page.map(id => ({ ...this.rows.get(id)!, resetToken: this.tokens.get(id) ?? null })),
        nextCursor: ids.length > this.pageSize ? page[page.length - 1] : null,
      }
    },
    putProgress: async (epoch, items) => {
      this.calls.push(`put:${items.map(i => i.videoId).join(',')}`)
      this.maybeFail()
      if (epoch !== this.epoch) throw staleEpoch(this.epoch)
      const results: ServerItemResult[] = items.map(i => {
        const tomb = this.tokens.get(i.videoId) ?? null
        if ((i.resetToken ?? null) !== tomb) return { videoId: i.videoId, status: 'stale', resetToken: tomb }
        const cur = this.rows.get(i.videoId)
        if (cur && i.at <= cur.at) return { videoId: i.videoId, status: 'ignored', resetToken: tomb, current: cur }
        this.rows.set(i.videoId, { videoId: i.videoId, position: i.position, duration: i.duration, done: i.done, at: i.at })
        return { videoId: i.videoId, status: 'applied', resetToken: tomb }
      })
      return { epoch: this.epoch, results }
    },
    resetProgress: async (epoch, ids) => {
      this.calls.push(`reset:${ids.join(',')}`)
      this.maybeFail()
      if (epoch !== this.epoch) throw staleEpoch(this.epoch)
      return {
        epoch: this.epoch,
        results: ids.map(id => { const t = `T${++this.n}`; this.tokens.set(id, t); this.rows.delete(id); return { videoId: id, status: 'reset', resetToken: t } }),
      }
    },
    clearProgress: async epoch => {
      this.calls.push(`clear:${epoch ?? ''}`)
      this.maybeFail()
      if (epoch !== null && epoch !== this.epoch) throw staleEpoch(this.epoch)
      this.rows.clear(); this.tokens.clear(); this.epoch = `E${++this.n + 100}`
      return { epoch: this.epoch }
    },
  }
}

const staleEpoch = (epoch: string) => ({ response: { status: 409, data: { code: 'stale_epoch', epoch } } })
const offline = () => ({ message: 'Network Error' })

function setup(profile = 1) {
  let t = 1_000
  const store = createProgressStore(null, () => t, { key: null })
  store.bind(profile)
  const server = new FakeServer()
  const timers: { fn: () => void; ms: number }[] = []
  const refused: string[] = []
  const sync = createProgressSync(store, server.api, {
    schedule: (fn, ms) => { const h = { fn, ms }; timers.push(h); return h },
    cancel: h => { const i = timers.indexOf(h as { fn: () => void; ms: number }); if (i >= 0) timers.splice(i, 1) },
    onRefused: (what, ids) => refused.push(`${what}:${ids.join(',')}`),
  })
  return { store, server, sync, timers, refused, tick: (ms = 1) => (t += ms), now: () => t }
}

describe('progress synchronization', () => {
  it('learns the server state first, then sends what changed', async () => {
    const { store, server, sync, tick } = setup()
    server.rows.set('theirs', { videoId: 'theirs', position: 40, duration: 100, done: false, at: 1 })
    tick(); store.record('mine', 120, 1000)
    expect(await sync.run()).toBe('synced')
    expect(server.calls).toEqual(['get:', 'put:mine'])
    expect(server.rows.get('mine')?.position).toBe(120)
    expect(store.get('theirs')?.position).toBe(40)
    expect(store.pending().events).toEqual([])
    // nothing more to do: no request at all
    server.calls.length = 0
    expect(await sync.run()).toBe('idle')
    expect(server.calls).toEqual([])
  })

  it('reads a long list page by page', async () => {
    const { store, server, sync } = setup()
    server.pageSize = 2
    for (const id of ['a', 'b', 'c', 'd', 'e']) server.rows.set(id, { videoId: id, position: 10, duration: 100, done: false, at: 1 })
    await sync.run()
    expect(Object.keys(store.all()).sort()).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(server.calls).toEqual(['get:', 'get:b', 'get:d'])
  })

  it('offline: everything stays queued, nothing is lost, and it retries later and catches up', async () => {
    const { store, server, sync, timers, tick } = setup()
    await sync.run()                                  // learns the epoch
    tick(); store.record('a', 10, 1000)
    server.failNext.push(offline())
    expect(await sync.run()).toBe('offline')
    expect(store.pending().events.map(e => e.videoId)).toEqual(['a'])
    expect(store.get('a')?.position).toBe(10)         // the cache is untouched
    expect(timers.map(t => t.ms)).toContain(RETRY_AFTER_FAILURE_MS)

    tick(); store.record('a', 99, 1000)               // listening continues offline
    timers.shift()!.fn()                              // the retry timer fires, the server is back
    await vi.waitFor(() => expect(server.rows.get('a')?.position).toBe(99))
    expect(store.pending().events).toEqual([])
  })

  it('an unreachable server while learning its state leaves the cache alone', async () => {
    const { store, server, sync, tick } = setup()
    tick(); store.record('a', 10, 1000)
    server.failNext.push({ response: { status: 503, data: {} } })
    expect(await sync.run()).toBe('offline')
    expect(store.epoch()).toBeNull()
    expect(store.get('a')?.position).toBe(10)
    expect(store.pending().events).toHaveLength(1)
  })

  it('a clear-all elsewhere (epoch changed): the stale update is dropped, not retried, and the cache takes the server\'s state', async () => {
    const { store, server, sync, tick } = setup()
    await sync.run()
    tick(); store.record('a', 500, 1000)
    server.epoch = 'E9'                               // another device cleared everything
    server.rows.set('z', { videoId: 'z', position: 5, duration: 50, done: false, at: 99 })
    expect(await sync.run()).toBe('dropped')
    expect(server.rows.has('a')).toBe(false)          // the stale event did not resurrect anything
    expect(Object.keys(store.all())).toEqual(['z'])
    expect(store.epoch()).toBe('E9')
    expect(store.pending().events).toEqual([])
    server.calls.length = 0
    await sync.run()
    expect(server.calls).toEqual([])                  // and nothing was retried
  })

  it('a per-episode reset elsewhere: the stale event is dropped once, the token is learned, later listening is accepted', async () => {
    const { store, server, sync, tick } = setup()
    server.rows.set('a', { videoId: 'a', position: 100, duration: 1000, done: false, at: 5 })
    await sync.run()
    server.rows.delete('a'); server.tokens.set('a', 'TOK')    // reset on another device
    tick(); store.record('a', 300, 1000)
    await sync.run()
    expect(store.get('a')).toBeUndefined()
    expect(store.token('a')).toBe('TOK')
    expect(server.rows.has('a')).toBe(false)
    tick(); store.record('a', 8, 1000)
    await sync.run()
    expect(server.rows.get('a')?.position).toBe(8)
  })

  it('sends a reset before progress, with the epoch, and keeps the new token', async () => {
    const { store, server, sync, tick } = setup()
    server.rows.set('a', { videoId: 'a', position: 100, duration: 1000, done: false, at: 5 })
    await sync.run()
    store.reset('a')
    tick(); store.record('b', 20, 1000)
    await sync.run()
    expect(server.calls.slice(-2)).toEqual(['reset:a', 'put:b'])
    expect(server.rows.has('a')).toBe(false)
    expect(store.token('a')).toBe(server.tokens.get('a'))
  })

  it('a reset queued offline is sent when back, and dropped if a clear-all happened meanwhile', async () => {
    const { store, server, sync, tick } = setup()
    server.rows.set('a', { videoId: 'a', position: 100, duration: 1000, done: false, at: 5 })
    await sync.run()
    store.reset('a')
    server.failNext.push(offline())
    expect(await sync.run()).toBe('offline')
    expect(store.pending().resets).toEqual(['a'])
    server.epoch = 'E7'
    expect(await sync.run()).toBe('dropped')
    expect(store.pending().resets).toEqual([])
    expect(server.tokens.size).toBe(0)                // no tombstone was created from the stale reset
    expect(store.epoch()).toBe('E7')
    void tick
  })

  it('clear-all: sent under the epoch it was issued under; local listening after it is kept', async () => {
    const { store, server, sync, tick } = setup()
    server.rows.set('a', { videoId: 'a', position: 100, duration: 1000, done: false, at: 5 })
    await sync.run()
    store.clearAll()
    tick(); store.record('c', 33, 1000)
    await sync.run()
    expect(server.calls.filter(c => c.startsWith('clear'))).toEqual(['clear:E1'])
    expect([...server.rows.keys()]).toEqual(['c'])
    expect(store.epoch()).toBe(server.epoch)
    expect(store.pending().clear).toBeNull()
  })

  it('a late queued clear-all is refused when the epoch moved on, so it cannot wipe newer listening', async () => {
    const { store, server, sync } = setup()
    await sync.run()
    store.clearAll()
    server.epoch = 'E5'
    server.rows.set('new', { videoId: 'new', position: 77, duration: 100, done: false, at: 50 })
    expect(await sync.run()).toBe('dropped')
    expect(server.rows.get('new')?.position).toBe(77)
    expect(store.get('new')?.position).toBe(77)
    expect(store.pending().clear).toBeNull()
  })

  it('a refused reset (tombstone limit) is reported and not retried', async () => {
    const { store, server, sync, refused } = setup()
    await sync.run()
    store.reset('a')
    server.failNext.push({ response: { status: 409, data: { code: 'tombstone_limit' } } })
    // the failure is thrown by the NEXT call: the reset (after the snapshot that is already known)
    await sync.run()
    expect(refused).toEqual(['tombstone_limit:a'])
    expect(store.pending().resets).toEqual([])
    server.calls.length = 0
    await sync.run()
    expect(server.calls).toEqual([])
  })

  it('invalid items (400) are dropped, not retried forever', async () => {
    const { store, server, sync, refused, tick } = setup()
    await sync.run()
    tick(); store.record('a', 10, 1000)
    server.failNext.push({ response: { status: 400, data: { code: 'invalid_item' } } })
    await sync.run()
    expect(refused).toEqual(['invalid:a'])
    expect(store.pending().events).toEqual([])
  })

  it('does nothing while no profile is bound', async () => {
    const { store, server, sync } = setup()
    store.bind(null)
    expect(await sync.run()).toBe('idle')
    sync.trigger()
    expect(server.calls).toEqual([])
  })

  it('runs one at a time, and a change during a run is picked up right after', async () => {
    const { store, server, sync, tick } = setup()
    await sync.run()
    tick(); store.record('a', 10, 1000)
    const first = sync.run()
    const second = sync.run()
    expect(second).toBe(first)
    tick(); store.record('b', 20, 1000)
    await first
    await vi.waitFor(() => expect(server.rows.has('b')).toBe(true))
  })
})

/** A promise settled by hand, to decide in which order requests finish */
function deferred<T = void>() {
  let resolve!: (v: T) => void
  const promise = new Promise<T>(r => { resolve = r })
  return { promise, resolve }
}

describe('clear-all is a barrier for requests already in flight', () => {
  it('a snapshot read before the clear-all never puts the old progress back', async () => {
    const { store, server, sync, tick } = setup()
    server.rows.set('old', { videoId: 'old', position: 500, duration: 1000, done: false, at: 10 })
    const gate = deferred()
    const original = server.api.getProgress
    server.api.getProgress = async c => { const r = await original(c); await gate.promise; return r }   // read now, delivered later
    const running = sync.run()
    await Promise.resolve()
    tick(); store.clearAll()                          // the user clears while the snapshot is on its way
    gate.resolve()
    await running
    expect(store.get('old')).toBeUndefined()
    expect(store.all()).toEqual({})
    server.api.getProgress = original
    await vi.waitFor(async () => { await sync.run(); expect(server.rows.size).toBe(0) })
    expect(store.all()).toEqual({})
    expect(store.pending().clear).toBeNull()
    expect(store.epoch()).toBe(server.epoch)
  })

  it('listening after the clear-all is kept and goes to the server under the new epoch', async () => {
    const { store, server, sync, tick } = setup()
    server.rows.set('old', { videoId: 'old', position: 500, duration: 1000, done: false, at: 10 })
    await sync.run()
    const firstEpoch = server.epoch
    const gate = deferred()
    const original = server.api.clearProgress
    server.api.clearProgress = async e => { const r = await original(e); await gate.promise; return r }
    tick(); store.clearAll()
    const running = sync.run()
    await Promise.resolve()
    tick(); store.record('fresh', 42, 1000)           // while the clear is out
    gate.resolve()
    await running
    await vi.waitFor(() => expect(server.rows.get('fresh')?.position).toBe(42))
    expect(server.epoch).not.toBe(firstEpoch)
    expect(store.epoch()).toBe(server.epoch)
    expect([...server.rows.keys()]).toEqual(['fresh'])
    expect(store.get('old')).toBeUndefined()
    expect(store.pending().events).toEqual([])
  })

  it('an answer to an update sent before the clear-all cannot overwrite newer local state', async () => {
    const { store, server, sync, tick } = setup()
    server.rows.set('a', { videoId: 'a', position: 900, duration: 1000, done: false, at: 5000 })   // the server is ahead
    await sync.run()
    tick(); store.record('b', 10, 1000)
    const gate = deferred()
    const original = server.api.putProgress
    server.api.putProgress = async (e, i) => { const r = await original(e, i); await gate.promise; return r }
    const running = sync.run()
    await Promise.resolve()
    store.clearAll(); tick(); store.record('a', 3, 1000)
    gate.resolve()
    await running
    expect(store.get('a')?.position).toBe(3)           // not the pre-clear 900
    expect(store.get('b')).toBeUndefined()
  })

  it('an old-epoch request refused after the clear-all neither drops the queue nor brings progress back', async () => {
    const { store, server, sync, tick } = setup()
    server.rows.set('old', { videoId: 'old', position: 500, duration: 1000, done: false, at: 10 })
    await sync.run()
    tick(); store.record('x', 10, 1000)
    const gate = deferred()
    const original = server.api.putProgress
    server.api.putProgress = async (e, i) => { await gate.promise; server.epoch = 'E7'; return original(e, i) }   // arrives after another device's clear
    const running = sync.run()
    await Promise.resolve()
    store.clearAll(); tick(); store.record('y', 20, 1000)
    gate.resolve()
    await running
    // The run that was cut short starts again by itself: the clear goes first, under the epoch it was issued
    // under. The server has moved on (E7), so it is refused as stale and the queue is dropped, not retried.
    server.api.putProgress = original
    await vi.waitFor(() => expect(store.pending().clear).toBeNull())
    expect(server.calls.filter(c => c.startsWith('clear'))).toEqual(['clear:E1'])
    expect(server.calls.filter(c => c.startsWith('put:x'))).toHaveLength(1)   // x was sent once, never retried
    expect(store.epoch()).toBe('E7')                   // the cache follows the server's epoch now
  })
})

describe('refused and unconfirmed work', () => {
  const answer = (results: unknown, epoch = 'E1') => ({ epoch, results }) as unknown as { epoch: string; results: ServerItemResult[] }

  it('a confirmed unknown_episode is reported with the profile and not retried', async () => {
    const { store, server, tick } = setup()
    const seen: unknown[] = []
    const s2 = createProgressSync(store, { ...server.api, putProgress: async () => answer([{ videoId: 'a', status: 'unknown_episode' }]) }, {
      schedule: () => 0, onRefused: (what, ids, profile) => seen.push({ what, ids, profile }),
    })
    await s2.run()
    tick(); store.record('a', 10, 1000)
    expect(await s2.run()).toBe('synced')
    expect(seen).toEqual([{ what: 'unknown_episode', ids: ['a'], profile: 1 }])
    expect(store.pending().events).toEqual([])
    expect(store.get('a')?.position).toBe(10)           // kept locally, not silently erased
    expect(await s2.run()).toBe('idle')
  })

  it('a confirmed limit refusal is reported and not discarded locally', async () => {
    const { store, server, tick } = setup()
    const seen: string[] = []
    const s2 = createProgressSync(store, { ...server.api, putProgress: async () => answer([{ videoId: 'a', status: 'limit' }]) }, {
      schedule: () => 0, onRefused: (what, ids) => seen.push(`${what}:${ids}`),
    })
    await s2.run()
    tick(); store.record('a', 10, 1000)
    await s2.run()
    expect(seen).toEqual(['limit:a'])
    expect(store.get('a')).toBeDefined()
  })

  it.each([
    ['a missing item', answer([])],
    ['a malformed answer', { oops: true }],
    ['no results list', answer(undefined)],
  ])('%s keeps the update queued and retries later, not in a tight loop', async (_n, reply) => {
    const { store, server, timers, tick, refused } = setup()
    let puts = 0
    const s2 = createProgressSync(store, { ...server.api, putProgress: async () => { puts++; return reply as never } }, {
      schedule: (fn, ms) => { const h = { fn, ms }; timers.push(h); return h }, onRefused: (w, ids) => refused.push(`${w}:${ids}`),
    })
    await s2.run()
    tick(); store.record('a', 10, 1000)
    expect(await s2.run()).toBe('offline')
    expect(puts).toBe(1)
    expect(store.pending().events.map(e => e.videoId)).toEqual(['a'])
    expect(timers.map(t => t.ms)).toContain(RETRY_AFTER_FAILURE_MS)
    expect(refused).toEqual([])
  })

  it('a refusal for one profile does not touch another profile\'s queue', async () => {
    let t = 1_000
    const data = new Map<string, string>()
    const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v) }, removeItem: (k: string) => { data.delete(k) } }
    const store = createProgressStore(storage, () => t, { key: null })
    const server = new FakeServer()
    const seen: string[] = []
    const sync = createProgressSync(store, { ...server.api, putProgress: async () => answer([{ videoId: 'a', status: 'unknown_episode' }]) }, {
      schedule: () => 0, onRefused: (w, ids, p) => seen.push(`${p}:${w}:${ids}`),
    })
    store.bind(2); t++; store.record('mine', 5, 1000); store.flush()
    store.bind(1); await sync.run(); t++; store.record('a', 10, 1000)
    await sync.run()
    expect(seen).toEqual(['1:unknown_episode:a'])
    store.bind(2)
    expect(store.pending().events.map(e => e.videoId)).toEqual(['mine'])
  })
})

describe('a second clear-all while the first is in flight', () => {
  /** Holds the first clear request until released; later ones go straight through */
  function holdFirstClear(server: FakeServer, mutate?: () => void) {
    const gate = deferred()
    const original = server.api.clearProgress
    let first = true
    server.api.clearProgress = async e => {
      if (first) { first = false; mutate?.(); await gate.promise }
      return original(e)
    }
    return gate
  }

  it('the older request succeeding does not consume the newer clear; it is rebased and sent, then new listening follows', async () => {
    const { store, server, sync, tick } = setup()
    server.rows.set('old', { videoId: 'old', position: 500, duration: 1000, done: false, at: 10 })
    await sync.run()
    const gate = holdFirstClear(server)
    tick(); store.clearAll()                              // A
    const running = sync.run()
    await Promise.resolve()
    tick(); store.record('between', 1, 1000)
    tick(); store.clearAll()                              // B, while A is out
    tick(); store.record('fresh', 42, 1000)
    gate.resolve()
    await running
    await vi.waitFor(() => expect(server.rows.get('fresh')?.position).toBe(42))
    const clears = server.calls.filter(c => c.startsWith('clear'))
    expect(clears).toHaveLength(2)
    expect(clears[0]).toBe('clear:E1')
    expect(clears[1]).not.toBe('clear:E1')                // B went under the epoch A produced, not the obsolete one
    expect(server.calls.indexOf(clears[1])).toBeLessThan(server.calls.indexOf('put:fresh'))   // clear before listening
    expect([...server.rows.keys()]).toEqual(['fresh'])
    expect(store.get('between')).toBeUndefined()
    expect(store.pending().clear).toBeNull()
    expect(store.epoch()).toBe(server.epoch)
    expect(store.pending().events).toEqual([])
  })

  it('the older request refused as stale does not drop the newer clear; it is rebased onto the server\'s epoch', async () => {
    const { store, server, sync, tick } = setup()
    await sync.run()
    const gate = holdFirstClear(server, () => { server.epoch = 'E9' })   // another device cleared first
    tick(); store.clearAll()                              // A (issued under E1)
    const running = sync.run()
    await Promise.resolve()
    tick(); store.clearAll()                              // B
    tick(); store.record('fresh', 7, 1000)
    gate.resolve()
    await running
    await vi.waitFor(() => expect(server.rows.get('fresh')?.position).toBe(7))
    const clears = server.calls.filter(c => c.startsWith('clear'))
    expect(clears).toEqual(['clear:E1', 'clear:E9'])      // A refused once, never resent; B sent under E9
    expect(store.get('fresh')?.position).toBe(7)
    expect(store.pending().clear).toBeNull()
    expect(store.epoch()).toBe(server.epoch)
  })

  it('a refusal without the server\'s epoch keeps both queued and retries later', async () => {
    const { store, server, sync, timers, tick } = setup()
    await sync.run()
    const original = server.api.clearProgress
    server.api.clearProgress = async () => { store.clearAll(); throw { response: { status: 409, data: { code: 'stale_epoch' } } } }
    tick(); store.clearAll()
    expect(await sync.run()).toBe('offline')
    expect(store.pending().clear).not.toBeNull()
    expect(timers.map(t => t.ms)).toContain(RETRY_AFTER_FAILURE_MS)
    server.api.clearProgress = original
  })

  it('a refusal without an epoch cannot rebase the newer clear-all: it waits, is refused too on the retry, and then the queue is dropped (no loop)', async () => {
    const { store, server, sync, timers, tick } = setup()
    await sync.run()                                      // learns E1
    const gate = deferred()
    let sent = 0
    server.api.clearProgress = async epoch => {
      server.calls.push(`clear:${epoch ?? ''}`)
      if (++sent === 1) { await gate.promise; throw { response: { status: 409, data: { code: 'stale_epoch' } } } }   // A: refused, no epoch
      server.epoch = 'E9'                                  // B: another device cleared meanwhile
      server.rows.set('elsewhere', { videoId: 'elsewhere', position: 5, duration: 50, done: false, at: 3 })
      throw staleEpoch('E9')
    }
    tick(); store.clearAll()                              // A, under E1
    const idA = store.pending().clear!.id
    const running = sync.run()
    await Promise.resolve()
    tick(); store.clearAll()                              // B, while A is out
    const idB = store.pending().clear!.id
    tick(); store.record('fresh', 42, 1000)               // listening after B
    expect(idB).not.toBe(idA)

    gate.resolve()
    expect(await running).toBe('offline')
    // no rebase, no premature drop: B keeps its id and its old epoch, the listening is still queued
    expect(store.pending().clear).toEqual({ epoch: 'E1', id: idB })
    expect(store.pending().events.map(e => e.videoId)).toEqual(['fresh'])
    expect(store.epoch()).toBe('E1')
    expect(store.clearAck()).toBeNull()                   // A's answer was discarded
    expect(server.calls.filter(c => c.startsWith('clear'))).toEqual(['clear:E1'])
    expect(timers.filter(t => t.ms === RETRY_AFTER_FAILURE_MS)).toHaveLength(1)

    // the scheduled retry: B goes out under its old epoch and is refused too (this time with the epoch)
    const retry = timers.splice(0).find(t => t.ms === RETRY_AFTER_FAILURE_MS)!
    retry.fn()
    await vi.waitFor(() => expect(store.epoch()).toBe('E9'))
    await vi.waitFor(() => expect(store.get('elsewhere')?.position).toBe(5))
    expect(server.calls.filter(c => c.startsWith('clear'))).toEqual(['clear:E1', 'clear:E1'])   // B was sent as it was queued
    // same-id settlement: the queue is dropped, the server's snapshot adopted, B and the listening after it are gone
    expect(store.pending().clear).toBeNull()
    expect(store.pending().events).toEqual([])
    expect(store.pending().resets).toEqual([])
    expect(store.get('fresh')).toBeUndefined()
    expect(store.clearAck()).toBeNull()
    expect(server.calls.filter(c => c.startsWith('put'))).toEqual([])   // the listening was never sent
    expect(server.calls.filter(c => c.startsWith('get'))).toHaveLength(2)   // the first snapshot, then the adopting one

    // no loop: nothing is left to send, no further timer, a new run does nothing
    const callsBefore = server.calls.length
    expect(timers).toEqual([])
    await sync.run()
    expect(server.calls.length).toBe(callsBefore)
    expect(sent).toBe(2)
  })
})

describe('unsaved state of a profile that was switched away from', () => {
  it('is recovered, persisted once storage works again, and synchronized', async () => {
    let t = 1_000
    const data = new Map<string, string>()
    let broken = true
    const storage = {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => { if (broken) throw new Error('quota'); data.set(k, v) },
      removeItem: (k: string) => { data.delete(k) },
    }
    const store = createProgressStore(storage, () => t, { key: null })
    const server = new FakeServer()
    const sync = createProgressSync(store, server.api, { schedule: () => 0 })
    store.bind(1)
    await sync.run()                                   // learns E1 (storage cannot hold it)
    t++; store.record('a', 55, 1000)
    store.bind(2)
    expect(store.all()).toEqual({})
    store.bind(1)
    expect(store.get('a')?.position).toBe(55)
    broken = false
    t += FLUSH_EVERY_MS; store.flushIfDue()
    expect(JSON.parse(data.get('chrupipe-episode-progress:user-1')!).entries.a.position).toBe(55)
    await sync.run()
    expect(server.rows.get('a')?.position).toBe(55)
  })
})

/** Two profiles, each with its own server state; a request goes to the server of the profile bound when it is sent */
function twoProfiles() {
  let t = 1_000
  const data = new Map<string, string>()
  const failing = { throwOn: new Set<string>(), loseOn: new Set<string>() }
  const storage = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (failing.throwOn.has(k)) throw new Error('quota')
      if (!failing.loseOn.has(k)) data.set(k, v)
    },
    removeItem: (k: string) => { data.delete(k) },
  }
  const servers: Record<number, FakeServer> = { 1: new FakeServer(), 2: new FakeServer() }
  servers[2].epoch = 'F1'
  const attach = (st: ReturnType<typeof createProgressStore>) => {
    const at = () => servers[st.profile() as number]
    const api: ProgressApi = {
      getProgress: c => at().api.getProgress(c),
      putProgress: (e, i) => at().api.putProgress(e, i),
      resetProgress: (e, i) => at().api.resetProgress(e, i),
      clearProgress: e => at().api.clearProgress(e),
    }
    const timers: (() => void)[] = []
    return { sync: createProgressSync(st, api, { schedule: fn => { timers.push(fn); return timers.length } }), timers }
  }
  const store = createProgressStore(storage, () => t, { key: null })
  const { sync, timers } = attach(store)
  /** The page was closed and opened again: a new store and synchronizer over the same storage and servers */
  const reload = () => {
    const st = createProgressStore(storage, () => t, { key: null })
    return { store: st, ...attach(st) }
  }
  /** Lets the server act at once but delivers the answer (or error) only when released */
  const hold = <K extends keyof ProgressApi>(server: FakeServer, method: K, beforeAnswer?: () => void) => {
    const gate = deferred()
    const original = server.api[method] as (...a: unknown[]) => Promise<unknown>
    let used = false
    ;(server.api as unknown as Record<string, unknown>)[method] = async (...args: unknown[]) => {
      if (used) return original(...args)
      used = true
      beforeAnswer?.()
      let result: unknown, error: unknown, failed = false
      try { result = await original(...args) } catch (e) { error = e; failed = true }
      await gate.promise
      if (failed) throw error
      return result
    }
    return gate
  }
  return { store, servers, sync, timers, data, failing, reload, hold, tick: (ms = 1) => (t += ms) }
}

describe('profile switches while requests are in flight', () => {
  /** A has learned its epoch, cleared, and listened after the clear; the clear request is out, held */
  async function clearInFlight(h: ReturnType<typeof twoProfiles>, beforeAnswer?: () => void) {
    h.store.bind(1)
    await h.sync.run()
    h.tick(); h.store.clearAll()
    h.tick(); h.store.record('after', 11, 1000)
    const gate = h.hold(h.servers[1], 'clearProgress', beforeAnswer)
    const running = h.sync.run()
    await Promise.resolve()
    return { gate, running }
  }

  it('A -> B -> A: a clear-all that succeeds late is settled once for A; no second clear, nothing lost', async () => {
    const h = twoProfiles()
    const { gate, running } = await clearInFlight(h)
    h.store.bind(2); h.store.bind(1)
    gate.resolve()
    await running
    await vi.waitFor(() => expect(h.servers[1].rows.get('after')?.position).toBe(11))
    expect(h.servers[1].calls.filter(c => c.startsWith('clear'))).toEqual(['clear:E1'])
    expect(h.store.pending().clear).toBeNull()
    expect(h.store.epoch()).toBe(h.servers[1].epoch)
    expect(h.store.pending().events).toEqual([])
    expect(h.servers[2].calls).toEqual([])             // profile 2's server was never involved
  })

  it('A -> B -> A: a clear-all refused as stale late is not resent, and nothing is rebased on the old request', async () => {
    const h = twoProfiles()
    const { gate, running } = await clearInFlight(h, () => { h.servers[1].epoch = 'E9' })
    h.store.bind(2); h.store.bind(1)
    gate.resolve()
    await running
    await vi.waitFor(() => expect(h.store.epoch()).toBe('E9'))
    expect(h.servers[1].calls.filter(c => c.startsWith('clear'))).toEqual(['clear:E1'])   // the refusal is settled, not asked again
    expect(h.store.pending().clear).toBeNull()
  })

  it('A -> B -> A: a stale refusal with a newer clear of A\'s own rebases that one, and its later listening syncs under the new epoch', async () => {
    const h = twoProfiles()
    h.store.bind(1)
    await h.sync.run()
    h.tick(); h.store.clearAll()
    const gate = h.hold(h.servers[1], 'clearProgress', () => { h.servers[1].epoch = 'E9' })
    const running = h.sync.run()
    await Promise.resolve()
    h.tick(); h.store.clearAll()                        // A's newer clear
    h.tick(); h.store.record('fresh', 7, 1000)
    h.store.bind(2); h.store.bind(1)
    gate.resolve()
    await running
    await vi.waitFor(() => expect(h.servers[1].rows.get('fresh')?.position).toBe(7))
    expect(h.servers[1].calls.filter(c => c.startsWith('clear'))).toEqual(['clear:E1', 'clear:E9'])
    expect(h.store.pending().clear).toBeNull()
  })

  it('B\'s own clear-all while A\'s request is out neither rebases A\'s clear nor is consumed by A\'s answer', async () => {
    const h = twoProfiles()
    const { gate, running } = await clearInFlight(h)
    h.store.bind(2)
    h.tick(); h.store.clearAll()                        // B clears
    h.store.bind(1)
    gate.resolve()
    await running
    await vi.waitFor(() => expect(h.servers[1].rows.get('after')?.position).toBe(11))
    expect(h.servers[1].calls.filter(c => c.startsWith('clear'))).toEqual(['clear:E1'])   // A's clear: once, not rebased
    expect(h.store.pending().clear).toBeNull()
    h.store.bind(2)
    expect(h.store.pending().clear).not.toBeNull()      // B's clear is still B's, untouched by A's answer
    expect(h.servers[2].calls).toEqual([])
  })

  it('a late snapshot answer for A is dropped: B keeps its own state, A asks again when bound', async () => {
    const h = twoProfiles()
    h.servers[1].rows.set('theirs', { videoId: 'theirs', position: 50, duration: 100, done: false, at: 1 })
    h.store.bind(1)
    const gate = h.hold(h.servers[1], 'getProgress')
    const running = h.sync.run()
    await Promise.resolve()
    h.store.bind(2); h.tick(); h.store.record('b', 5, 1000)
    gate.resolve()
    await running
    await vi.waitFor(() => expect(h.servers[2].rows.has('b')).toBe(true))
    expect(h.store.get('theirs')).toBeUndefined()
    expect(h.store.epoch()).toBe('F1')                  // B's own epoch, learned from B's own server
    expect(Object.keys(h.store.all())).toEqual(['b'])
    h.store.bind(1); await h.sync.run()
    expect(h.store.get('theirs')?.position).toBe(50)
  })

  it('a late progress answer for A is dropped: B is untouched and A\'s update stays queued, then goes out again', async () => {
    const h = twoProfiles()
    h.store.bind(1)
    await h.sync.run()
    h.tick(); h.store.record('a', 10, 1000)
    const gate = h.hold(h.servers[1], 'putProgress')
    const running = h.sync.run()
    await Promise.resolve()
    h.store.bind(2); h.tick(); h.store.record('b', 5, 1000)
    gate.resolve()
    await running
    await vi.waitFor(() => expect(h.servers[2].rows.has('b')).toBe(true))
    expect(Object.keys(h.store.all())).toEqual(['b'])
    expect(h.servers[2].rows.has('a')).toBe(false)
    h.store.bind(1)
    expect(h.store.pending().events.map(e => e.videoId)).toEqual(['a'])   // not acknowledged by an answer nobody applied
    await h.sync.run()
    expect(h.store.pending().events).toEqual([])
    expect(h.servers[1].rows.get('a')?.position).toBe(10)
  })

  it('a late reset answer for A is dropped: B is untouched and A\'s reset stays queued, then is sent again', async () => {
    const h = twoProfiles()
    h.store.bind(1)
    await h.sync.run()
    h.store.reset('x')
    const gate = h.hold(h.servers[1], 'resetProgress')
    const running = h.sync.run()
    await Promise.resolve()
    h.store.bind(2); h.tick(); h.store.record('b', 5, 1000)
    gate.resolve()
    await running
    await vi.waitFor(() => expect(h.servers[2].rows.has('b')).toBe(true))
    expect(h.store.token('x')).toBeNull()
    h.store.bind(1)
    expect(h.store.pending().resets).toEqual(['x'])
    await h.sync.run()
    expect(h.store.pending().resets).toEqual([])
    expect(h.store.token('x')).not.toBeNull()
  })

  it('A -> B -> A: the same profile id is not enough, an answer from before the switch is not applied (snapshot and progress are asked again)', async () => {
    const h = twoProfiles()
    h.servers[1].rows.set('theirs', { videoId: 'theirs', position: 50, duration: 100, done: false, at: 1 })
    h.store.bind(1)
    const snap = h.hold(h.servers[1], 'getProgress')
    const first = h.sync.run()
    await Promise.resolve()
    h.store.bind(2); h.store.bind(1)
    snap.resolve()
    await first
    await vi.waitFor(() => expect(h.store.get('theirs')?.position).toBe(50))
    expect(h.servers[1].calls.filter(c => c.startsWith('get'))).toHaveLength(2)   // the first answer was dropped, a new run asked again

    h.tick(); h.store.record('a', 10, 1000)
    const put = h.hold(h.servers[1], 'putProgress')
    const second = h.sync.run()
    await Promise.resolve()
    h.store.bind(2); h.store.bind(1)
    put.resolve()
    await second
    await vi.waitFor(() => expect(h.store.pending().events).toEqual([]))
    expect(h.servers[1].calls.filter(c => c === 'put:a')).toHaveLength(2)         // dropped, then sent again by the fresh run
    expect(h.servers[1].rows.get('a')?.position).toBe(10)
  })

  it('ordinary switching still synchronizes each profile against its own server', async () => {
    const h = twoProfiles()
    h.store.bind(1); h.tick(); h.store.record('a', 1, 1000); await h.sync.run()
    h.store.bind(2); h.tick(); h.store.record('b', 2, 1000); await h.sync.run()
    h.store.bind(1); await h.sync.run()
    expect([...h.servers[1].rows.keys()]).toEqual(['a'])
    expect([...h.servers[2].rows.keys()]).toEqual(['b'])
    expect(Object.keys(h.store.all())).toEqual(['a'])
  })
})

const ACK1 = 'chrupipe-episode-progress:clear-ack:user-1'
const ACK2 = 'chrupipe-episode-progress:clear-ack:user-2'

describe('persisted clear-all acknowledgements', () => {
  /** A has learned E1, cleared, listened after the clear; the clear request is out (held), and B is bound before the answer comes */
  async function answerWhileBBound(h: ReturnType<typeof twoProfiles>, beforeAnswer?: () => void) {
    h.store.bind(1)
    await h.sync.run()
    h.tick(); h.store.clearAll()
    const clearId = h.store.pending().clear!.id
    h.tick(); h.store.record('after', 11, 1000)
    const gate = h.hold(h.servers[1], 'clearProgress', beforeAnswer)
    const running = h.sync.run()
    await Promise.resolve()
    h.store.bind(2)
    gate.resolve()
    await running
    return { clearId }
  }

  it('an answer that arrives while another profile is bound is stored for the original profile, under the clear-all\'s id', async () => {
    const h = twoProfiles()
    const { clearId } = await answerWhileBBound(h)
    expect(JSON.parse(h.data.get(ACK1)!)).toEqual({ id: clearId, sentEpoch: 'E1', outcome: 'ok', epoch: h.servers[1].epoch })
    expect(h.data.has(ACK2)).toBe(false)
    expect(h.store.clearAck()).toBeNull()              // the bound profile (B) has none
    expect(h.store.profile()).toBe(2)
  })

  it('rebinding the original profile settles it without sending the clear again; the listening after it goes out under the new epoch', async () => {
    const h = twoProfiles()
    await answerWhileBBound(h)
    h.store.bind(1); await h.sync.run()
    await vi.waitFor(() => expect(h.servers[1].rows.get('after')?.position).toBe(11))
    expect(h.servers[1].calls.filter(c => c.startsWith('clear'))).toEqual(['clear:E1'])
    expect(h.store.pending().clear).toBeNull()
    expect(h.store.epoch()).toBe(h.servers[1].epoch)
    expect(h.data.has(ACK1)).toBe(false)               // removed once the settlement was stored
  })

  it('a recreated store (page reloaded before A is rebound) loads the stored answer, settles it and keeps the listening', async () => {
    const h = twoProfiles()
    await answerWhileBBound(h)
    const r = h.reload()
    r.store.bind(1); await r.sync.run()
    await vi.waitFor(() => expect(h.servers[1].rows.get('after')?.position).toBe(11))
    expect(h.servers[1].calls.filter(c => c.startsWith('clear'))).toEqual(['clear:E1'])   // never asked again
    expect(r.store.pending().clear).toBeNull()
    expect(r.store.epoch()).toBe(h.servers[1].epoch)
    expect(h.data.has(ACK1)).toBe(false)
  })

  it('a stale refusal is stored the same way and settled after a reload without being resent', async () => {
    const h = twoProfiles()
    await answerWhileBBound(h, () => { h.servers[1].epoch = 'E9' })
    expect(JSON.parse(h.data.get(ACK1)!)).toMatchObject({ outcome: 'stale', sentEpoch: 'E1', epoch: 'E9' })
    const r = h.reload()
    r.store.bind(1); await r.sync.run()
    expect(h.servers[1].calls.filter(c => c.startsWith('clear'))).toEqual(['clear:E1'])
    expect(r.store.epoch()).toBe('E9')
    expect(r.store.pending().clear).toBeNull()
    expect(h.data.has(ACK1)).toBe(false)
  })

  it('an answer to an old clear-all does not consume a newer one: that one is rebased and sent, then the listening after it', async () => {
    const h = twoProfiles()
    h.store.bind(1)
    await h.sync.run()
    h.tick(); h.store.clearAll()
    const first = h.store.pending().clear!.id
    const gate = h.hold(h.servers[1], 'clearProgress')
    const running = h.sync.run()
    await Promise.resolve()
    h.tick(); h.store.clearAll()                        // a second clear-all, same epoch, a different id
    const second = h.store.pending().clear!.id
    expect(second).not.toBe(first)
    h.tick(); h.store.record('fresh', 7, 1000)
    h.store.bind(2)
    gate.resolve()                                      // the first one's answer comes late, while B is bound
    await running
    expect(JSON.parse(h.data.get(ACK1)!).id).toBe(first)
    h.store.bind(1); await h.sync.run()
    await vi.waitFor(() => expect(h.servers[1].rows.get('fresh')?.position).toBe(7))
    const clears = h.servers[1].calls.filter(c => c.startsWith('clear'))
    expect(clears).toHaveLength(2)
    expect(clears[0]).toBe('clear:E1')
    expect(clears[1]).not.toBe('clear:E1')               // the second went out, under the epoch the first produced
    expect(h.store.pending().clear).toBeNull()
    expect([...h.servers[1].rows.keys()]).toEqual(['fresh'])
    expect(h.data.has(ACK1)).toBe(false)
  })

  it('an answer that matches no queued clear-all is discarded and changes nothing', async () => {
    const h = twoProfiles()
    h.store.bind(1)
    await h.sync.run()
    h.tick(); h.store.clearAll()
    h.store.bind(2); h.store.bind(1)
    // an answer for some earlier clear-all, sent under another epoch than the queued one
    h.store.recordClearAck(1, { id: 'old-clear', sentEpoch: 'E0', outcome: 'ok', epoch: 'Z5' })
    await h.sync.run()
    expect(h.servers[1].calls.filter(c => c.startsWith('clear'))).toEqual(['clear:E1'])   // the queued clear was sent itself
    expect(h.store.pending().clear).toBeNull()
    expect(h.data.has(ACK1)).toBe(false)
  })

  it('an answer stored for profile A is never applied to profile B', async () => {
    const h = twoProfiles()
    h.store.bind(2)
    await h.sync.run()
    h.tick(); h.store.clearAll()                         // B has its own queued clear-all, under F1
    h.store.recordClearAck(1, { id: 'a-clear', sentEpoch: 'F1', outcome: 'ok', epoch: 'Z9' })
    await h.sync.run()
    expect(h.servers[2].calls.filter(c => c.startsWith('clear'))).toEqual(['clear:F1'])   // B sent its own
    expect(h.store.epoch()).toBe(h.servers[2].epoch)
    expect(h.store.epoch()).not.toBe('Z9')
    expect(JSON.parse(h.data.get(ACK1)!).id).toBe('a-clear')                               // A's is untouched
    expect(h.data.has(ACK2)).toBe(false)
  })

  it.each([['throws', 'throwOn'], ['is read back wrong', 'loseOn']] as const)('when storing the answer %s, the clear and the listening stay queued and nothing is resent; it is stored on a later try', async (_n, mode) => {
    const h = twoProfiles()
    h.store.bind(1)
    await h.sync.run()
    h.tick(); h.store.clearAll()
    h.tick(); h.store.record('after', 11, 1000)
    h.failing[mode].add(ACK1)
    expect(await h.sync.run()).toBe('offline')
    expect(h.store.pending().clear).not.toBeNull()       // not settled: the answer is not durable
    expect(h.store.pending().events.map(e => e.videoId)).toEqual(['after'])
    expect(h.store.clearAck()).not.toBeNull()            // held in memory
    expect(h.timers.length).toBeGreaterThan(0)           // a retry is scheduled
    expect(await h.sync.run()).toBe('offline')           // still failing: still queued, still not resent
    expect(h.servers[1].calls.filter(c => c.startsWith('clear'))).toEqual(['clear:E1'])
    expect(h.store.pending().events.map(e => e.videoId)).toEqual(['after'])

    h.failing[mode].clear()
    await h.sync.run()
    await vi.waitFor(() => expect(h.servers[1].rows.get('after')?.position).toBe(11))
    expect(h.servers[1].calls.filter(c => c.startsWith('clear'))).toEqual(['clear:E1'])
    expect(h.store.pending().clear).toBeNull()
    expect(h.data.has(ACK1)).toBe(false)
  })
})
