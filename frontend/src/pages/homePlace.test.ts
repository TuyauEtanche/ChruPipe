import { describe, expect, it } from 'vitest'
import { hasNewVideos, readPlace, savePlace } from './homePlace'
import hooks from '../hooks/index.ts?raw'
import type { VideoModel } from '../types'

const videos = (...ids: string[]) => ids.map(id => ({ id }) as VideoModel)

function memory(): Storage {
  const items = new Map<string, string>()
  return {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
    removeItem: (k: string) => void items.delete(k),
  } as Storage
}

describe('Home keeps its place', () => {
  it('does not start a new list when the feed refresh finishes', () => {
    expect(hooks).toContain("queryKey: ['home-feed'],")
    expect(hooks).not.toMatch(/queryKey: \['home-feed', /)
  })

  it('offers new videos only when there are some', () => {
    expect(hasNewVideos(videos('a', 'b'), videos('b', 'a'))).toBe(false)
    expect(hasNewVideos(videos('a', 'b'), videos('c', 'a'))).toBe(true)
  })

  it('remembers the place across a reload, and forgets it at the top', () => {
    const storage = memory()
    savePlace({ pages: 3, recency: 'all', videoId: 'v90', offset: -12 }, storage)
    expect(readPlace(storage)).toEqual({ pages: 3, recency: 'all', videoId: 'v90', offset: -12 })
    savePlace(null, storage)
    expect(readPlace(storage)).toBeNull()
  })

  it('ignores a damaged value and limits how many pages come back', () => {
    const storage = memory()
    storage.setItem('chrupipe-home-place', '{nope')
    expect(readPlace(storage)).toBeNull()
    savePlace({ pages: 9999, recency: 'all', videoId: 'v', offset: 0 }, storage)
    expect(readPlace(storage)?.pages).toBe(25)
  })
})
