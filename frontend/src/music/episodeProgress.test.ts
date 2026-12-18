import { describe, expect, it } from 'vitest'
import {
  createProgressStore, FLUSH_EVERY_MS, isFinished, MAX_EPISODES, PROGRESS_KEY,
} from './episodeProgress'

function memoryStorage(initial?: string) {
  const data = new Map<string, string>()
  if (initial) data.set(PROGRESS_KEY, initial)
  let writes = 0
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => { writes++; data.set(k, v) },
    removeItem: (k: string) => { data.delete(k) },
    get writes() { return writes },
    raw: () => data.get(PROGRESS_KEY),
    raw7: () => data.get(`${PROGRESS_KEY}:user-7`) ?? '',
  }
}

describe('episode progress', () => {
  it('finished means near the end', () => {
    expect(isFinished(3590, 3600)).toBe(true)
    expect(isFinished(1800, 3600)).toBe(false)
    expect(isFinished(100, 0)).toBe(false)
  })

  it('keeps each episode separately', () => {
    const p = createProgressStore(null)
    p.record('a', 100, 1000)
    p.record('b', 400, 2000)
    expect(p.resumePosition('a')).toBe(100)
    expect(p.resumePosition('b')).toBe(400)
    expect(p.resumePosition('c')).toBe(0)
  })

  it('does not resume the first seconds or a finished episode', () => {
    const p = createProgressStore(null)
    p.record('a', 2, 1000)
    expect(p.resumePosition('a')).toBe(0)
    p.record('b', 995, 1000)
    expect(p.get('b')?.done).toBe(true)
    expect(p.resumePosition('b')).toBe(0)
    p.record('c', 500, 1000)
    p.markDone('c')
    expect(p.resumePosition('c')).toBe(0)
  })

  it('listening again after finishing un-finishes it', () => {
    const p = createProgressStore(null)
    p.record('a', 995, 1000)
    p.record('a', 50, 1000)
    expect(p.resumePosition('a')).toBe(50)
  })

  it('ignores junk and keeps a known duration when the new one is unknown', () => {
    const p = createProgressStore(null)
    p.record('', 10, 100)
    p.record('a', NaN, 100)
    p.record('a', -1, 100)
    expect(p.all()).toEqual({})
    p.record('a', 30, 1000)
    p.record('a', 40, NaN)
    expect(p.get('a')?.duration).toBe(1000)
  })

  it('writes to storage at most every 15 s, not on every update', () => {
    let t = 0
    const s = memoryStorage()
    const p = createProgressStore(s, () => t)
    t = 20_000
    p.record('a', 10, 1000)
    p.flushIfDue() // first write: long since "last write"
    expect(s.writes).toBe(1)
    for (let i = 0; i < 50; i++) { t += 200; p.record('a', 10 + i, 1000); p.flushIfDue() }
    expect(s.writes).toBe(1)
    t += FLUSH_EVERY_MS
    p.flushIfDue()
    expect(s.writes).toBe(2)
    p.flushIfDue() // nothing changed
    expect(s.writes).toBe(2)
  })

  it('flush() writes immediately only when something changed', () => {
    const s = memoryStorage()
    const p = createProgressStore(s)
    p.flush()
    expect(s.writes).toBe(0)
    p.record('a', 30, 100)
    p.flush()
    expect(s.writes).toBe(1)
    p.flush()
    expect(s.writes).toBe(1)
  })

  it('survives a reload', () => {
    const s = memoryStorage()
    const p = createProgressStore(s)
    p.record('a', 123, 1000)
    p.flush()
    const again = createProgressStore(s)
    expect(again.resumePosition('a')).toBe(123)
  })

  it('starts empty from corrupt or hostile storage', () => {
    expect(createProgressStore(memoryStorage('{not json')).all()).toEqual({})
    expect(createProgressStore(memoryStorage('[1,2]')).all()).toEqual({})
    const p = createProgressStore(memoryStorage(JSON.stringify({ a: { position: 'x' }, b: { position: 50, duration: 100, at: 1 } })))
    expect(Object.keys(p.all())).toEqual(['b'])
  })

  it('a full or blocked storage does not throw', () => {
    const p = createProgressStore({ getItem: () => null, setItem: () => { throw new Error('quota') } })
    p.record('a', 30, 100)
    expect(() => p.flush()).not.toThrow()
  })

  it('drops the oldest episodes past the limit', () => {
    let t = 0
    const p = createProgressStore(null, () => ++t)
    for (let i = 0; i < MAX_EPISODES + 20; i++) p.record(`e${i}`, 30, 1000)
    const ids = Object.keys(p.all())
    expect(ids).toHaveLength(MAX_EPISODES)
    expect(ids).not.toContain('e0')
    expect(ids).toContain(`e${MAX_EPISODES + 19}`)
  })

  it('forget removes an episode', () => {
    const p = createProgressStore(null)
    p.record('a', 30, 100)
    p.forget('a')
    expect(p.get('a')).toBeUndefined()
  })
})

// ── Synchronization cache (M5.1c, design D9) ──────────────────────────────

function syncStore(initial?: string) {
  let t = 1_000
  const s = memoryStorage(initial)
  const store = createProgressStore(s, () => t, { key: null })
  return { store, s, tick: (ms = 1) => { t += ms; return t }, now: () => t }
}

const srv = (videoId: string, position: number, at: number, resetToken: string | null = null) =>
  ({ videoId, position, duration: 1000, done: false, at, resetToken })

describe('episode progress cache: profiles', () => {
  it('lives in memory only until a profile is bound, and never shares across profiles', () => {
    const { store, s } = syncStore()
    store.record('a', 100, 1000)
    store.flush()
    expect(s.writes).toBe(0)                       // nobody bound: nothing is written anywhere

    store.bind(1)
    expect(store.get('a')).toBeUndefined()         // what was heard before sign-in is not adopted by anyone
    store.record('a', 200, 1000); store.flush()
    store.bind(2)
    expect(store.all()).toEqual({})                // profile 2 starts from its own (empty) state
    store.record('b', 300, 1000); store.flush()
    store.bind(1)
    expect(Object.keys(store.all())).toEqual(['a'])
    expect(store.resumePosition('a')).toBe(200)
    store.bind(2)
    expect(Object.keys(store.all())).toEqual(['b'])
    expect(store.profile()).toBe(2)
  })

  it('writes the profile that was bound before switching, under that profile\'s own key', () => {
    const { store, s } = syncStore()
    store.bind(7)
    store.record('a', 50, 1000)
    store.bind(8)                                  // switches without an explicit flush
    expect(JSON.parse(s.raw7()).entries.a.position).toBe(50)
    expect(store.all()).toEqual({})
  })

  it('a profile signing out leaves nothing behind for the next one', () => {
    const { store } = syncStore()
    store.bind(1)
    store.record('a', 50, 1000)
    store.bind(null)
    store.record('b', 60, 1000)                    // the player may still be running
    store.bind(2)
    expect(store.all()).toEqual({})
  })

  it('the first profile to sign in inherits the single-profile cache, once', () => {
    const legacy = JSON.stringify({ a: { position: 120, duration: 1000, at: 5, done: false } })
    const { store, s } = syncStore(legacy)
    store.bind(1)
    expect(store.resumePosition('a')).toBe(120)
    expect(store.pending().events.map(e => e.videoId)).toEqual(['a'])   // still to be sent
    expect(s.getItem(PROGRESS_KEY)).toBeNull()      // taken: no other profile can inherit it too
    store.bind(2)
    expect(store.all()).toEqual({})
  })
})

describe('episode progress cache: merging with the server', () => {
  it('tracks what is waiting to be sent, and sending clears it unless it changed meanwhile', () => {
    const { store, tick } = syncStore()
    store.bind(1)
    tick(); store.record('a', 100, 1000)
    const sent = store.pending().events
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ videoId: 'a', position: 100, resetToken: null })
    store.applySnapshot('E1', [])
    tick(); store.record('a', 150, 1000)           // listening went on while the request was in flight
    store.applyPut(sent, 'E1', [{ videoId: 'a', status: 'applied' }])
    expect(store.pending().events.map(e => e.position)).toEqual([150])
    const next = store.pending().events
    store.applyPut(next, 'E1', [{ videoId: 'a', status: 'applied' }])
    expect(store.pending().events).toEqual([])
  })

  it('the first sync keeps unsent local listening, takes newer server progress, and remembers tokens', () => {
    const { store } = syncStore()
    store.bind(1)
    store.record('mine', 500, 1000); store.record('both', 100, 1000)
    const localBothAt = store.get('both')!.at
    store.applySnapshot('E1', [srv('both', 900, localBothAt + 10, 'tokB'), srv('theirs', 40, 1)])
    expect(store.epoch()).toBe('E1')
    expect(store.get('mine')?.position).toBe(500)
    expect(store.get('both')?.position).toBe(900)          // the server's is newer
    expect(store.get('theirs')?.position).toBe(40)
    expect(store.token('both')).toBe('tokB')
    expect(store.pending().events.map(e => e.videoId)).toEqual(['mine'])
  })

  it('a local update newer than the server\'s stays queued; an older one yields', () => {
    const { store, tick } = syncStore()
    store.bind(1)
    store.applySnapshot('E1', [])
    tick(10); store.record('a', 300, 1000)
    const at = store.get('a')!.at
    store.applySnapshot('E1', [srv('a', 10, at - 5)])
    expect(store.get('a')?.position).toBe(300)
    expect(store.pending().events).toHaveLength(1)
    store.applySnapshot('E1', [srv('a', 777, at + 5)])
    expect(store.get('a')?.position).toBe(777)
    expect(store.pending().events).toHaveLength(0)
  })

  it('an episode synced before and gone from the server was reset elsewhere: it goes, unsent listening stays', () => {
    const { store } = syncStore()
    store.bind(1)
    store.applySnapshot('E1', [srv('old', 10, 1), srv('keep', 20, 1)])
    store.record('fresh', 30, 1000)
    store.applySnapshot('E1', [srv('keep', 20, 1)])
    expect(Object.keys(store.all()).sort()).toEqual(['fresh', 'keep'])
  })

  it('a new epoch (cleared elsewhere) replaces everything, unsent listening included, and drops queued work', () => {
    const { store } = syncStore()
    store.bind(1)
    store.applySnapshot('E1', [srv('a', 10, 1, 'tok')])
    store.record('b', 30, 1000)
    store.reset('a')
    store.applySnapshot('E2', [srv('z', 5, 9)])
    expect(store.epoch()).toBe('E2')
    expect(Object.keys(store.all())).toEqual(['z'])
    expect(store.pending()).toEqual({ events: [], resets: [], clear: null })
    expect(store.token('a')).toBeNull()
  })

  it('a stale answer drops the entry for good and learns the new token; listening after it is accepted', () => {
    const { store, tick } = syncStore()
    store.bind(1)
    store.applySnapshot('E1', [])
    tick(); store.record('a', 100, 1000)
    const sent = store.pending().events
    store.applyPut(sent, 'E1', [{ videoId: 'a', status: 'stale', resetToken: 'T9' }])
    expect(store.get('a')).toBeUndefined()
    expect(store.pending().events).toEqual([])      // never retried
    expect(store.token('a')).toBe('T9')
    tick(); store.record('a', 5, 1000)
    expect(store.pending().events[0]).toMatchObject({ videoId: 'a', resetToken: 'T9' })
  })

  it('an ignored answer takes the server\'s newer value; refused items are not retried', () => {
    const { store, tick } = syncStore()
    store.bind(1)
    store.applySnapshot('E1', [])
    tick(); store.record('a', 100, 1000); tick(); store.record('b', 10, 1000); tick(); store.record('c', 10, 1000)
    const sent = store.pending().events
    store.applyPut(sent, 'E1', [
      { videoId: 'a', status: 'ignored', current: srv('a', 800, store.get('a')!.at + 50) },
      { videoId: 'b', status: 'unknown_episode' },
      { videoId: 'c', status: 'limit' },
    ])
    expect(store.get('a')?.position).toBe(800)
    expect(store.pending().events).toEqual([])
    expect(store.get('b')).toBeDefined()
  })

  it('answers for another epoch are not applied', () => {
    const { store, tick } = syncStore()
    store.bind(1)
    store.applySnapshot('E2', [])
    tick(); store.record('a', 100, 1000)
    store.applyPut(store.pending().events, 'E1', [{ videoId: 'a', status: 'applied' }])
    expect(store.pending().events).toHaveLength(1)
  })
})

describe('episode progress cache: resets and clear-all', () => {
  it('reset forgets locally, queues the reset, and the new token drops listening recorded meanwhile', () => {
    const { store, tick } = syncStore()
    store.bind(1)
    store.applySnapshot('E1', [srv('a', 100, 1)])
    store.reset('a')
    expect(store.get('a')).toBeUndefined()
    expect(store.pending().resets).toEqual(['a'])
    tick(); store.record('a', 7, 1000)             // played again before the reset reached the server
    store.applyReset(['a'], [{ videoId: 'a', status: 'reset', resetToken: 'R1' }])
    expect(store.pending().resets).toEqual([])
    expect(store.token('a')).toBe('R1')
    expect(store.get('a')).toBeUndefined()         // it carried the old token: stale
    tick(); store.record('a', 9, 1000)
    expect(store.pending().events[0].resetToken).toBe('R1')
  })

  it('a snapshot does not bring back an episode whose reset is still queued', () => {
    const { store } = syncStore()
    store.bind(1)
    store.applySnapshot('E1', [srv('a', 100, 1)])
    store.reset('a')
    store.applySnapshot('E1', [srv('a', 100, 1)])
    expect(store.get('a')).toBeUndefined()
  })

  it('clear-all wipes everything, queues itself under the current epoch, and keeps listening that follows', () => {
    const { store, tick } = syncStore()
    store.bind(1)
    store.applySnapshot('E1', [srv('a', 100, 1, 'tok')])
    store.record('b', 10, 1000)
    store.clearAll()
    expect(store.all()).toEqual({})
    expect(store.token('a')).toBeNull()
    expect(store.pending()).toEqual({ events: [], resets: [], clear: { epoch: 'E1', id: expect.any(String) } })
    tick(); store.record('c', 20, 1000)
    store.applyClear('E2')
    expect(store.epoch()).toBe('E2')
    expect(store.pending().clear).toBeNull()
    expect(Object.keys(store.all())).toEqual(['c'])
    expect(store.pending().events.map(e => e.videoId)).toEqual(['c'])
  })

  it('dropQueued discards queued resets, clear and unsent updates', () => {
    const { store } = syncStore()
    store.bind(1)
    store.applySnapshot('E1', [])
    store.record('a', 10, 1000); store.reset('b'); store.clearAll()
    store.record('c', 10, 1000)
    store.dropQueued()
    expect(store.pending()).toEqual({ events: [], resets: [], clear: null })
  })

  it('queued work survives a reload, per profile', () => {
    const { store, s } = syncStore()
    store.bind(3)
    store.applySnapshot('E1', [srv('a', 1, 1)])
    store.record('b', 50, 1000); store.reset('a'); store.flush()
    const again = createProgressStore(s, Date.now, { key: null })
    again.bind(3)
    expect(again.epoch()).toBe('E1')
    expect(again.pending().resets).toEqual(['a'])
    expect(again.pending().events.map(e => e.videoId)).toEqual(['b'])
    const other = createProgressStore(s, Date.now, { key: null })
    other.bind(4)
    expect(other.epoch()).toBeNull()
    expect(other.pending()).toEqual({ events: [], resets: [], clear: null })
  })
})

describe('episode progress cache: write cadence is unchanged', () => {
  it('still writes at most every FLUSH_EVERY_MS, and only a write tells the synchronizer', () => {
    const { store, s, tick } = syncStore()
    store.bind(1)
    const writes0 = s.writes
    let changes = 0
    store.onChange(() => { changes++ })
    tick(20_000); store.record('a', 10, 1000); store.flushIfDue()
    expect(s.writes - writes0).toBe(1); expect(changes).toBe(1)
    for (let i = 0; i < 50; i++) { tick(200); store.record('a', 10 + i, 1000); store.flushIfDue() }
    expect(s.writes - writes0).toBe(1); expect(changes).toBe(1)
    tick(FLUSH_EVERY_MS); store.flushIfDue()
    expect(s.writes - writes0).toBe(2); expect(changes).toBe(2)
  })
})

/** Storage whose writes can be made to fail (throw) or to be lost silently, per key */
function flakyStorage(initial: Record<string, string> = {}) {
  const data = new Map<string, string>(Object.entries(initial))
  const mode = { throwOn: new Set<string>(), loseOn: new Set<string>(), removeFails: false }
  return {
    mode,
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (mode.throwOn.has(k)) throw new Error('QuotaExceededError')
      if (!mode.loseOn.has(k)) data.set(k, v)
    },
    removeItem: (k: string) => { if (mode.removeFails) throw new Error('blocked'); data.delete(k) },
  }
}

const LEGACY = JSON.stringify({
  a: { position: 120, duration: 1000, at: 5, done: false },
  b: { position: 30, duration: 500, at: 6, done: false },
})
const OWNER_KEY = `${PROGRESS_KEY}:legacy-owner`
const USER1 = `${PROGRESS_KEY}:user-1`

function migrating(initial: Record<string, string> = { [PROGRESS_KEY]: LEGACY }) {
  let t = 1_000
  const s = flakyStorage(initial)
  const store = createProgressStore(s, () => t, { key: null })
  return { store, s, tick: (ms = 1) => (t += ms) }
}

describe('episode progress cache: legacy migration is failure-safe', () => {
  it('a destination write that throws leaves the legacy key intact, and the next sign-in completes it', () => {
    const { store, s } = migrating()
    s.mode.throwOn.add(USER1)
    store.bind(1)
    expect(s.data.get(PROGRESS_KEY)).toBe(LEGACY)               // nothing lost
    expect(store.resumePosition('a')).toBe(120)                  // usable in memory meanwhile
    expect(s.data.has(USER1)).toBe(false)

    s.mode.throwOn.clear()
    store.bind(null); store.bind(1)                              // retried
    expect(s.data.has(PROGRESS_KEY)).toBe(false)
    expect(JSON.parse(s.data.get(USER1)!).entries.a.position).toBe(120)
  })

  it('a write that is silently lost is not trusted: the destination is read back before the legacy key goes', () => {
    const { store, s } = migrating()
    s.mode.loseOn.add(USER1)
    store.bind(1)
    expect(s.data.get(PROGRESS_KEY)).toBe(LEGACY)
    s.mode.loseOn.clear()
    store.bind(null); store.bind(1)
    expect(s.data.has(PROGRESS_KEY)).toBe(false)
    expect(Object.keys(JSON.parse(s.data.get(USER1)!).entries).sort()).toEqual(['a', 'b'])
  })

  it('an interrupted migration (destination written, legacy removal failed) retries without loss or duplication', () => {
    const { store, s } = migrating()
    s.mode.removeFails = true
    store.bind(1)
    expect(s.data.get(PROGRESS_KEY)).toBe(LEGACY)               // removal failed: still there
    expect(Object.keys(JSON.parse(s.data.get(USER1)!).entries).sort()).toEqual(['a', 'b'])

    s.mode.removeFails = false
    store.bind(null); store.bind(1)
    expect(s.data.has(PROGRESS_KEY)).toBe(false)
    expect(Object.keys(store.all()).sort()).toEqual(['a', 'b'])
    expect(store.pending().events).toHaveLength(2)

    store.bind(2)                                                // the claim stays with profile 1
    expect(store.all()).toEqual({})
  })

  it('while the legacy key is still there after an interruption, another profile cannot take it', () => {
    const { store, s } = migrating()
    s.mode.removeFails = true
    store.bind(1)
    store.bind(2)
    expect(store.all()).toEqual({})
    expect(s.data.get(OWNER_KEY)).toBe('1')
  })

  it('data already under the profile\'s own key is never overwritten by legacy data', () => {
    const own = JSON.stringify({ v: 2, epoch: 'E1', entries: { a: { position: 900, duration: 1000, at: 50, done: false } }, tokens: {}, pending: [], resets: [], clear: null })
    const { store, s } = migrating({ [PROGRESS_KEY]: LEGACY, [USER1]: own })
    store.bind(1)
    expect(store.get('a')?.position).toBe(900)
    expect(store.get('b')).toBeUndefined()
    expect(s.data.get(USER1)).toBe(own)
    expect(s.data.get(PROGRESS_KEY)).toBe(LEGACY)               // not ours to take or delete
  })

  it('a retry keeps newer local listening over the older legacy value', () => {
    const { store, s, tick } = migrating()
    s.mode.throwOn.add(USER1)
    store.bind(1)
    tick(); store.record('a', 700, 1000)                         // listened further before the retry
    s.mode.throwOn.clear()
    store.flush()                                                // lands in storage now
    store.bind(null); store.bind(1)
    expect(store.get('a')?.position).toBe(700)
    expect(s.data.has(PROGRESS_KEY)).toBe(false)
  })

  it('repeating the migration is harmless', () => {
    const { store, s } = migrating()
    store.bind(1); store.bind(1); store.bind(null); store.bind(1); store.bind(2); store.bind(1)
    expect(Object.keys(store.all()).sort()).toEqual(['a', 'b'])
    expect(s.data.has(PROGRESS_KEY)).toBe(false)
  })
})

describe('episode progress cache: a failed storage write is not taken for a success', () => {
  it('the cache stays dirty and the next due flush writes it', () => {
    const { store, s, tick } = migrating({})
    store.bind(1)
    store.record('a', 100, 1000)
    s.mode.throwOn.add(USER1)
    expect(store.flush()).toBe(false)
    expect(s.data.has(USER1)).toBe(false)
    s.mode.throwOn.clear()
    tick(FLUSH_EVERY_MS); store.flushIfDue()
    expect(JSON.parse(s.data.get(USER1)!).entries.a.position).toBe(100)
  })
})

describe('episode progress cache: refused work', () => {
  it('a missing item or a malformed answer is not a refusal: the update stays queued', () => {
    const { store, tick } = syncStore()
    store.bind(1)
    store.applySnapshot('E1', [])
    tick(); store.record('a', 10, 1000); tick(); store.record('b', 10, 1000)
    const sent = store.pending().events
    const out = store.applyPut(sent, 'E1', [{ videoId: 'a', status: 'applied' }])
    expect(out.unconfirmed).toEqual(['b'])
    expect(store.pending().events.map(e => e.videoId)).toEqual(['b'])
    const bad = store.applyPut(store.pending().events, 'E1', undefined as unknown as [])
    expect(bad.unconfirmed).toEqual(['b'])
    expect(store.pending().events.map(e => e.videoId)).toEqual(['b'])
  })

  it('unknown_episode and limit are confirmed refusals: reported, no longer queued, entry kept', () => {
    const { store, tick } = syncStore()
    store.bind(1)
    store.applySnapshot('E1', [])
    tick(); store.record('b', 10, 1000); tick(); store.record('c', 10, 1000)
    const out = store.applyPut(store.pending().events, 'E1', [
      { videoId: 'b', status: 'unknown_episode' }, { videoId: 'c', status: 'limit' },
    ])
    expect(out.refused).toEqual([{ videoId: 'b', code: 'unknown_episode' }, { videoId: 'c', code: 'limit' }])
    expect(store.pending().events).toEqual([])
    expect(store.get('b')).toBeDefined()
  })

  it('an unanswered reset stays queued; an unknown_episode reset is refused for good', () => {
    const { store } = syncStore()
    store.bind(1)
    store.applySnapshot('E1', [])
    store.reset('x'); store.reset('y')
    const out = store.applyReset(['x', 'y'], [{ videoId: 'y', status: 'unknown_episode' }])
    expect(out.unconfirmed).toEqual(['x'])
    expect(out.refused).toEqual([{ videoId: 'y', code: 'unknown_episode' }])
    expect(store.pending().resets).toEqual(['x'])
  })
})

describe('episode progress cache: legacy ownership and unsaved state across profiles', () => {
  it('the first profile claims the legacy cache even when it has data of its own; profile 2 gets none of it', () => {
    const own = JSON.stringify({ v: 2, epoch: 'E1', entries: { mine: { position: 900, duration: 1000, at: 50, done: false } }, tokens: {}, pending: [], resets: [], clear: null })
    const { store, s } = migrating({ [PROGRESS_KEY]: LEGACY, [USER1]: own })
    store.bind(1)
    expect(Object.keys(store.all())).toEqual(['mine'])
    expect(s.data.get(USER1)).toBe(own)                      // unchanged
    expect(s.data.get(OWNER_KEY)).toBe('1:own')              // claimed by profile 1
    store.bind(2)
    expect(store.all()).toEqual({})                          // none of the legacy data
    expect(s.data.has(`${PROGRESS_KEY}:user-2`)).toBe(false)
    store.bind(1); store.bind(2)
    expect(store.all()).toEqual({})
    expect(Object.keys(JSON.parse(s.data.get(USER1)!).entries)).toEqual(['mine'])   // still not merged
  })

  it('a claim that cannot be written leaves the legacy cache for a safe retry', () => {
    const own = JSON.stringify({ v: 2, epoch: null, entries: {}, tokens: {}, pending: [], resets: [], clear: null })
    const { store, s } = migrating({ [PROGRESS_KEY]: LEGACY, [USER1]: own })
    s.mode.throwOn.add(OWNER_KEY)
    store.bind(1); store.bind(2)
    expect(s.data.get(PROGRESS_KEY)).toBe(LEGACY)
    expect(s.data.has(OWNER_KEY)).toBe(false)
    s.mode.throwOn.clear()
    store.bind(null); store.bind(1)
    expect(s.data.get(OWNER_KEY)).toBe('1:own')
  })

  it('unsynchronized progress survives a profile switch when storage refuses the write, and stays isolated', () => {
    const { store, s, tick } = migrating({})
    store.bind(1)
    store.applySnapshot('E1', [])
    tick(); store.record('a', 100, 1000)
    s.mode.throwOn.add(USER1)
    store.bind(2)                                              // the write for profile 1 fails here
    expect(store.all()).toEqual({})                            // profile 2 sees nothing of profile 1
    expect(store.epoch()).toBeNull()
    tick(); store.record('b', 5, 1000)
    store.bind(1)
    expect(store.get('a')?.position).toBe(100)                 // recovered
    expect(store.get('b')).toBeUndefined()
    expect(store.epoch()).toBe('E1')
    expect(store.pending().events.map(e => e.videoId)).toEqual(['a'])

    s.mode.throwOn.clear()
    tick(FLUSH_EVERY_MS); store.flushIfDue()                   // persisted at the usual cadence
    expect(JSON.parse(s.data.get(USER1)!).entries.a.position).toBe(100)
    store.bind(2)
    expect(Object.keys(store.all())).toEqual(['b'])            // profile 2's own unsaved listening was kept too, and is its own
  })

  it('an ordinary switch is unchanged: each profile gets its own state back', () => {
    const { store, s } = migrating({})
    store.bind(1); store.record('a', 10, 1000)
    store.bind(2); store.record('b', 20, 1000)
    store.bind(1)
    expect(Object.keys(store.all())).toEqual(['a'])
    store.bind(2)
    expect(Object.keys(store.all())).toEqual(['b'])
    expect(s.data.has(USER1)).toBe(true)
  })
})

describe('episode progress cache: clear-all identities', () => {
  it('every clear-all gets its own random id, kept through rebase, hydration and profile switches', () => {
    const { store } = migrating({})
    store.bind(1)
    store.clearAll()
    const first = store.pending().clear!
    expect(first.id).toMatch(/^[0-9a-f]{32}$/)
    store.clearAll()
    const second = store.pending().clear!
    expect(second.id).not.toBe(first.id)
    store.rebaseClear('E7')
    expect(store.pending().clear).toEqual({ epoch: 'E7', id: second.id })
    store.bind(2); store.bind(1)
    expect(store.pending().clear).toEqual({ epoch: 'E7', id: second.id })
  })

  it('applying the answer to an older clear-all keeps a newer one queued, on the new epoch, with its own id', () => {
    const { store } = migrating({})
    store.bind(1)
    store.applySnapshot('E1', [])
    store.clearAll(); const older = store.pending().clear!.id
    store.clearAll(); const newer = store.pending().clear!.id
    store.applyClear('E2', older)
    expect(store.pending().clear).toEqual({ epoch: 'E2', id: newer })
    store.applyClear('E3', newer)
    expect(store.pending().clear).toBeNull()
  })

  it('a clear-all queued before ids existed is not lost: it gets one when loaded', () => {
    const old = JSON.stringify({ v: 2, epoch: 'E1', entries: {}, tokens: {}, pending: [], resets: [], clear: { epoch: 'E1' } })
    const { store } = migrating({ [USER1]: old })
    store.bind(1)
    expect(store.pending().clear).toEqual({ epoch: 'E1', id: expect.stringMatching(/^[0-9a-f]{32}$/) })
  })

  it('an answer is stored per profile, read back from storage, and forgotten only once the cache itself is stored', () => {
    const { store, s } = migrating({})
    store.bind(1)
    const ack = { id: 'x', sentEpoch: 'E1', outcome: 'ok' as const, epoch: 'E2' }
    expect(store.recordClearAck(1, ack)).toBe(true)
    expect(store.recordClearAck(2, { ...ack, id: 'y' })).toBe(true)
    expect(store.clearAck()).toEqual(ack)               // the bound profile's, not profile 2's
    store.record('a', 10, 1000)                          // the cache is dirty
    s.mode.throwOn.add(USER1)
    expect(store.dropClearAck()).toBe(false)            // its settlement is not stored: the answer stays
    expect(s.data.has(`${PROGRESS_KEY}:clear-ack:user-1`)).toBe(true)
    s.mode.throwOn.clear()
    expect(store.dropClearAck()).toBe(true)
    expect(s.data.has(`${PROGRESS_KEY}:clear-ack:user-1`)).toBe(false)
    expect(s.data.has(`${PROGRESS_KEY}:clear-ack:user-2`)).toBe(true)
  })
})
