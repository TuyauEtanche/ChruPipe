// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createRef } from 'react'
import { createRoot } from 'react-dom/client'
import { useWatchProgress } from './useWatchProgress'

const add = vi.fn()
vi.mock('./index', () => ({
  useHistory: () => ({ data: [], isFetchedAfterMount: true }),
  useAddToHistory: () => ({ mutate: add }),
}))
vi.mock('../connect/usePlayerBridge', () => ({ hasPendingPosition: () => false }))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

beforeEach(() => { vi.useFakeTimers(); add.mockClear() })
afterEach(() => { vi.useRealTimers() })

const info = { key: 'v1', title: 'T', uploader: 'U', thumbnailUrl: '', duration: 3600, service: 'youtube' }

describe('useWatchProgress: how old a saved position is', () => {
  it('says so for a player left paused, not for a normal save', () => {
    const video = document.createElement('video')
    const ref = createRef<HTMLVideoElement>() as { current: HTMLVideoElement | null }
    ref.current = video
    let hook!: ReturnType<typeof useWatchProgress>
    function Player() {
      hook = useWatchProgress(ref, info, { pendingPositionRef: { current: null }, elementKey: 'e', sourceKey: 's' })
      return null
    }
    const root = createRoot(document.createElement('div'))
    act(() => root.render(<Player />))
    add.mockClear()

    video.currentTime = 300
    act(() => hook.onTimeUpdate())
    expect(add.mock.lastCall![0]).not.toHaveProperty('ageMs')

    vi.advanceTimersByTime(3_600_000)
    act(() => hook.saveProgress(300))
    expect(add.mock.lastCall![0]).toMatchObject({ watchedSeconds: 300, ageMs: 3_600_000 })

    act(() => hook.saveProgress(301))
    expect(add.mock.lastCall![0]).not.toHaveProperty('ageMs')
    act(() => root.unmount())
  })
})
