// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import LockSoundTest, { PICTURE_CHECK_MS } from './LockSoundTest'
import { describe, type Run } from './lockSound'

vi.stubGlobal('__APP_VERSION__', '0.0.0')
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let host: HTMLDivElement
let visibility: DocumentVisibilityState

const media = (testid: string) => host.querySelector(`[data-testid="${testid}"]`) as HTMLMediaElement
const tap = (name: string) => act(() => {
  [...host.querySelectorAll('button')].find(b => b.textContent === name)!.click()
})
const show = (state: DocumentVisibilityState) => act(() => {
  visibility = state
  document.dispatchEvent(new Event('visibilitychange'))
})

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  visibility = 'visible'
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
  // jsdom plays nothing: play and pause only flip `paused`
  const playing = new WeakSet<HTMLMediaElement>()
  vi.spyOn(HTMLMediaElement.prototype, 'paused', 'get').mockImplementation(function (this: HTMLMediaElement) { return !playing.has(this) })
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) { playing.add(this); return Promise.resolve() })
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (this: HTMLMediaElement) { playing.delete(this) })
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  act(() => root.render(<MemoryRouter><LockSoundTest /></MemoryRouter>))
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

test('test A starts the sound at the video position when the page is hidden, then brings the picture back', () => {
  tap('Test A: the sound starts at the lock')
  expect(media('sound').load).toHaveBeenCalled()
  expect(media('sound').paused).toBe(true)

  media('video').currentTime = 5
  show('hidden')
  expect(media('sound').paused).toBe(false)
  expect(media('sound').currentTime).toBe(5)
  expect(media('video').paused).toBe(true)

  vi.advanceTimersByTime(60_000)
  media('sound').currentTime = 64
  show('visible')
  expect(media('sound').paused).toBe(true)
  expect(media('video').currentTime).toBe(64)

  media('video').currentTime = 67
  act(() => { vi.advanceTimersByTime(PICTURE_CHECK_MS) })
  expect(host.textContent).toContain('The sound played 59 seconds of the 60 seconds you were away.')
  expect(host.textContent).toContain('The picture came back at the right place.')

  tap('Yes')
  expect(host.textContent).toContain('You heard the low beeps while locked.')
  expect(localStorage.getItem('devtest.lockSound')).toContain('"heard":true')
})

test('test B runs the sound muted beside the video and unmutes it when hidden', () => {
  tap('Test B: the sound already runs, muted')
  expect(media('sound').paused).toBe(false)
  expect(media('sound').muted).toBe(true)
  show('hidden')
  expect(media('sound').muted).toBe(false)
})

test('a sound the phone did not play is reported', () => {
  const run: Run = {
    method: 'A', date: '', app: 'Safari', version: '', device: '', log: [], refused: 'NotAllowedError',
    hidden: { ms: 0, videoAt: 5, videoWasPaused: true },
    back: { awaySeconds: 60, soundSeconds: 0, soundStillPlaying: false, videoResumedByItself: false },
  }
  expect(describe(run)).toEqual([
    'The video stopped before the page was told it was hidden.',
    'The phone refused to start the sound (NotAllowedError).',
    'The sound did not play while you were away.',
    'It was not playing any more when you came back.',
  ])
})
