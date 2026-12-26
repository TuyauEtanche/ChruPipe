// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import VideoConnect from './video/VideoConnect'
import MusicConnect from './music/MusicConnect'
import PodcastConnect from './podcast/PodcastConnect'
import { episodeProgressSync } from './podcast/episodeProgressSync'
import { publishLibraryChange } from '../connect/registry'
import type { LibraryTopic } from '../connect/libraryNotices'

/** Which queries each topic refreshes (#162, step 8) */
const EXPECTED: Record<Exclude<LibraryTopic, 'podcastProgress'>, { again: unknown[][]; later?: unknown[][] }> = {
  history: { again: [['history']], later: [['home-feed']] },
  watchlist: { again: [['watchlist']] },
  playlists: { again: [['playlists'], ['playlist']] },
  subscriptions: { again: [['subscriptions'], ['feed'], ['feed-status']], later: [['home-feed']] },
  popularHidden: { again: [['popular-hidden']], later: [['trending']] },
  hiddenVideos: { again: [['hidden-videos']] },
  musicLikes: { again: [['music-likes']] },
  musicPlaylists: { again: [['music-playlists'], ['music-playlist']] },
  musicArtists: { again: [['music-artists']] },
  musicSaved: { again: [['music-saved']] },
  podcastFollows: {
    again: [['podcast-new-episodes'], ['podcast-episodes-by-id'], ['podcast-subscriptions'], ['podcast-episodes']],
  },
}

let root: Root
let client: QueryClient

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

beforeEach(() => {
  client = new QueryClient()
  root = createRoot(document.createElement('div'))
  act(() => root.render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <VideoConnect />
        <MusicConnect />
        <PodcastConnect />
      </MemoryRouter>
    </QueryClientProvider>,
  ))
})

afterEach(() => {
  act(() => root.unmount())
  vi.restoreAllMocks()
})

describe('library refreshes', () => {
  for (const [topic, expected] of Object.entries(EXPECTED)) {
    it(`${topic} refreshes its own queries`, () => {
      const invalidate = vi.spyOn(client, 'invalidateQueries')
      act(() => publishLibraryChange(topic as LibraryTopic))
      const calls = invalidate.mock.calls.map(([filters]) => filters as { queryKey: unknown[]; refetchType?: string })
      expect(calls.filter(c => c.refetchType !== 'none').map(c => c.queryKey)).toEqual(expected.again)
      expect(calls.filter(c => c.refetchType === 'none').map(c => c.queryKey)).toEqual(expected.later ?? [])
    })
  }

  it('podcastProgress syncs the episode progress', () => {
    const refresh = vi.spyOn(episodeProgressSync, 'refresh').mockImplementation(() => {})
    const trigger = vi.spyOn(episodeProgressSync, 'trigger').mockImplementation(() => {})
    act(() => publishLibraryChange('podcastProgress'))
    expect(refresh).toHaveBeenCalled()
    expect(trigger).toHaveBeenCalled()
  })
})
