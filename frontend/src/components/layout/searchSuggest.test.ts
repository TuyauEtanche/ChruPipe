import { describe, expect, it } from 'vitest'
import { buildEntries, createSuggester, moveActive, type SuggestState } from './searchSuggest'

/** Fake clock: timers only run when we say so */
function harness(fetchImpl: (q: string, service: string, signal: AbortSignal) => Promise<string[]>) {
  const states: SuggestState[] = []
  let pending: { fn: () => void; id: number }[] = []
  let nextId = 1
  const s = createSuggester({
    fetch: fetchImpl,
    onChange: st => states.push(st),
    setTimer: fn => { const id = nextId++; pending.push({ fn, id }); return id },
    clearTimer: id => { pending = pending.filter(p => p.id !== id) },
  })
  const fire = () => { const p = pending; pending = []; p.forEach(x => x.fn()) }
  return { s, states, fire, pendingCount: () => pending.length, last: () => states[states.length - 1] }
}

const deferred = <T,>() => {
  let resolve!: (v: T) => void, reject!: (e: unknown) => void
  const promise = new Promise<T>((a, b) => { resolve = a; reject = b })
  return { promise, resolve, reject }
}
const tick = () => new Promise(r => setTimeout(r, 0))

describe('createSuggester', () => {
  it('waits for the debounce and only asks once for a burst of typing', async () => {
    const calls: string[] = []
    const h = harness(async q => { calls.push(q); return [q + ' a'] })
    h.s.update('lo', 'youtube'); h.s.update('lof', 'youtube'); h.s.update('lofi', 'youtube')
    expect(h.pendingCount()).toBe(1)
    expect(calls).toEqual([])
    h.fire(); await tick()
    expect(calls).toEqual(['lofi'])
    expect(h.last()).toEqual({ status: 'ready', items: ['lofi a'] })
  })

  it('makes no request for text shorter than the minimum or blank', () => {
    const calls: string[] = []
    const h = harness(async q => { calls.push(q); return [] })
    h.s.update('l', 'youtube'); h.s.update('   ', 'youtube'); h.s.update('', 'youtube')
    expect(h.pendingCount()).toBe(0)
    h.fire()
    expect(calls).toEqual([])
    expect(h.last().status).toBe('idle')
  })

  it('ignores a slow answer for an older query', async () => {
    const slow = deferred<string[]>(), fast = deferred<string[]>()
    const h = harness(q => (q === 'lo' ? slow.promise : fast.promise))
    h.s.update('lo', 'youtube'); h.fire()
    h.s.update('lofi', 'youtube'); h.fire()
    fast.resolve(['lofi beats']); await tick()
    slow.resolve(['lo old']); await tick()
    expect(h.last()).toEqual({ status: 'ready', items: ['lofi beats'] })
    expect(h.states.some(s => s.items.includes('lo old'))).toBe(false)
  })

  it('aborts the older request when the text changes', () => {
    const signals: AbortSignal[] = []
    const h = harness((_q, _s, signal) => { signals.push(signal); return new Promise(() => {}) })
    h.s.update('lo', 'youtube'); h.fire()
    h.s.update('lofi', 'youtube')
    expect(signals[0].aborted).toBe(true)
  })

  it('an old failure cannot replace newer suggestions', async () => {
    const old = deferred<string[]>()
    const h = harness(q => (q === 'lo' ? old.promise : Promise.resolve(['lofi mix'])))
    h.s.update('lo', 'youtube'); h.fire()
    h.s.update('lofi', 'youtube'); h.fire(); await tick()
    old.reject(new Error('boom')); await tick()
    expect(h.last()).toEqual({ status: 'ready', items: ['lofi mix'] })
  })

  it('reports a failure as an error with no items', async () => {
    const h = harness(() => Promise.reject(new Error('502')))
    h.s.update('lofi', 'youtube'); h.fire(); await tick()
    expect(h.last()).toEqual({ status: 'error', items: [] })
  })

  it('shows loading and keeps the previous list meanwhile', async () => {
    const second = deferred<string[]>()
    let n = 0
    const h = harness(() => (++n === 1 ? Promise.resolve(['lo a']) : second.promise))
    h.s.update('lo', 'youtube'); h.fire(); await tick()
    h.s.update('lof', 'youtube'); h.fire()
    expect(h.last()).toEqual({ status: 'loading', items: ['lo a'] })
  })

  it('cancel drops a pending request and any late answer', async () => {
    const d = deferred<string[]>()
    const h = harness(() => d.promise)
    h.s.update('lofi', 'youtube'); h.fire()
    h.s.cancel()
    d.resolve(['late']); await tick()
    expect(h.states.some(s => s.status === 'ready')).toBe(false)
    h.s.update('lofi', 'youtube')
    h.s.cancel()
    expect(h.pendingCount()).toBe(0)
  })

  it('passes the selected service along', async () => {
    const seen: string[] = []
    const h = harness(async (_q, service) => { seen.push(service); return [] })
    h.s.update('lofi', 'soundcloud'); h.fire(); await tick()
    expect(seen).toEqual(['soundcloud'])
  })
})

describe('buildEntries', () => {
  it('lists recents first and drops suggestions that duplicate them', () => {
    expect(buildEntries(['Lofi'], ['lofi', 'lofi beats'])).toEqual([
      { kind: 'recent', text: 'Lofi' },
      { kind: 'suggestion', text: 'lofi beats' },
    ])
  })
})

describe('moveActive', () => {
  it('wraps through "nothing highlighted"', () => {
    expect(moveActive(-1, 3, 'ArrowDown')).toBe(0)
    expect(moveActive(2, 3, 'ArrowDown')).toBe(-1)
    expect(moveActive(-1, 3, 'ArrowUp')).toBe(2)
    expect(moveActive(0, 3, 'ArrowUp')).toBe(-1)
    expect(moveActive(-1, 0, 'ArrowDown')).toBe(-1)
  })
})
