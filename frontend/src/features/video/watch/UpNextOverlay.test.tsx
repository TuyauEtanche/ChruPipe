// @vitest-environment jsdom
// The countdown's end opens the next video once (#284). On a busy phone the page was drawn again, with a new onPlay,
// before the offer was gone: that played it again, over and over, until React gave up and removed the whole app.
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { UpNext } from '../queue/queue'
import UpNextOverlay from './UpNextOverlay'

const offer = (videoId: string): UpNext => ({
  fromQueue: true, itemId: 7,
  video: { videoId, url: '', title: `Title ${videoId}`, uploader: 'Uploader', thumbnailUrl: '', duration: 100 },
})

let box: HTMLDivElement
let root: Root
const played = vi.fn()

/** Still offers the video after it was played, and has a new onPlay each time it is drawn (10 at most, not for ever) */
function BusyPage({ next }: { next: UpNext }) {
  const [, drawAgain] = useState(0)
  return (
    <UpNextOverlay next={next} onCancel={() => {}} waitWhileHidden={() => false}
      onPlay={() => { played(next.video.videoId); if (played.mock.calls.length < 10) drawAgain(n => n + 1) }} />
  )
}
const show = (next: UpNext) => act(async () => root.render(<BusyPage next={next} />))
async function countDown() {
  for (let second = 0; second < 5; second++) await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers()
  played.mockClear()
  box = document.body.appendChild(document.createElement('div'))
  root = createRoot(box)
})
afterEach(async () => {
  await act(async () => root.unmount())
  box.remove()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('plays once when the countdown ends, however often the page is drawn', async () => {
  await show(offer('a'))
  await countDown()
  expect(played.mock.calls).toEqual([['a']])
})

it('plays once when Play now is tapped twice', async () => {
  await show(offer('a'))
  const button = [...box.querySelectorAll('button')].find(b => b.textContent?.includes('Play now'))!
  await act(async () => button.click())
  await act(async () => button.click())
  expect(played).toHaveBeenCalledTimes(1)
})
