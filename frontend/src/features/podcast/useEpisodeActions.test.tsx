import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useEpisodeActions } from './useEpisodeActions'
import { playTracks, toggle } from '../../player/player'
import { useMusicStore } from '../../player/useMusicStore'
import { episodeTrack } from './podcast'

vi.mock('../../player/player', () => ({
  playTracks: vi.fn(), toggle: vi.fn(),
  cancelSleepTimer: vi.fn(), cycleRate: vi.fn(), forward: vi.fn(), rewind: vi.fn(), sleepAtEndOfTrack: vi.fn(), startSleepTimer: vi.fn(),
}))

const show = { id: 1, title: 'A Show', thumbnailUrl: '' }
const episode = (videoId: string) => ({ videoId, title: videoId, thumbnailUrl: '', durationSeconds: 60 })

function actions() {
  let got!: ReturnType<typeof useEpisodeActions>
  const Probe = () => { got = useEpisodeActions(); return null }
  renderToStaticMarkup(<MemoryRouter><Probe /></MemoryRouter>)
  return got
}

describe('useEpisodeActions play', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // zustand renders on the server with the initial state, so the queued track is put there
    Object.assign(useMusicStore.getInitialState(), { queue: [episodeTrack(episode('now'), show)], index: 0 })
  })

  it('toggles the episode that is in the player', () => {
    actions().play(episode('now'), show)
    expect(toggle).toHaveBeenCalledTimes(1)
    expect(playTracks).not.toHaveBeenCalled()
  })

  it('plays another episode alone', () => {
    actions().play(episode('other'), show)
    expect(playTracks).toHaveBeenCalledWith([episodeTrack(episode('other'), show)], 0)
    expect(toggle).not.toHaveBeenCalled()
  })
})
