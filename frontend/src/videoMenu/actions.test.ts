import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient } from '@tanstack/react-query'
import type { HistoryModel, VideoModel } from '../types'
import type { HistoryPayload } from '../utils/watched'
import { hideMessage, useSnackbar } from '../components/ui/snackbarStore'
import { historyApi } from '../api/client'
import { oneChoice, playNext, setWatched, startDownload, toggleQueue, toggleWatchLater } from './actions'

const video = { id: 'abc', title: 'T', uploader: 'U', duration: 100, thumbnailUrl: '', url: 'https://www.youtube.com/watch?v=abc', service: 'youtube' } as VideoModel

/** A History that behaves like the server's: adding replaces the video's entry */
let rows: HistoryModel[] = []
let nextId = 1
const deps = {
  client: new QueryClient(),
  add: vi.fn(async (p: HistoryPayload) => {
    rows = [{ ...p, id: nextId++, watchedAt: '' } as HistoryModel, ...rows.filter(r => r.videoId !== p.videoId)]
  }),
  remove: vi.fn(async (id: number) => { rows = rows.filter(r => r.id !== id) }),
}
const entry = (watchedSeconds: number) => ({ id: nextId++, videoId: 'abc', duration: 100, watchedSeconds } as HistoryModel)
const message = () => useSnackbar.getState().message
const undo = () => Promise.resolve(message()!.action!.run() as unknown)

beforeEach(() => {
  rows = []
  vi.spyOn(historyApi, 'getAll').mockImplementation(async () => rows)
})
afterEach(() => { hideMessage(); vi.restoreAllMocks(); vi.clearAllMocks() })

describe('Undo after marking watched, with no card or menu left', () => {
  it('puts the earlier resume position back', async () => {
    rows = [entry(30)]
    await setWatched(deps, video, true)
    expect(rows[0].watchedSeconds).toBe(100)
    expect(message()?.text).toBe('Marked as watched')
    await undo()
    expect(rows.map(r => r.watchedSeconds)).toEqual([30])
  })

  it('deletes the new entry when there was none', async () => {
    await setWatched(deps, video, true)
    expect(rows).toHaveLength(1)
    await undo()
    expect(rows).toEqual([])
  })

  it('adds the old entry back after marking unwatched', async () => {
    rows = [entry(90)]
    await setWatched(deps, video, false)
    expect(rows).toEqual([])
    expect(message()?.text).toBe('Marked as unwatched')
    await undo()
    expect(rows.map(r => r.watchedSeconds)).toEqual([90])
  })
})

describe('a failed action', () => {
  it('says so and changes nothing', async () => {
    rows = [entry(30)]
    deps.add.mockRejectedValueOnce(new Error('boom'))
    await setWatched(deps, video, true)
    expect(rows.map(r => r.watchedSeconds)).toEqual([30])
    expect(message()?.action).toBeUndefined()
    expect(message()?.text).not.toBe('Marked as watched')
  })

  it("does not guess when History can't be read", async () => {
    vi.spyOn(historyApi, 'getAll').mockRejectedValue(new Error('offline'))
    await setWatched(deps, video, true)
    expect(deps.add).not.toHaveBeenCalled()
  })

  it('shows the full queue error from the server', async () => {
    const full = { isAxiosError: true, response: { data: { error: 'The queue is full' } } }
    await playNext(() => Promise.reject(full), video)
    expect(message()?.text).toBe('The queue is full')
  })
})

describe('queue and Watch later', () => {
  it('adds, plays next and removes', async () => {
    const add = vi.fn(async () => {})
    const remove = vi.fn(async () => {})
    await playNext(add, video)
    expect(add).toHaveBeenLastCalledWith(expect.objectContaining({ next: true }))
    await toggleQueue({ add, remove }, video, undefined)
    expect(message()?.text).toBe('Added to queue')
    await toggleQueue({ add, remove }, video, { id: 7 } as never)
    expect(remove).toHaveBeenCalledWith(7)
  })

  it('sends the url and service to Watch later', async () => {
    const add = vi.fn(async () => {})
    await toggleWatchLater({ add, remove: vi.fn() }, video, undefined)
    expect(add).toHaveBeenCalledWith(expect.objectContaining({ url: video.url, service: 'youtube' }))
    expect(message()?.text).toBe('Added to Watch later')
  })
})

describe('one choice per opened menu', () => {
  it('ignores a second tap while the menu closes', () => {
    const once = oneChoice()
    const first = vi.fn()
    const second = vi.fn()
    once(first)
    once(second)
    expect(first).toHaveBeenCalledOnce()
    expect(second).not.toHaveBeenCalled()
  })
})

describe('starting a download', () => {
  it('says so only once it has started', async () => {
    let started = () => {}
    const done = startDownload(() => new Promise<void>(resolve => { started = resolve }))
    expect(message()).toBeNull()
    started()
    await done
    expect(message()?.text).toBe('Downloading to this device')
  })

  it('says when it could not start', async () => {
    await startDownload(() => Promise.reject(new Error('no space')))
    expect(message()?.text).not.toBe('Downloading to this device')
    expect(message()?.text).toBeTruthy()
  })
})

describe('the message bar', () => {
  it('shows one at a time and goes away by itself', async () => {
    vi.useFakeTimers()
    const { showMessage } = await import('../components/ui/snackbarStore')
    showMessage('one')
    vi.advanceTimersByTime(4000)
    showMessage('two')
    vi.advanceTimersByTime(4000)
    expect(message()?.text).toBe('two')
    vi.advanceTimersByTime(1000)
    expect(message()).toBeNull()
    vi.useRealTimers()
  })
})
