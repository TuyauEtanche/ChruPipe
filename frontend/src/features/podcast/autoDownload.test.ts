import { beforeEach, describe, expect, it, vi } from 'vitest'

const removeSaved = vi.fn(async (_key: string) => {})
const music = { queue: [] as { id: string }[], index: -1, playing: false, resumeAt: 0 }
const offline = { owner: 1, loaded: true, items: {} as Record<string, unknown> }

vi.mock('./api', () => ({ podcastApi: {} }))
vi.mock('../../offline/downloader', () => ({ removeSaved: (k: string) => removeSaved(k), saveSongs: async () => {} }))
vi.mock('../../offline/useOfflineStore', () => ({
  useOfflineStore: Object.assign(() => null, { getState: () => offline, subscribe: () => () => {} }),
}))
vi.mock('./episodeProgress', () => ({ DONE_REMAINING_S: 20, episodeProgress: { get: () => ({ done: true }) } }))
vi.mock('./podcastPrefs', () => ({ autoDownloadShows: () => [] }))
vi.mock('../../player/useMusicStore', () => ({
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
    offline.items = { '1:song:e1': { id: 'e1', source: 'podcast', auto: true, status: 'done', duration: 600, track: { showId: 7 } } }
    music.queue = [{ id: 'e1' }]; music.index = 0; music.playing = true; music.resumeAt = 0
  })
  it('keeps a finished episode that is still playing', async () => {
    await pass()
    expect(removeSaved).not.toHaveBeenCalled()
  })
  it('removes it once paused at the end', async () => {
    music.playing = false; music.resumeAt = 590
    await pass()
    expect(removeSaved).toHaveBeenCalledWith('1:song:e1')
  })
  it('keeps one saved by hand while another was being removed', async () => {
    const b = { id: 'e2', source: 'podcast', auto: true, status: 'done', duration: 600, track: { showId: 7 } }
    offline.items['1:song:e2'] = b
    music.index = -1
    removeSaved.mockImplementationOnce(async () => { offline.items['1:song:e2'] = { ...b, auto: false } })
    await pass()
    expect(removeSaved.mock.calls).toEqual([['1:song:e1']])
  })
})
