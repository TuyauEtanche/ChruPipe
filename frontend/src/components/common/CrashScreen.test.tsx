// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { clearMusicLog, musicLogText } from '../../player/diagnostics'
import CrashScreen from './CrashScreen'

let box: HTMLDivElement
let root: Root

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  // React reports the error there as well
  vi.spyOn(console, 'error').mockImplementation(() => {})
  clearMusicLog()
  box = document.body.appendChild(document.createElement('div'))
  root = createRoot(box)
})
afterEach(async () => {
  await act(async () => root.unmount())
  box.remove()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function Broken(): never { throw new Error('it broke') }

it('shows a message with a Reload button instead of an empty page, and logs the error', async () => {
  await act(async () => root.render(<CrashScreen><Broken /></CrashScreen>))
  expect(box.querySelector('[role="alert"]')?.textContent).toContain('Something went wrong')
  expect([...box.querySelectorAll('button')].map(b => b.textContent)).toEqual(['Go to Home', 'Reload'])
  expect(musicLogText()).toMatch(/page crashed .*it broke.*Broken/)
})

it('stays out of the way otherwise', async () => {
  await act(async () => root.render(<CrashScreen><p>The app</p></CrashScreen>))
  expect(box.innerHTML).toBe('<p>The app</p>')
  expect(musicLogText()).not.toContain('page crashed')
})
