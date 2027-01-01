// @vitest-environment jsdom
/** The progress bar and SponsorBlock's skip and undo go to a registered handler (#323), and work without one */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { onViewerIntent } from '../../../utils/viewerIntent'
import PlayerControls from '../../../player/video/PlayerControls'
import SponsorBlockTrack from './SponsorBlockTrack'

let root: Root
let box: HTMLDivElement
let video: HTMLVideoElement
const ref = { current: null as HTMLVideoElement | null }
const handler = { play: vi.fn(), pause: vi.fn(), seek: vi.fn() }
const segments = [{ UUID: 'a', category: 'sponsor' as const, actionType: 'skip', startTime: 10, endTime: 20 }]
let undo: (() => void) | undefined

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  video = document.createElement('video')
  Object.defineProperty(video, 'duration', { configurable: true, value: 100 })
  Object.defineProperty(video, 'currentTime', { configurable: true, writable: true, value: 0 })
  ref.current = video
  box = document.body.appendChild(document.createElement('div'))
  root = createRoot(box)
})

afterEach(() => {
  act(() => root.unmount())
  box.remove()
  undo?.()
  undo = undefined
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

const dragBar = () => {
  const bar = box.querySelector<HTMLDivElement>('[aria-label="Seek"]')!
  bar.setPointerCapture = () => {}
  bar.getBoundingClientRect = () => ({ left: 0, width: 200, top: 0, height: 20 }) as DOMRect
  for (const type of ['pointerdown', 'pointerup']) {
    act(() => { bar.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: 50 })) })
  }
}

const controls = () => act(() => root.render(
  <PlayerControls videoRef={ref} videoKey="v" shellRef={createRef<HTMLDivElement>()} fullscreen={false} onFullscreenChange={() => {}} />,
))
const skipping = (at: number) => {
  video.currentTime = at
  act(() => root.render(<SponsorBlockTrack videoRef={ref} videoKey="v" segments={segments} />))
}
const pressUndo = () => act(() => [...box.querySelectorAll('button')].find(b => b.textContent?.includes('Undo'))!.click())

describe('the progress bar', () => {
  it('seeks by itself without a handler, and hands it over with one', () => {
    controls()
    dragBar()
    expect(video.currentTime).toBe(25)
    video.currentTime = 0
    undo = onViewerIntent(handler)
    dragBar()
    expect(handler.seek).toHaveBeenCalledWith(video, 25)
    expect(video.currentTime).toBe(0)
  })
})

describe('SponsorBlock', () => {
  it('skips and undoes by itself without a handler', () => {
    skipping(12)
    expect(video.currentTime).toBe(20)
    pressUndo()
    expect(video.currentTime).toBe(10)
  })

  it('hands both to a handler', () => {
    undo = onViewerIntent(handler)
    skipping(12)
    pressUndo()
    expect(handler.seek.mock.calls.map(call => call[1])).toEqual([20, 10])
    expect(video.currentTime).toBe(12)
  })
})
