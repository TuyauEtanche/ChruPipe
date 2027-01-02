import { describe, expect, it } from 'vitest'
import type { MovieSource } from './api'
import { freshAttempts, matchingSource, recovery, runtimeSeconds, wrongLength } from './playing'

const source = (id: string, label = '', addon = 1, kind: 'direct' | 'convert' = 'direct'): MovieSource => ({ id, label, addon, kind })

describe('a version that will not play', () => {
  const sources = [source('a'), source('b'), source('c', '', 1, 'convert')]

  it('gets one new ticket, then the next direct version once, then gives up', () => {
    const attempts = freshAttempts()
    expect(recovery(attempts, sources, 'a')).toEqual({ action: 'renew', sourceId: 'a' })
    attempts.renewed = true
    expect(recovery(attempts, sources, 'a')).toEqual({ action: 'next', sourceId: 'b' })
    attempts.switched = true
    expect(recovery(attempts, sources, 'b')).toEqual({ action: 'give-up' })
    expect(recovery({ renewed: true, switched: false }, [source('a')], 'a')).toEqual({ action: 'give-up' })
  })
})

describe('the next episode', () => {
  it('takes the same add-on and resolution when it can', () => {
    const list = [source('x', '720p', 1), source('y', '1080p', 2), source('z', '1080p', 1)]
    expect(matchingSource(list, source('a', 'Film 1080p', 1))?.id).toBe('z')
    expect(matchingSource(list, source('a', '4K', 2))?.id).toBe('y')
    expect(matchingSource(list, undefined)?.id).toBe('x')
    expect(matchingSource([source('q', '', 1, 'convert')], undefined)).toBeUndefined()
  })
})

describe('the length', () => {
  it('is read from the title, and a fifth off is another film', () => {
    expect(runtimeSeconds('123 min')).toBe(7380)
    expect(runtimeSeconds('2h 3min')).toBe(7380)
    expect(runtimeSeconds('soon')).toBeNull()
    expect(wrongLength(6000, 5000)).toBe(false)
    expect(wrongLength(6000, 4000)).toBe(true)
    expect(wrongLength(null, 10)).toBe(false)
  })
})
