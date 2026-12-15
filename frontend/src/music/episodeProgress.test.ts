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
    get writes() { return writes },
    raw: () => data.get(PROGRESS_KEY),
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
