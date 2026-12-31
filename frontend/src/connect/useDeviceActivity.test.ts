import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { connectApi } from '../api/client'
import { useMusicStore } from '../player/useMusicStore'
import { addActivity } from './registry'
import { PING_EVERY_MS, RETRY_AFTER_MS, watchDeviceActivity } from './useDeviceActivity'

describe('watchDeviceActivity', () => {
  let page: EventTarget
  let video: { paused: boolean; ended: boolean; muted: boolean }
  let stop: () => void
  let removeMusic: () => void

  const active = () => vi.mocked(connectApi.active)
  const tap = () => page.dispatchEvent(new Event('pointerdown'))

  beforeEach(() => {
    vi.useFakeTimers()
    page = new EventTarget()
    video = { paused: true, ended: false, muted: false }
    vi.stubGlobal('window', page)
    vi.stubGlobal('document', Object.assign(new EventTarget(), {
      visibilityState: 'visible',
      querySelectorAll: () => [video],
    }))
    vi.spyOn(connectApi, 'active').mockResolvedValue({} as never)
    useMusicStore.setState({ playing: false })
    removeMusic = addActivity(() => useMusicStore.getState().playing)
    stop = watchDeviceActivity('device-0001')
  })
  afterEach(() => { stop(); removeMusic(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

  it('reports an action, at most once every 5 minutes', () => {
    expect(active()).not.toHaveBeenCalled()
    tap(); tap()
    expect(active()).toHaveBeenCalledTimes(1)
    expect(active()).toHaveBeenCalledWith('device-0001')
    vi.advanceTimersByTime(PING_EVERY_MS)
    tap()
    expect(active()).toHaveBeenCalledTimes(2)
  })

  it('reports on its own only while something plays', () => {
    vi.advanceTimersByTime(PING_EVERY_MS * 3)
    expect(active()).not.toHaveBeenCalled()
    useMusicStore.setState({ playing: true })
    vi.advanceTimersByTime(PING_EVERY_MS)
    expect(active()).toHaveBeenCalledTimes(1)
    useMusicStore.setState({ playing: false })
    video.paused = false
    vi.advanceTimersByTime(PING_EVERY_MS)
    expect(active()).toHaveBeenCalledTimes(2)
  })

  it('after a failure, waits 30 s before trying again', async () => {
    active().mockRejectedValueOnce(new Error('offline'))
    tap()
    await vi.advanceTimersByTimeAsync(RETRY_AFTER_MS - 1)
    tap()
    expect(active()).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    tap()
    expect(active()).toHaveBeenCalledTimes(2)
  })

  it('stops watching', () => {
    stop()
    tap()
    expect(active()).not.toHaveBeenCalled()
  })
})
