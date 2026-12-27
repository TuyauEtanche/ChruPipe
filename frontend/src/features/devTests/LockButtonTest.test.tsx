// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { clearMusicLog, musicLogEntries } from '../../player/diagnostics'
import LockButtonTest, { LOOKUP_MS, WAYS } from './LockButtonTest'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let host: HTMLDivElement
let played: { audio: HTMLAudioElement; src: string }[]
const session = {
  metadata: null as { title: string } | null, playbackState: 'none',
  setActionHandler: vi.fn(), setPositionState: vi.fn(),
}

const tap = (name: string) => act(() => {
  [...host.querySelectorAll('button')].find(b => b.textContent === name)!.click()
})

beforeEach(() => {
  vi.useFakeTimers()
  clearMusicLog()
  played = []
  session.metadata = null
  Object.defineProperty(navigator, 'mediaSession', { configurable: true, value: session })
  vi.stubGlobal('MediaMetadata', class { constructor(init: object) { Object.assign(this, init) } })
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
    played.push({ audio: this as HTMLAudioElement, src: this.getAttribute('src')! })
    this.dispatchEvent(new Event('play'))
    return Promise.resolve()
  })
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  act(() => root.render(<MemoryRouter><LockButtonTest /></MemoryRouter>))
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

test('the plain test plays the clip in the tap, with nothing for the lock screen', () => {
  tap(WAYS[0].name)
  expect(played.map(p => p.src)).toEqual(['/dev-tests/lock-sound.m4a'])
  expect(session.metadata).toBeNull()
})

test('like a song: silence in the tap, then the clip on the same element, with a title', () => {
  tap(WAYS[2].name)
  expect(played[0].src).toMatch(/^data:audio/)
  expect(session.metadata?.title).toBe(WAYS[2].name)
  act(() => { vi.advanceTimersByTime(LOOKUP_MS) })
  expect(played[1]).toEqual({ audio: played[0].audio, src: '/dev-tests/lock-sound.m4a' })
  expect(session.playbackState).toBe('none')
})

test('only the test that says so sets the state, and it is cleared by the answer', () => {
  tap(WAYS[3].name)
  expect(session.playbackState).toBe('playing')
  tap('Pause')
  expect(session.playbackState).toBe('none')
  expect(session.metadata).toBeNull()
})

test('a new test silences the one before, and the answer lands in the log', () => {
  tap(WAYS[4].name)
  const first = played[0].audio
  expect(first.isConnected).toBe(true)
  tap(WAYS[2].name)
  expect(first.isConnected).toBe(false)
  expect(first.muted).toBe(true)
  act(() => { vi.advanceTimersByTime(LOOKUP_MS) })
  expect(played.filter(p => p.audio === first)).toHaveLength(1)
  tap('Play')
  expect(musicLogEntries().map(e => e.slice(1))).toContainEqual(['lock button test 3: lock screen showed', 'Play'])
})
