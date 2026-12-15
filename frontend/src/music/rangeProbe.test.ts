import { describe, expect, it, vi } from 'vitest'
import { probeRangeSupport } from './rangeProbe'

const res = (status: number, headers: Record<string, string>) =>
  ({ status, headers: new Headers(headers), body: { cancel: vi.fn(async () => {}) } }) as unknown as Response

describe('range probe', () => {
  it('asks for the first byte only', async () => {
    const f = vi.fn(async () => res(206, { 'content-range': 'bytes 0-0/52428800' }))
    await probeRangeSupport('/x', f as never)
    expect(f).toHaveBeenCalledWith('/x', expect.objectContaining({ headers: { Range: 'bytes=0-0' } }))
  })
  it('206 means ranges work, and gives the size', async () => {
    expect(await probeRangeSupport('/x', (async () => res(206, { 'content-range': 'bytes 0-0/1000' })) as never))
      .toEqual({ ranges: true, size: 1000 })
  })
  it('200 means the server ignored the range', async () => {
    expect(await probeRangeSupport('/x', (async () => res(200, { 'content-length': '500' })) as never))
      .toEqual({ ranges: false, size: 500 })
  })
  it('errors and offline say nothing', async () => {
    expect(await probeRangeSupport('/x', (async () => res(502, {})) as never)).toBeNull()
    expect(await probeRangeSupport('/x', (async () => { throw new TypeError('offline') }) as never)).toBeNull()
  })
})
