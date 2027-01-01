// @vitest-environment jsdom
/** What the viewer's other devices ask for goes to a registered handler (#323), except a pause by a start elsewhere */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { connectApi } from '../api/client'
import * as leader from '../utils/leader'
import { onViewerIntent } from '../utils/viewerIntent'
import { usePlayerBridge } from './usePlayerBridge'
import { useConnectStore } from './useConnectStore'
import type { ConnectCommand } from './types'

const element = Object.assign(new EventTarget(), {
  paused: true, ended: false, muted: false, volume: 1, currentTime: 40, playbackRate: 1, isConnected: true,
}) as unknown as HTMLMediaElement
const ref = { current: element }

function Harness() {
  usePlayerBridge({ videoRef: ref, videoElementKey: 'one', video: { videoId: 'abc', title: 'A video', duration: 600 }, captions: null })
  return null
}

let root: Root
let undo: () => void
const handler = { play: vi.fn(), pause: vi.fn(), seek: vi.fn() }
const send = (command: ConnectCommand) => act(() => { useConnectStore.getState().player!(command) })

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.spyOn(connectApi, 'report').mockResolvedValue({} as never)
  useConnectStore.setState({ enabled: true })
  undo = onViewerIntent(handler)
  root = createRoot(document.createElement('div'))
  act(() => root.render(<Harness />))
})

afterEach(() => {
  act(() => root.unmount())
  undo()
  vi.clearAllMocks()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('with a handler', () => {
  it('gets play, pause, stop, seek and skip from other devices', () => {
    send({ type: 'play' })
    send({ type: 'pause' })
    send({ type: 'stop' })
    send({ type: 'seek', position: 100 })
    send({ type: 'skip', delta: -10 })
    expect(handler.play).toHaveBeenCalledWith(element)
    expect(handler.pause).toHaveBeenCalledTimes(2)
    expect(handler.seek.mock.calls.map(call => call[1])).toEqual([100, 30])
    expect(element.currentTime).toBe(40)
  })

  it('is not asked about a pause because another device started something', () => {
    const stop = vi.spyOn(leader, 'stopPlaying').mockImplementation(() => {})
    send({ type: 'pause', by: 'other-device' })
    expect(handler.pause).not.toHaveBeenCalled()
    expect(stop).toHaveBeenCalledWith(element, { meant: true })
  })
})
