import { beforeEach, describe, expect, it, vi } from 'vitest'

const removeSaved = vi.fn(async (_key: string) => {})
const runAutoDownloadPass = vi.fn(async (..._args: unknown[]) => true)
const isAutoDownload = vi.fn((_id: number, _owner?: number | null) => true)
const progress = new Map<string, { done: boolean; duration?: number }>()
const record = vi.fn()
const markDone = vi.fn()

vi.mock('../offline/downloader', () => ({ removeSaved: (k: string) => removeSaved(k) }))
vi.mock('./autoDownload', () => ({ runAutoDownloadPass: (...a: unknown[]) => runAutoDownloadPass(...a) }))
vi.mock('./podcastPrefs', () => ({ isAutoDownload: (id: number, o?: number | null) => isAutoDownload(id, o) }))
vi.mock('./episodeProgress', () => ({
  episodeProgress: {
    get: (id: string) => progress.get(id), record: (...a: unknown[]) => record(...a), markDone: (id: string) => markDone(id),
    onChange: () => () => {},
  },
}))
const music = { queue: [] as unknown[], index: -1, playing: false }
vi.mock('./useMusicStore', () => ({
  useMusicStore: Object.assign(() => null, { getState: () => music, subscribe: () => () => {} }),
  selectCurrentTrack: (s: typeof music) => (s.index >= 0 ? s.queue[s.index] : null),
}))
const offline = { owner: 1 as number | null, loaded: true, items: {} as Record<string, unknown> }
vi.mock('../offline/useOfflineStore', () => ({
  useOfflineStore: Object.assign(() => null, { getState: () => offline, subscribe: () => () => {} }),
}))

const { markPodcastEpisodeWatched, shouldRemoveNow, sweepFinishedAuto } = await import('./autoCleanup')

const item = (id: string, over: Record<string, unknown> = {}) => ({
  key: `1:song:${id}`, kind: 'song', id, owner: 1, source: 'podcast', auto: true, status: 'done', duration: 600,
  track: { id, showId: 7 }, ...over,
})
const sub = { showId: 7, show: { id: 7, title: 'S' } }

describe('shouldRemoveNow', () => {
  const base = { id: 'e1', source: 'podcast' as const, auto: true, status: 'done' as const }
  it('removes a finished auto episode', () => {
    expect(shouldRemoveNow(base, { done: true }, null, false)).toBe(true)
  })
  it('keeps one that is not finished', () => {
    expect(shouldRemoveNow(base, { done: false }, null, false)).toBe(false)
    expect(shouldRemoveNow(base, undefined, null, false)).toBe(false)
  })
  it('never removes a hand-saved episode', () => {
    expect(shouldRemoveNow({ ...base, auto: undefined }, { done: true }, null, false)).toBe(false)
    expect(shouldRemoveNow({ ...base, auto: false }, { done: true }, null, false)).toBe(false)
  })
  it('keeps an episode that is still downloading or is not a podcast', () => {
    expect(shouldRemoveNow({ ...base, status: 'downloading' as never }, { done: true }, null, false)).toBe(false)
    expect(shouldRemoveNow({ ...base, source: undefined }, { done: true }, null, false)).toBe(false)
  })
  it('waits while it is the track playing, goes once paused or another track plays', () => {
    expect(shouldRemoveNow(base, { done: true }, 'e1', true)).toBe(false)
    expect(shouldRemoveNow(base, { done: true }, 'e1', false)).toBe(true)
    expect(shouldRemoveNow(base, { done: true }, 'e2', true)).toBe(true)
  })
})

describe('sweepFinishedAuto', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    progress.clear()
    music.queue = []; music.index = -1; music.playing = false
    offline.owner = 1; offline.loaded = true; offline.items = {}
    isAutoDownload.mockReturnValue(true)
  })
  it('removes a finished auto episode and forces a refill pass for its show', async () => {
    offline.items = { '1:song:e1': item('e1') }
    progress.set('e1', { done: true })
    await sweepFinishedAuto(() => [sub as never])
    expect(removeSaved).toHaveBeenCalledWith('1:song:e1')
    expect(runAutoDownloadPass).toHaveBeenCalledWith(sub, { force: true })
  })
  it('keeps hand-saved and unfinished episodes', async () => {
    offline.items = { '1:song:e1': item('e1', { auto: undefined }), '1:song:e2': item('e2') }
    progress.set('e1', { done: true })
    await sweepFinishedAuto(() => [sub as never])
    expect(removeSaved).not.toHaveBeenCalled()
    expect(runAutoDownloadPass).not.toHaveBeenCalled()
  })
  it('keeps the episode that is playing until the player moves on', async () => {
    offline.items = { '1:song:e1': item('e1') }
    progress.set('e1', { done: true })
    music.queue = [{ id: 'e1' }]; music.index = 0; music.playing = true
    await sweepFinishedAuto(() => [sub as never])
    expect(removeSaved).not.toHaveBeenCalled()
    music.playing = false
    await sweepFinishedAuto(() => [sub as never])
    expect(removeSaved).toHaveBeenCalledWith('1:song:e1')
  })
  it('does not refill a show whose auto-download was turned off', async () => {
    offline.items = { '1:song:e1': item('e1') }
    progress.set('e1', { done: true })
    isAutoDownload.mockReturnValue(false)
    await sweepFinishedAuto(() => [sub as never])
    expect(removeSaved).toHaveBeenCalled()
    expect(runAutoDownloadPass).not.toHaveBeenCalled()
  })
  it('does nothing signed out', async () => {
    offline.owner = null
    await sweepFinishedAuto(() => [sub as never])
    expect(removeSaved).not.toHaveBeenCalled()
  })
})

describe('markPodcastEpisodeWatched (the Watch page reached the end)', () => {
  beforeEach(() => { vi.clearAllMocks(); progress.clear(); offline.owner = 1; offline.items = {} })
  it('marks a saved podcast episode as played', () => {
    offline.items = { '1:song:e1': item('e1') }
    markPodcastEpisodeWatched('e1')
    expect(record).toHaveBeenCalledWith('e1', 600, 600)
    expect(markDone).toHaveBeenCalledWith('e1')
  })
  it('ignores an ordinary video and an episode already played', () => {
    markPodcastEpisodeWatched('plain')
    offline.items = { '1:song:e1': item('e1') }
    progress.set('e1', { done: true })
    markPodcastEpisodeWatched('e1')
    expect(markDone).not.toHaveBeenCalled()
  })
})
