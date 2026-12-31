import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import MiniPlayer from './MiniPlayer'
import { SkipButton } from './PlayerButtons'
import { rewind } from './player'
import css from '../index.css?raw'
import nowPlaying from './NowPlaying.tsx?raw'
import playerBar from './desktop/PlayerBar.tsx?raw'

const state = vi.hoisted(() => ({ kind: undefined as string | undefined }))

vi.mock('./useMusicStore', () => {
  const current = () => ({ id: 'v1', title: 'T', artist: 'A', thumbnailUrl: 't.jpg', kind: state.kind })
  return {
    selectCurrentTrack: () => current(),
    useMusicStore: (select: (s: object) => unknown) =>
      select({ playing: false, loading: false, position: 0, duration: 0, error: null, needsTap: false, nowPlayingOpen: false }),
  }
})
vi.mock('./player', () => ({
  next: vi.fn(), setNowPlayingOpen: vi.fn(), toggle: vi.fn(), rewind: vi.fn(), forward: vi.fn(), REWIND_S: 15, FORWARD_S: 30,
}))
vi.mock('../features/music/library', () => ({ useIsLiked: () => false, useToggleLike: () => ({ mutate: vi.fn() }) }))
vi.mock('./DevicesButton', () => ({ DevicesButton: () => null }))
vi.mock('../components/layout/bottomBanner', () => ({ useBottomBanner: () => 'music' }))

const mini = () => renderToStaticMarkup(<MemoryRouter><MiniPlayer /></MemoryRouter>)

describe('mini player', () => {
  beforeEach(() => { state.kind = undefined })

  it('a song can be liked and has no skip button', () => {
    const h = mini()
    expect(h).toContain('aria-label="Like"')
    expect(h).not.toContain('Back 15 seconds')
    expect(h).toContain('aria-label="Next song"')
  })

  it('an episode has back 15 s in the place of the heart', () => {
    state.kind = 'podcast'
    const h = mini()
    expect(h).not.toContain('aria-label="Like"')
    expect(h).toContain('aria-label="Back 15 seconds"')
    expect(h).toContain('aria-label="Next episode"')
    expect(SkipButton({ direction: 'back', size: 20 }).props.onClick).toBe(rewind)
  })
})

describe('player colours in the light theme', () => {
  it('the phone player takes the dark colours in both themes', () => {
    expect(css).toMatch(/:root\.dark,\s*\.player-dark\s*\{/)
    expect(nowPlaying).toContain('player-dark fixed inset-0')
  })

  it('the seek bar and the computer play button follow the theme', () => {
    const seek = css.slice(css.indexOf('.music-seek {'), css.indexOf('/* Screen heights'))
    expect(seek).not.toMatch(/#fff|255 255 255/)
    expect(playerBar).toContain('bg-primary text-surface')
  })
})
