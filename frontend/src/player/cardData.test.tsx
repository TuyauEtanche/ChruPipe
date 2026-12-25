/** The cards under the phone's player (#153 step 5) */
import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider, QueryObserver } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import type { ReactElement, ReactNode } from 'react'
import type { MusicTrack } from '../types'

const state = vi.hoisted(() => ({ value: {} as Record<string, unknown> }))
const player = vi.hoisted(() => ({ seek: vi.fn(), setNowPlayingOpen: vi.fn(), showPanel: vi.fn() }))
vi.mock('./useMusicStore', () => {
  const useMusicStore = (pick: (s: unknown) => unknown) => pick(state.value)
  useMusicStore.getState = () => state.value
  useMusicStore.setState = () => {}
  return { useMusicStore, selectCurrentTrack: (s: { queue: unknown[]; index: number }) => s.queue[s.index] ?? null }
})
vi.mock('./player', () => ({ ...player, jumpTo: vi.fn(), playTracks: vi.fn(), removeFromQueue: vi.fn() }))
vi.mock('../features/music/library', () => ({
  useIsLiked: () => false, useToggleLike: () => ({ mutate: () => {} }), useFollowed: () => ({ data: [] }),
  useToggleFollow: () => ({ isPending: false, mutate: () => {} }), artistPath: () => '/a', artistIdOf: () => null, isFollowing: () => false,
}))
vi.mock('./TrackRow', () => ({ default: ({ track }: { track: MusicTrack }) => <p>row:{track.title}</p> }))
vi.mock('../api/client', () => ({
  extractorApi: { getStreamById: vi.fn(async () => ({ chapters: [{ title: 'Intro', start: 0 }], audioStreams: [{ url: 'https://secret' }] })) },
}))
vi.mock('../features/podcast/api', () => ({
  podcastApi: { episode: vi.fn() },
}))

import PlayerCards, { ChapterRows } from './PlayerCards'
import SidePanel from './desktop/SidePanel'
import { chapterIndex, chapterQuery, chapterVideo, chapterWindow, lookupReady } from './cardData'

const song: MusicTrack = { id: 'song', title: 'Song', artist: 'Artist', duration: 200, thumbnailUrl: '' }
const episode: MusicTrack = { id: 'aaaaaaaaaaa', title: 'Ep', artist: 'The show', duration: 3600, thumbnailUrl: '', kind: 'podcast', showId: 7 }
const publisher: MusicTrack = { ...episode, id: 'rss_one', youtubeId: null }
const chapters = Array.from({ length: 12 }, (_, i) => ({ title: `Part ${i + 1}`, start: i * 60 }))

const cards = (track: MusicTrack, { next = true, data = {}, position = 0 }: { next?: boolean; data?: { chapters?: unknown; episode?: unknown }; position?: number } = {}) => {
  state.value = { queue: next ? [track, { ...track, id: 'next', title: 'After' }] : [track], index: 0, position, loading: false }
  const qc = new QueryClient()
  if (data.chapters) qc.setQueryData(['episode-chapters', track.id], data.chapters)
  if (data.episode) qc.setQueryData(['podcast-episode', track.id], data.episode)
  return renderToStaticMarkup(<QueryClientProvider client={qc}><MemoryRouter><PlayerCards track={track} onOpenQueue={() => {}} /></MemoryRouter></QueryClientProvider>)
}
const titles = (h: string) => [...h.matchAll(/<h3[^>]*>([^<]+)<\/h3>/g)].map(m => m[1])
const text = { description: 'Sponsored by nobody.', feedDescription: 'A story about a lighthouse keeper.' }

describe('which cards show, in order', () => {
  it('an episode with everything', () => {
    expect(titles(cards(episode, { data: { chapters, episode: text } }))).toEqual(['Chapters', 'About this episode', 'Next in queue'])
  })
  it('publisher audio has no chapters; an episode without text has no About card', () => {
    expect(titles(cards(publisher, { data: { episode: text } }))).toEqual(['About this episode', 'Next in queue'])
    expect(titles(cards(episode, { data: { episode: { description: null, feedDescription: null } } }))).toEqual(['Next in queue'])
  })
  it('one chapter is no card', () => {
    expect(titles(cards(episode, { next: false, data: { chapters: chapters.slice(0, 1) } }))).toEqual([])
  })
  it('a song, with and without a next track', () => {
    expect(titles(cards(song))).toEqual(['About the artist', 'Next in queue'])
    expect(titles(cards(song, { next: false }))).toEqual(['About the artist'])
  })
  it("the feed's text comes first, and Show more only when there is more", () => {
    const h = cards(episode, { data: { episode: text } })
    expect(h).toContain('A story about a lighthouse keeper.')
    expect(h).not.toContain('Sponsored by nobody')
    expect(h).toContain('Show more')
    expect(h).toContain('Go to The show')
    expect(cards(episode, { data: { episode: { feedDescription: 'A story about a lighthouse keeper.' } } })).not.toContain('Show more')
  })
})

describe('chapters', () => {
  it('shows five around the current one, or all', () => {
    expect(chapterWindow(12, 0, false)).toEqual({ from: 0, to: 5 })
    expect(chapterWindow(12, 6, false)).toEqual({ from: 4, to: 9 })
    expect(chapterWindow(12, 11, false)).toEqual({ from: 7, to: 12 })
    expect(chapterWindow(12, 6, true)).toEqual({ from: 0, to: 12 })
    expect(chapterWindow(6, 3, false)).toEqual({ from: 0, to: 6 })
  })
  it('marks the current one and offers the rest', () => {
    expect(chapterIndex(chapters, 125)).toBe(2)
    const h = cards(episode, { data: { chapters }, position: 125 })
    expect(h).toContain('3 of 12')
    expect(h).toContain('Show all 12 chapters')
    expect(h.match(/aria-current="true"/g)).toHaveLength(1)
  })
  it('a tap on a row seeks to it', () => {
    const onSeek = vi.fn()
    type El = ReactElement<{ children?: ReactNode; onClick?: () => void }>
    const buttons = (node: ReactNode): El[] => Array.isArray(node) ? node.flatMap(buttons)
      : node && typeof node === 'object' && 'props' in node ? [...((node as El).type === 'button' ? [node as El] : []), ...buttons((node as El).props.children)] : []
    buttons(ChapterRows({ chapters, current: 0, all: false, onSeek, onToggle: () => {} }))[2].props.onClick!()
    expect(onSeek).toHaveBeenCalledWith(120)
  })
})

describe('when chapters are asked for', () => {
  it('only for an episode with a video that has finished loading', () => {
    expect(chapterVideo(episode, false)).toBe('aaaaaaaaaaa')
    expect(chapterVideo({ ...episode, id: 'rss_two', youtubeId: 'bbbbbbbbbbb' }, false)).toBe('bbbbbbbbbbb')
    expect(chapterVideo(episode, true)).toBeNull()
    expect(chapterVideo(publisher, false)).toBeNull()
    expect(chapterVideo(song, false)).toBeNull()
  })
  it('a failed lookup is not asked again when the episode buffers', async () => {
    const client = await import('../api/client')
    const lookup = vi.mocked(client.extractorApi.getStreamById)
    lookup.mockClear()
    lookup.mockRejectedValue(new Error('no connection'))
    const qc = new QueryClient()
    // What the card asks of the query as the store's `loading` comes and goes
    let ready = false
    const options = (loading: boolean) => {
      ready = lookupReady(ready, loading)
      return { ...chapterQuery('ccccccccccc'), enabled: ready }
    }
    const observer = new QueryObserver(qc, options(true))
    const stop = observer.subscribe(() => {})
    for (const loading of [false, true, false, true, false, true, false, true, false]) {
      observer.setOptions(options(loading))
      await new Promise(resolve => setTimeout(resolve, 0))
    }
    stop()
    expect(lookup).toHaveBeenCalledTimes(1)
    lookup.mockReset()
  })
  it('keeps the chapters and no stream link', async () => {
    const qc = new QueryClient()
    await qc.fetchQuery(chapterQuery('aaaaaaaaaaa'))
    expect(JSON.stringify(qc.getQueryData(['episode-chapters', 'aaaaaaaaaaa']))).toBe('[{"title":"Intro","start":0}]')
  })
})

describe("the computer's side panel", () => {
  const panel = (track: MusicTrack) => {
    state.value = { queue: [track], index: 0, panel: 'playing' }
    return renderToStaticMarkup(<MemoryRouter><SidePanel /></MemoryRouter>)
  }
  it('has no artist card for an episode, and says episode', () => {
    expect(panel(song)).toContain('About the artist')
    expect(panel(episode)).not.toContain('About the artist')
    expect(panel(episode)).toContain('Nothing queued after this episode.')
  })
})
