/** The cleanup against the real progress store: marking must reach its listeners */
import { describe, expect, it, vi } from 'vitest'

const removeSaved = vi.fn(async (_key: string) => {})
const item = (id: string) => ({ key: `1:song:${id}`, id, owner: 1, source: 'podcast', auto: true, status: 'done', duration: 600, track: { showId: 7 } })
const offline = { owner: 1, loaded: true, items: {} as Record<string, unknown> }

vi.mock('../../offline/downloader', () => ({ removeSaved: (k: string) => removeSaved(k) }))
vi.mock('./autoDownload', () => ({ runAutoDownloadPass: async () => true }))
vi.mock('./podcastPrefs', () => ({ isAutoDownload: () => false }))
vi.mock('../../player/useMusicStore', () => ({
  useMusicStore: { getState: () => ({ playing: false, resumeAt: 0 }), subscribe: () => () => {} },
  selectCurrentTrack: () => null,
}))
vi.mock('../../offline/useOfflineStore', () => ({
  useOfflineStore: { getState: () => offline, subscribe: () => () => {} },
}))

const { markEpisodesPlayed, markPodcastEpisodeWatched, startAutoCleanup } = await import('./autoCleanup')

describe('marking an episode played removes its auto-download', () => {
  it('when the video page reaches the end', async () => {
    offline.items = { '1:song:w1': item('w1') }
    const stop = startAutoCleanup(() => [])
    markPodcastEpisodeWatched('w1')
    await vi.waitFor(() => expect(removeSaved).toHaveBeenCalledWith('1:song:w1'))
    stop()
  })
  it('from "Mark all as played"', async () => {
    offline.items = { '1:song:m1': item('m1') }
    const stop = startAutoCleanup(() => [])
    markEpisodesPlayed([{ videoId: 'm1', durationSeconds: 600 }, { videoId: 'm2' }])
    await vi.waitFor(() => expect(removeSaved).toHaveBeenCalledWith('1:song:m1'))
    stop()
  })
})
