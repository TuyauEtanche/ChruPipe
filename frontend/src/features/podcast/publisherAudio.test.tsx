/** Feed episodes on screen (#157 PR 3): the "Publisher audio" badge, the YouTube id of a paired episode, listed search */
import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import type { ReactElement } from 'react'

const state = vi.hoisted(() => ({ value: {} as Record<string, unknown> }))
vi.mock('../../player/useMusicStore', () => {
  const useMusicStore = (pick: (s: unknown) => unknown) => pick(state.value)
  useMusicStore.getState = () => state.value
  useMusicStore.setState = () => {}
  return { useMusicStore, selectCurrentTrack: (s: { queue: unknown[]; index: number }) => s.queue[s.index] ?? null }
})
vi.mock('../../player/player', () => Object.fromEntries(['cancelSleepTimer', 'cycleRate', 'forward', 'rewind', 'sleepAtEndOfTrack', 'startSleepTimer', 'toggle',
  'next', 'setNowPlayingOpen', 'playNext', 'addToQueue', 'startRadio'].map(n => [n, vi.fn()])))
vi.mock('../music/library', () => ({ useIsLiked: () => false, useToggleLike: () => ({ mutate: () => {} }), addToMusicPlaylist: vi.fn(), artistPath: () => '/a' }))
vi.mock('../../player/DevicesButton', () => ({ DevicesButton: () => null }))
vi.mock('../../mode/appMode', () => ({ useModeStore: () => 'music' }))
vi.mock('../../components/layout/bottomBanner', () => ({ useBottomBanner: () => 'music' }))
vi.mock('../../offline/useOfflineStore', () => ({ useSaved: () => undefined }))

import MiniPlayer from '../../player/MiniPlayer'
import TrackRow from '../../player/TrackRow'
import { EpisodeRow } from './PodcastParts'
import { WatchButton } from '../../player/PlayerButtons'
import { DirectoryResultsView, followedShowId } from './PodcastSearch'
import { episodeTrack } from './podcast'
import { youtubeIdOf } from '../../player/playbackKind'
import { playerMenuEntries } from '../../player/playerMenuEntries'
import type { PodcastEpisode, PodcastSubscription } from './types'

const html = (el: ReactElement) => renderToStaticMarkup(<MemoryRouter>{el}</MemoryRouter>)
const noop = () => {}
const show = { id: 7, title: 'Show', thumbnailUrl: '' }
const episode = (more: Partial<PodcastEpisode>): PodcastEpisode => ({ videoId: 'rss_abc', title: 'Ep', thumbnailUrl: '', ...more })
const publisher = episodeTrack(episode({ audioSource: 'publisher', youtubeId: null }), show)
const paired = episodeTrack(episode({ audioSource: 'youtube', youtubeId: 'aaaaaaaaaaa' }), show)
const row = (e: PodcastEpisode) => html(<EpisodeRow episode={e} showTitle="Show" state={{ state: 'new' }} current={false} playing={false} onPlay={noop} onWatch={noop} />)

describe('which YouTube video an episode has', () => {
  it('a feed episode keeps its own identity and carries the video, or none', () => {
    expect([paired.id, youtubeIdOf(paired)]).toEqual(['rss_abc', 'aaaaaaaaaaa'])
    expect(youtubeIdOf(publisher)).toBeNull()
    expect(youtubeIdOf(episodeTrack(episode({ videoId: 'bbbbbbbbbbb', youtubeId: 'bbbbbbbbbbb' }), show))).toBe('bbbbbbbbbbb')
  })
})

describe('the Publisher audio badge', () => {
  const player = (track: unknown) => { state.value = { queue: [track], index: 0, playing: false, position: 0, duration: 0, nowPlayingOpen: false } }
  it('is on the card, the mini player and a saved or queued row, and not on others', () => {
    expect(row(episode({ audioSource: 'publisher', youtubeId: null }))).toContain('Publisher audio')
    expect(row(episode({ audioSource: 'youtube', youtubeId: 'aaaaaaaaaaa' }))).not.toContain('Publisher audio')
    player(publisher)
    expect(html(<MiniPlayer />)).toContain('Publisher audio')
    expect(html(<TrackRow track={publisher} onPlay={noop} />)).toContain('Publisher audio')
    player(paired)
    expect(html(<MiniPlayer />)).not.toContain('Publisher audio')
    expect(html(<TrackRow track={paired} onPlay={noop} />)).not.toContain('Publisher audio')
  })
  it('has no video entries in the player menu', () => {
    const ids = (hasVideo: boolean) => playerMenuEntries({ kind: 'podcast', videoOn: false, canDownload: true, download: 'none', hasShow: true, hasVideo }).map(e => e.id)
    expect(ids(false)).toEqual(['played', 'download', 'show'])
    expect(ids(true)).toEqual(['video', 'openVideos', 'played', 'download', 'show'])
  })
  it('comes with no Watch video', () => {
    state.value = { episodeVideo: false }
    expect(html(<WatchButton track={publisher} size={20} />)).toBe('')
    expect(html(<WatchButton track={paired} size={20} />)).toContain('Watch the video')
  })
})

describe('search with the public list', () => {
  const listed = { indexId: 77, title: 'Crime Junkie', publisher: 'Audiochuck', episodeCount: 9, youtubePlaylistId: 'PL1' }
  const view = (shows: (typeof listed)[]) => {
    const youtube = vi.fn(() => <p>from youtube</p>)
    return html(<DirectoryResultsView shows={shows} followedId={() => null} known busyIndex={null} error={null} onFollow={noop} youtube={youtube} />)
  }
  it('lists each show with its publisher and folds YouTube away', () => {
    const h = view([listed])
    expect(h).toContain('Audiochuck')
    expect(h).toContain('Other results from YouTube')
    expect(h).not.toContain('from youtube')
  })
  it('shows YouTube at once when the list has nothing', () => {
    expect(view([])).toContain('from youtube')
  })
  it('knows a followed show by its list id or by the playlist it was followed as', () => {
    const sub = (sourceType: string, sourceId: string) => [{ showId: 3, show: { sourceType, sourceId } } as PodcastSubscription]
    expect(followedShowId(sub('podcast_feed', '77'), listed)).toBe(3)
    expect(followedShowId(sub('youtube_playlist', 'PL1'), listed)).toBe(3)
    expect(followedShowId(sub('youtube_playlist', 'PL2'), listed)).toBeNull()
  })
})
