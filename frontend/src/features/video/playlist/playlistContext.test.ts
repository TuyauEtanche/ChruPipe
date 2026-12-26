import { describe, expect, it } from 'vitest'
import { buildContext, fetchContext, forgetContext, loadContext, playlistHeading, playlistNext, playlistPosition, playlistWatchPath, saveContext, shuffled, MAX_PLAYLIST_VIDEOS } from './playlistContext'
import type { VideoModel } from '../../../types'

const v = (id: string, over: Partial<VideoModel> = {}) => ({
  id, title: `T ${id}`, uploader: 'U', uploaderUrl: '', duration: 100, viewCount: 0, uploadDate: '',
  thumbnailUrl: '', url: `https://www.youtube.com/watch?v=${id}`, service: 'youtube', ...over,
}) as VideoModel
const memory = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, x: string) => void m.set(k, x), removeItem: (k: string) => void m.delete(k) } }
const ids = (c: ReturnType<typeof buildContext>) => c.videos.map(x => x.videoId)

describe('play order', () => {
  it('keeps YouTube order, drops live streams and caps the length', () => {
    const ctx = buildContext('PL1', 'Mix', 'Rick', [v('a'), v('live', { isLive: true, duration: -1 }), v('b')], false)
    expect(ids(ctx)).toEqual(['a', 'b'])
    expect(buildContext('PL1', 'Mix', 'Rick', Array.from({ length: 400 }, (_, i) => v(`v${i}`)), false).videos).toHaveLength(MAX_PLAYLIST_VIDEOS)
  })
  it('shuffles into the same videos in another order', () => {
    const list = ['a', 'b', 'c', 'd', 'e'].map(id => v(id))
    let n = 0
    const random = () => [0.9, 0.1, 0.5, 0.3][n++ % 4]
    const order = ids(buildContext('PL1', 'Mix', 'Rick', list, true, random))
    expect([...order].sort()).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(order).not.toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(shuffled([1, 2, 3], () => 0)).toEqual([2, 3, 1])
  })
  it('keeps the shuffled order for the session, not a new one per page load', () => {
    const store = memory()
    const ctx = buildContext('PL1', 'Mix', 'Rick', ['a', 'b', 'c', 'd'].map(id => v(id)), true)
    saveContext(ctx, store)
    expect(ids(loadContext('PL1', store)!)).toEqual(ids(ctx))
    expect(loadContext('PL2', store)).toBeNull()
    store.setItem('chrupipe.playlist-context.bad', 'not json')
    expect(loadContext('bad', store)).toBeNull()
  })
})

describe('next playlist item', () => {
  const ctx = buildContext('PL1', 'Mix', 'Rick', ['a', 'b', 'c'].map(id => v(id)), false)
  it('is the one after the current video, and null at the end', () => {
    expect(playlistNext(ctx, 'a', 0)).toMatchObject({ index: 1, video: { videoId: 'b' } })
    expect(playlistNext(ctx, 'c', 2)).toBeNull()
  })
  it('finds the video by id when the index in the address is stale, and ignores videos not in the list', () => {
    expect(playlistNext(ctx, 'b', 0)).toMatchObject({ index: 2, video: { videoId: 'c' } })
    expect(playlistNext(ctx, 'zzz', 0)).toBeNull()
    expect(playlistNext(null, 'a', 0)).toBeNull()
  })
  it('builds a Watch address with the playlist and position', () => {
    expect(playlistWatchPath({ videoId: 'abc' }, 'PL1', 3)).toBe('/watch/abc?list=PL1&index=3')
    expect(playlistWatchPath({ videoId: 'x', url: 'https://peertube.example/w/x' }, 'PL1', 0)).toBe('/watch?url=https%3A%2F%2Fpeertube.example%2Fw%2Fx&list=PL1&index=0')
  })
})

describe('playlist heading and resume', () => {
  const ctx = buildContext('PL1', 'Best of 2024', 'AstralSpiff', ['a', 'b', 'c'].map(id => v(id)), false)
  it('words the heading like YouTube: title, channel, position of total', () => {
    expect(playlistHeading(ctx, 2)).toBe('Best of 2024 · AstralSpiff · 3/3')
    expect(playlistHeading({ ...ctx, uploader: '' }, 0)).toBe('Best of 2024 · 1/3')
    expect(playlistHeading(ctx, -1)).toBe('Best of 2024 · AstralSpiff · 1/3')
  })
  it('finds the position by index, then by id, and uses the last index only after a queued video', () => {
    expect(playlistPosition(ctx, 'b', 1)).toBe(1)
    expect(playlistPosition(ctx, 'c', 0)).toBe(2)
    expect(playlistPosition(ctx, 'queued', 1)).toBe(-1)
    expect(playlistPosition(ctx, 'queued', 1, true)).toBe(1)
    expect(playlistPosition(ctx, 'queued', 9, true)).toBe(-1)
  })
  it('carries on after a queued video that interrupted the playlist', () => {
    expect(playlistNext(ctx, 'queued', 0, true)).toMatchObject({ index: 1, video: { videoId: 'b' } })
    expect(playlistNext(ctx, 'queued', 0)).toBeNull()
    expect(playlistNext(ctx, 'queued', 2, true)).toBeNull() // it was the last item
  })
  it('marks a resume address', () => {
    expect(playlistWatchPath({ videoId: 'q' }, 'PL1', 1, true)).toBe('/watch/q?list=PL1&index=1&resume=1')
  })
})

describe('a playlist handed to another device', () => {
  const ctx = buildContext('PL1', 'Mix', 'Rick', ['a', 'b'].map(id => v(id)), false)
  it('uses this browser\'s copy without asking the server', async () => {
    const store = memory()
    saveContext(ctx, store)
    let asked = 0
    expect(await fetchContext('PL1', store, async () => { asked++; return ctx })).toMatchObject({ id: 'PL1' })
    expect(asked).toBe(0)
  })
  it('fetches the server\'s copy when there is none here, and keeps it for next time', async () => {
    const store = memory()
    expect(ids(await fetchContext('PL1', store, async () => ctx) as typeof ctx)).toEqual(['a', 'b'])
    expect(loadContext('PL1', store)).not.toBeNull()
  })
  it('a forgotten local copy lets the newer server order win', async () => {
    const store = memory()
    saveContext(buildContext('PL1', 'Mix', 'Rick', ['old1', 'old2'].map(id => v(id)), false), store)
    forgetContext('PL1', store)
    expect(ids(await fetchContext('PL1', store, async () => ctx) as typeof ctx)).toEqual(['a', 'b'])
  })
  it('gives null when the server has none or sends something else', async () => {
    expect(await fetchContext('PL1', memory(), async () => { throw new Error('404') })).toBeNull()
    expect(await fetchContext('PL1', memory(), async () => ({ ...ctx, id: 'PLother' }))).toBeNull()
  })
})
