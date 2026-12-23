import { beforeEach, describe, expect, it, vi } from 'vitest'

const removeSaved = vi.fn(async (_key: string) => {})
const music = { queue: [] as { id: string }[], index: -1, playing: false }
const offline = { owner: 1, loaded: true, items: {} as Record<string, unknown> }

vi.mock('../api/client', () => ({ podcastApi: {} }))
vi.mock('../offline/downloader', () => ({ removeSaved: (k: string) => removeSaved(k), saveSongs: async () => {} }))
vi.mock('../offline/useOfflineStore', () => ({
  useOfflineStore: Object.assign(() => null, { getState: () => offline, subscribe: () => () => {} }),
}))
vi.mock('./episodeProgress', () => ({ episodeProgress: { get: () => ({ done: true }) } }))
vi.mock('./podcastPrefs', () => ({ autoDownloadShows: () => [] }))
vi.mock('./useMusicStore', () => ({
  useMusicStore: { getState: () => music },
  selectCurrentTrack: (s: typeof music) => (s.index >= 0 ? s.queue[s.index] : null),
}))

const { resetAutoDownloadPasses, runAutoDownloadPass } = await import('./autoDownload')

const sub = { showId: 7, show: { id: 7, title: 'S', thumbnailUrl: '' } } as never
const pass = () => runAutoDownloadPass(sub, { episodes: [], force: true })

describe('a download pass and the episode being played', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetAutoDownloadPasses()
    offline.items = { '1:song:e1': { id: 'e1', source: 'podcast', auto: true, status: 'done', track: { showId: 7 } } }
    music.queue = [{ id: 'e1' }]; music.index = 0; music.playing = true
  })
  it('keeps a finished episode that is still playing', async () => {
    await pass()
    expect(removeSaved).not.toHaveBeenCalled()
  })
  it('removes it once paused', async () => {
    music.playing = false
    await pass()
    expect(removeSaved).toHaveBeenCalledWith('1:song:e1')
  })
})
