import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { MusicTrack } from '../types'
import { shownFrom } from './playingFrom'
import PlayingFromTitle from './PlayingFromTitle'
import CoverTint, { tintSrc } from './CoverTint'

const lists = vi.hoisted(() => ({
  likes: vi.fn(), playlist: vi.fn(), collection: vi.fn(), artist: vi.fn(), radio: vi.fn(async () => []),
}))
vi.mock('../api/client', () => ({
  extractorApi: { getStreamById: vi.fn(async () => ({ duration: 60, audioStreams: [] })) },
  musicApi: lists,
}))
vi.mock('../api/sponsorblock', () => ({ fetchSponsorSegments: vi.fn(async () => []) }))
vi.mock('../offline/files', () => ({ savedSegments: vi.fn(async () => undefined), savedSongFile: vi.fn(async () => undefined) }))

class FakeAudio extends EventTarget {
  src = ''; currentTime = 0; duration = NaN; paused = true; readyState = 0; volume = 1; preload = ''
  playbackRate = 1; defaultPlaybackRate = 1; error = null; networkState = 0
  buffered = { length: 0, end: () => 0 }
  setAttribute() {}
  removeAttribute() { this.src = '' }
  load() {}
  async play() { this.paused = false }
  pause() { this.paused = true }
}

const song = (id: string, kind?: 'podcast'): MusicTrack => ({ id, title: id, artist: 'a', duration: 60, thumbnailUrl: '', kind })
const from = { title: 'Liked songs', to: '/music/liked' }

const memory = new Map<string, string>()
const storage = {
  getItem: (k: string) => memory.get(k) ?? null,
  setItem: (k: string, v: string) => { memory.set(k, v) },
  removeItem: (k: string) => { memory.delete(k) },
}

let p: typeof import('./player')
let store: typeof import('./useMusicStore')['useMusicStore']
const load = async () => {
  vi.resetModules()
  p = await import('./player')
  store = (await import('./useMusicStore')).useMusicStore
}
const named = () => store.getState().playingFrom
const current = () => shownFrom(named(), store.getState().queue[store.getState().index])?.title ?? null

beforeEach(async () => {
  memory.clear()
  vi.stubGlobal('Audio', FakeAudio)
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('document', { hidden: false, querySelectorAll: () => [], addEventListener() {} })
  vi.stubGlobal('location', { href: 'http://localhost/' })
  await load()
})
afterEach(() => { vi.unstubAllGlobals() })

describe('the list name kept with the queue', () => {
  it('is set by playTracks, replaced or cleared by the next call, and cleared with the queue', () => {
    p.playTracks([song('a'), song('b')], 1, from)
    expect(named()).toEqual({ ...from, ids: ['a', 'b'] })
    p.playTracks([song('c')])
    expect(named()).toBeNull()
    p.playTracks([song('a')], 0, from)
    p.clearQueue()
    expect(named()).toBeNull()
  })

  it('is cleared by a song picked from search', () => {
    p.playTracks([song('a')], 0, from)
    p.playSong(song('a'))
    expect(named()).toBeNull()
  })

  it('shows for the list\'s songs only, not Play next or radio ones', async () => {
    p.playTracks([song('a'), song('b')], 0, from)
    p.playNext(song('x'))
    expect(current()).toBe('Liked songs')
    p.jumpTo(1)
    expect(current()).toBeNull()
    p.addToQueue(song('radio'))
    p.jumpTo(3)
    expect(current()).toBeNull()
    p.jumpTo(2)
    expect(current()).toBe('Liked songs')
    expect(shownFrom(named(), undefined)).toBeNull()
    expect(shownFrom(named(), song('a', 'podcast'))).toBeNull()
  })

  it('survives a reload, and a queue saved before it loads with none', async () => {
    p.playTracks([song('a')], 0, from)
    await load()
    expect(named()).toEqual({ ...from, ids: ['a'] })
    memory.set('chrupipe-music', JSON.stringify({ state: { queue: [song('a')], index: 0 }, version: 1 }))
    await load()
    expect(store.getState().queue).toHaveLength(1)
    expect(named()).toBeNull()
  })

  it('is passed by the header Shuffle and by the play buttons for every kind of list', async () => {
    const tracks = [song('a'), song('b')]
    lists.likes.mockResolvedValue(tracks)
    lists.playlist.mockResolvedValue({ name: 'Mine', entries: tracks.map(track => ({ track })) })
    lists.collection.mockResolvedValue({ title: 'Album', tracks })
    lists.artist.mockResolvedValue({ name: 'Band', topSongs: tracks })
    const { playFrom } = await import('../features/music/playFrom')
    for (const [to, title] of [['/music/liked', 'Liked songs'], ['/music/playlist/3', 'Mine'],
      ['/music/collection?url=u', 'Album'], ['/music/artist/c', 'Band']]) {
      expect(await playFrom(to)).toBe(true)
      expect(named()).toEqual({ title, to, ids: ['a', 'b'] })
    }
    const { playShuffled } = await import('../components/library/ListHeader')
    playShuffled(tracks, from)
    expect(named()).toMatchObject(from)
    expect([...named()!.ids].sort()).toEqual(['a', 'b'])
  })
})

describe('the player header', () => {
  const html = (f: Parameters<typeof PlayingFromTitle>[0]['from']) =>
    renderToStaticMarkup(<PlayingFromTitle from={f} onOpen={() => {}} />)

  it('is a button to a list with a page, plain text without one, else "Now playing"', () => {
    const linked = html({ ...from, ids: [] })
    expect(linked).toContain('<button')
    expect(linked).toContain('aria-label="Playing from Liked songs, open it"')
    const plain = html({ title: 'Recently played', ids: [] })
    expect(plain).not.toContain('<button')
    expect(plain).toContain('Recently played')
    expect(html(null)).toContain('Now playing')
  })
})

describe('cover tint', () => {
  it('is the cover\'s own address again, hidden from screen readers and touches', () => {
    const h = renderToStaticMarkup(<CoverTint src="https://i.example/c.jpg" />)
    expect(h).toContain('src="https://i.example/c.jpg"')
    expect(h).toContain('alt=""')
    expect(h).toContain('aria-hidden="true"')
    expect(h).toContain('pointer-events-none')
  })

  it('paints no blur filter, which a phone would do while the player opens (#282)', () => {
    const h = renderToStaticMarkup(<CoverTint src="https://i.example/c.jpg" />)
    expect(h).not.toMatch(/blur|filter/)
    expect(h).toContain('<canvas width="8" height="8"')
  })

  it('is absent without a cover or after that cover failed, and back for the next one', () => {
    expect(renderToStaticMarkup(<CoverTint src="" />)).toBe('')
    expect(tintSrc('a.jpg', 'a.jpg')).toBeNull()
    expect(tintSrc('b.jpg', 'a.jpg')).toBe('b.jpg')
  })
})
