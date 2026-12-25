import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactElement, ReactNode } from 'react'
import NowPlaying from './NowPlaying'
import SidePanel from './desktop/SidePanel'
import { queueButtonState } from './PlayerBottomRow'
import { playerMenuEntries } from './playerMenuEntries'
import { trackMenuRules } from './trackMenuRules'
import type { MusicTrack } from '../types'

const state = vi.hoisted(() => ({ store: {} as Record<string, unknown>, liked: false }))

vi.mock('./useMusicStore', () => ({
  selectCurrentTrack: (s: { queue: unknown[]; index: number }) => s.queue[s.index] ?? null,
  useMusicStore: (select: (s: object) => unknown) => select(state.store),
}))
vi.mock('./player', () => ({
  seek: vi.fn(), setNowPlayingOpen: vi.fn(), startRadio: vi.fn(), toggle: vi.fn(), next: vi.fn(), previous: vi.fn(),
  toggleShuffle: vi.fn(), cycleRepeat: vi.fn(), rewind: vi.fn(), forward: vi.fn(), cycleRate: vi.fn(),
  setConnectOpen: vi.fn(), showPanel: vi.fn(), addToQueue: vi.fn(), playNext: vi.fn(), jumpTo: vi.fn(),
  removeFromQueue: vi.fn(), startSleepTimer: vi.fn(), cancelSleepTimer: vi.fn(), sleepAtEndOfTrack: vi.fn(),
  finishEpisode: vi.fn(), setRate: vi.fn(), REWIND_S: 15, FORWARD_S: 30,
}))
vi.mock('./library', async importOriginal => ({
  ...await importOriginal<object>(),
  addToMusicPlaylist: vi.fn(), artistPath: () => '/music/artist/x',
  useIsLiked: () => state.liked, useToggleLike: () => ({ mutate: vi.fn() }),
  useFollowedArtists: () => ({ data: [] }), useToggleFollow: () => ({ mutate: vi.fn() }),
}))
vi.mock('./useTrackDownload', () => ({
  useTrackDownload: () => ({ canDownload: true, download: { state: 'none' }, start: vi.fn(), remove: vi.fn() }),
}))
vi.mock('../features/podcast/EpisodeVideo', () => ({ default: () => <p>video</p> }))
vi.mock('../offline/useOfflineStore', () => ({ useSaved: () => undefined, useOfflineStore: () => null }))
vi.mock('../components/ui/BottomSheet', () => ({
  sheetOpen: () => false,
  default: ({ children }: { children: (close: () => void) => ReactNode }) => <div>{children(() => {})}</div>,
}))

const track = (kind?: 'podcast') =>
  ({ id: 'v1', title: 'Title', artist: 'Show', duration: 3600, thumbnailUrl: '', kind, showId: kind ? 7 : undefined }) as MusicTrack
const set = (t: MusicTrack, more: object = {}) => {
  state.liked = false
  state.store = {
    queue: [t], index: 0, nowPlayingOpen: true, panel: 'playing', playing: false, loading: false, position: 0, duration: 3600,
    shuffle: false, repeat: 'off', rate: 1, sleep: null, error: null, needsTap: false, radioLoading: false,
    episodeVideo: false, recent: [], ...more,
  }
}
const html = (el: ReactElement) => renderToStaticMarkup(
  <QueryClientProvider client={new QueryClient()}><MemoryRouter>{el}</MemoryRouter></QueryClientProvider>)
const labels = ['Shuffle"', 'Previous song', 'Next song', 'Repeat: off']

describe('player for an episode', () => {
  it('has speed, back 15, play, forward 30 and sleep, and none of the song buttons', () => {
    set(track('podcast'))
    const h = html(<NowPlaying />)
    for (const l of ['Speed 1', 'Back 15 seconds', '"Play"', 'Forward 30 seconds', 'Sleep timer', 'Watch video', 'More options', 'Download Title']) {
      expect(h).toContain(l)
    }
    for (const l of labels) expect(h).not.toContain(l)
  })

  it('a song keeps its main row, with the heart alone on the title line and a menu', () => {
    set(track())
    const h = html(<NowPlaying />)
    for (const l of labels) expect(h).toContain(l)
    expect(h).toContain('aria-label="Like"')
    expect(h).toContain('More options')
    expect(h).not.toContain('Add to playlist')
    expect(h).not.toContain('Start a radio')
    expect(h).not.toContain('Watch video')
  })

  it('shows the cover for a song even with the episode video left on', () => {
    set(track(), { episodeVideo: true })
    expect(html(<NowPlaying />)).not.toContain('<p>video</p>')
  })

  it('marks the queue button while shuffle or repeat is on, for episodes only', () => {
    expect(queueButtonState(true, false, true, false)).toEqual({ on: true, label: 'Show the queue. Repeat is on' })
    expect(queueButtonState(true, true, false, false).label).toBe('Show the queue. Shuffle is on')
    expect(queueButtonState(true, true, true, false).label).toBe('Show the queue. Shuffle and repeat are on')
    expect(queueButtonState(true, false, false, true)).toEqual({ on: false, label: 'Show the queue' })
  })

  it('marks it for a song only while a sleep timer runs', () => {
    expect(queueButtonState(false, true, true, false)).toEqual({ on: false, label: 'Show the queue' })
    expect(queueButtonState(false, false, false, true)).toEqual({ on: true, label: 'Show the queue. Sleep timer is on' })
  })
})

describe('player menu entries', () => {
  const entries = (download: 'none' | 'working' | 'saved' | 'failed', more: object = {}) =>
    playerMenuEntries({ kind: 'podcast', videoOn: false, canDownload: true, download, hasShow: true, ...more }).map(e => e.label)

  it('follows the download state', () => {
    expect(entries('none')).toEqual(['Watch video', 'Open in Videos', 'Mark as played', 'Download to this device', 'Go to show'])
    expect(entries('working')[3]).toBe('Stop downloading')
    expect(entries('saved')[3]).toBe('Remove download')
    expect(entries('failed')[3]).toBe('Try downloading again')
  })

  it('leaves out what does not apply', () => {
    expect(entries('none', { canDownload: false, hasShow: false, videoOn: true }))
      .toEqual(['Back to the cover', 'Open in Videos', 'Mark as played'])
  })
})

describe('player menu entries for a song', () => {
  const entries = (download: 'none' | 'working' | 'saved' | 'failed', more: object = {}) =>
    playerMenuEntries({ kind: 'music', canDownload: true, download, hasArtist: true, sleep: null, ...more })

  it('follows the download state', () => {
    expect(entries('none').map(e => e.label))
      .toEqual(['Add to playlist', 'Start radio', 'Download to this device', 'Sleep timer', 'Go to artist'])
    expect(entries('working')[2].label).toBe('Stop downloading')
    expect(entries('saved')[2].label).toBe('Remove download')
    expect(entries('failed')[2].label).toBe('Try downloading again')
    expect(entries('none')[1].detail).toBe("Replaces what's up next with similar songs")
  })

  it('leaves out what does not apply, and shows a running timer', () => {
    const out = entries('none', { canDownload: false, hasArtist: false, sleep: 'End of song' })
    expect(out.map(e => e.label)).toEqual(['Add to playlist', 'Start radio', 'Sleep timer'])
    expect(out[2].detail).toBe('End of song')
  })
})

describe('an episode is not offered things meant for songs', () => {
  it('in the side panel: no heart, and the link goes to the show', () => {
    set(track('podcast'))
    const h = html(<SidePanel />)
    expect(h).not.toContain('aria-label="Like"')
    expect(h).toContain('href="/music/podcast/7"')
    set(track())
    expect(html(<SidePanel />)).toContain('aria-label="Like"')
  })

  it('in a track row menu, for an episode, a liked episode and a song', () => {
    expect(trackMenuRules(track('podcast'), false)).toEqual({ radio: false, like: null, playlist: false, goTo: 'Go to show' })
    expect(trackMenuRules(track('podcast'), true).like).toBe('remove')
    expect(trackMenuRules({ kind: 'podcast', artist: 'Show' }, false).goTo).toBeNull()
    expect(trackMenuRules(track(), false)).toEqual({ radio: true, like: 'add', playlist: true, goTo: 'Go to artist' })
  })
})

describe('cover tint and "Playing from" in the player', () => {
  const listed = (t: MusicTrack) => ({ playingFrom: { title: 'Liked songs', to: '/music/liked', ids: [t.id] } })

  it('names the list for a song from it, and never for an episode', () => {
    set(track(), listed(track()))
    expect(html(<NowPlaying />)).toContain('aria-label="Playing from Liked songs, open it"')
    set(track('podcast'), listed(track('podcast')))
    const episode = html(<NowPlaying />)
    expect(episode).toContain('Now playing')
    expect(episode).not.toContain('Playing from')
  })

  it('tints from the same picture as the cover, and not at all without one', () => {
    set({ ...track(), thumbnailUrl: 'https://i.example/c.jpg' })
    const h = html(<NowPlaying />)
    expect(h).toContain('data-testid="cover-tint"')
    expect(h.match(/src="https:\/\/i\.example\/c\.jpg"/g)).toHaveLength(2)
    set(track())
    expect(html(<NowPlaying />)).not.toContain('cover-tint')
  })
})
