import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactNode } from 'react'
import QueueSheet from './QueueSheet'
import { jumpTo } from './player'
import { menuOpensUp } from './menuDirection'
import { sleepLabels } from './useSleepLabel'
import nowPlaying from './NowPlaying.tsx?raw'
import type { MusicTrack } from '../types'

const state = vi.hoisted(() => ({
  store: {} as Record<string, unknown>,
  rows: [] as { id: string; onPlay: () => void }[],
}))

vi.mock('./useMusicStore', () => ({
  selectCurrentTrack: (s: { queue: unknown[]; index: number }) => s.queue[s.index] ?? null,
  useMusicStore: (select: (s: object) => unknown) => select(state.store),
}))
vi.mock('./player', () => ({
  addSimilarSongs: vi.fn(), clearQueue: vi.fn(), cycleRepeat: vi.fn(), jumpTo: vi.fn(), removeFromQueue: vi.fn(),
  setNowPlayingOpen: vi.fn(), toggleShuffle: vi.fn(),
}))
vi.mock('../features/music/library', () => ({ addToMusicPlaylist: vi.fn() }))
vi.mock('./SleepSheet', () => ({ default: () => null }))
vi.mock('./TrackRow', () => ({
  default: ({ track, onPlay }: { track: MusicTrack; onPlay: () => void }) => {
    state.rows.push({ id: track.id, onPlay })
    return <p>row {track.id}</p>
  },
}))
vi.mock('../components/ui/BottomSheet', () => ({
  default: ({ children }: { children: (close: () => void) => ReactNode }) => <div>{children(() => {})}</div>,
}))

const track = (id: string, kind?: 'podcast') => ({ id, title: id, artist: 'A', duration: 60, thumbnailUrl: '', kind }) as MusicTrack
const render = (queue: MusicTrack[], index: number, more: object = {}) => {
  state.rows.length = 0
  state.store = { queue, index, shuffle: false, repeat: 'off', radioLoading: false, sleep: null, ...more }
  return renderToStaticMarkup(<QueueSheet onClose={() => {}} />)
}

describe('queue sheet', () => {
  beforeEach(() => vi.mocked(jumpTo).mockClear())

  it('for a song: now playing, up next, add similar songs and the fixed buttons', () => {
    const h = render([track('a'), track('b')], 0)
    expect(h).toContain('Up next · 1')
    expect(h).toContain('Save as playlist')
    expect(h).toContain('Clear all')
    expect(h).toContain('Add similar songs')
    expect(h).not.toContain('Earlier in the queue')
    for (const label of ['Shuffle', 'Repeat', 'Sleep timer']) expect(h).toContain(label)
  })

  it('says what an empty queue can do, by kind', () => {
    expect(render([track('a')], 0)).toContain('Nothing queued. Add similar songs to keep the music going.')
    const h = render([track('e', 'podcast')], 0)
    expect(h).toContain('Nothing queued.')
    expect(h).not.toContain('similar songs')
    expect(h).not.toContain('Clear all')
  })

  it('names the repeat state and marks what is on', () => {
    const h = render([track('a')], 0, { repeat: 'one', shuffle: true })
    expect(h).toContain('Repeat one')
    expect(h.match(/aria-pressed="true"/g)).toHaveLength(2)
  })

  it('lists earlier tracks latest first and jumps to their place in the queue', () => {
    const h = render([track('a'), track('b'), track('c')], 2)
    expect(h).toContain('Earlier in the queue')
    expect(state.rows.map(r => r.id)).toEqual(['c', 'b', 'a'])
    state.rows[1].onPlay()
    expect(jumpTo).toHaveBeenLastCalledWith(1)
    state.rows[2].onPlay()
    expect(jumpTo).toHaveBeenLastCalledWith(0)
  })

  it('Now Playing has no queue list of its own', () => {
    expect(nowPlaying).not.toContain('TrackRow')
    expect(nowPlaying).not.toContain('Up next')
    expect(nowPlaying).toContain('<QueueSheet')
  })
})

describe('row menu direction', () => {
  it('opens downwards near the top of a sheet, even low on the screen', () => {
    expect(menuOpensUp({ top: 420, bottom: 460 }, { top: 170, bottom: 844 })).toBe(false)
  })
  it('opens upwards near the bottom of a sheet with room above', () => {
    expect(menuOpensUp({ top: 700, bottom: 740 }, { top: 170, bottom: 844 })).toBe(true)
  })
  it('on a normal page opens down at the top and up at the bottom', () => {
    expect(menuOpensUp({ top: 100, bottom: 140 }, { top: 0, bottom: 800 })).toBe(false)
    expect(menuOpensUp({ top: 700, bottom: 740 }, { top: 0, bottom: 800 })).toBe(true)
  })
})

describe('sleep label', () => {
  it('off, timed and end of track, for both kinds', () => {
    expect(sleepLabels(null, 0, false)).toEqual({ short: null, text: 'Sleep timer' })
    expect(sleepLabels({ mode: 'time', endsAt: 65_000 }, 0, true)).toEqual({ short: '1:05', text: '1:05' })
    expect(sleepLabels({ mode: 'track', trackId: 'a' }, 0, true).text).toBe('End of episode')
    expect(sleepLabels({ mode: 'track', trackId: 'a' }, 0, false).text).toBe('End of song')
  })
})
