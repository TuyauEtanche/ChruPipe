import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchInPieces, PIECE_BYTES, PIECE_PARALLEL } from './pieces'

/** A fake server holding `size` bytes where byte i = i % 251 */
function server(size: number, opts: { failAt?: number; delay?: number } = {}) {
  let active = 0
  let peak = 0
  const fn = vi.fn(async (_url: string, init: RequestInit) => {
    const m = /bytes=(\d+)-(\d+)/.exec((init.headers as Record<string, string>).Range)!
    const from = Number(m[1])
    const to = Math.min(Number(m[2]), size - 1)
    active++; peak = Math.max(peak, active)
    await new Promise(r => setTimeout(r, opts.delay ?? 5))
    active--
    if (opts.failAt === from) return { ok: false, status: 500, headers: new Headers(), arrayBuffer: async () => new ArrayBuffer(0) }
    const bytes = new Uint8Array(to - from + 1).map((_, i) => (from + i) % 251)
    return {
      ok: true, status: 206,
      headers: new Headers({ 'content-range': `bytes ${from}-${to}/${size}`, 'content-type': 'audio/mp4' }),
      arrayBuffer: async () => bytes.buffer,
    }
  })
  return { fn, peak: () => peak }
}

afterEach(() => vi.unstubAllGlobals())

describe('fetchInPieces', () => {
  it('assembles pieces in order, several at a time', async () => {
    const size = PIECE_BYTES * 6 + 1234
    const s = server(size)
    vi.stubGlobal('fetch', s.fn)
    const { blob, pieces } = await fetchInPieces('/x')
    const bytes = new Uint8Array(await blob.arrayBuffer())
    expect(bytes.length).toBe(size)
    expect(pieces).toBe(7)
    for (const i of [0, PIECE_BYTES - 1, PIECE_BYTES, PIECE_BYTES * 3 + 7, size - 1]) expect(bytes[i]).toBe(i % 251)
    expect(blob.type).toBe('audio/mp4')
    expect(s.peak()).toBeGreaterThan(1)
    expect(s.peak()).toBeLessThanOrEqual(PIECE_PARALLEL)
  })

  it('a small file is one request', async () => {
    const s = server(5000)
    vi.stubGlobal('fetch', s.fn)
    const { blob, pieces } = await fetchInPieces('/x')
    expect(blob.size).toBe(5000)
    expect(pieces).toBe(1)
    expect(s.fn).toHaveBeenCalledTimes(1)
  })

  it('a failed piece fails the download', async () => {
    vi.stubGlobal('fetch', server(PIECE_BYTES * 5, { failAt: PIECE_BYTES * 2 }).fn)
    await expect(fetchInPieces('/x')).rejects.toThrow('HTTP 500')
  })

  it('a server that ignores ranges sends the whole file once', async () => {
    const fn = vi.fn(async () => ({ ok: true, status: 200, headers: new Headers(), arrayBuffer: async () => new ArrayBuffer(3000) }))
    vi.stubGlobal('fetch', fn)
    expect((await fetchInPieces('/x')).blob.size).toBe(3000)
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('passes the abort signal to every request', async () => {
    const s = server(PIECE_BYTES * 3)
    vi.stubGlobal('fetch', s.fn)
    const c = new AbortController()
    await fetchInPieces('/x', c.signal)
    for (const [, init] of s.fn.mock.calls) expect(init.signal).toBe(c.signal)
  })
})
