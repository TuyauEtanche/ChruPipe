// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import CheckButton from './CheckButton'
import GuidedChecks from './GuidedChecks'
import { CHECKS, type Check } from './checks'
import { checksApi, dueChecks, newestOfLog, sendWaiting, useGuided, type CheckResult } from './results'

vi.hoisted(() => {
  vi.stubGlobal('__APP_VERSION__', '3.0.0')
  vi.stubGlobal('__GIT_SHA__', 'abc1234')
  vi.stubGlobal('__APP_ENV__', 'dev')
})
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('../../components/auth/AuthGate', () => ({ useAuth: () => ({ user: { isAdmin: true } }) }))

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)'
const check = (id: string, revision = 1): Check =>
  ({ id, revision, title: id, issue: 1, where: 'either', steps: ['s'], expect: 'e' })
const result = (checkId: string, outcome: CheckResult['outcome'], more: Partial<CheckResult> = {}): CheckResult => ({
  id: `${checkId}-${outcome}-${more.end ?? ''}`, checkId, revision: 1, outcome, note: '', version: '3.0.0', build: '',
  browser: IPHONE, homeScreen: true, screen: '390x844', start: '1', end: '1', ...more,
})

let root: Root
let host: HTMLDivElement

async function render(node: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  await act(async () => root.render(<QueryClientProvider client={client}><MemoryRouter>{node}</MemoryRouter></QueryClientProvider>))
  for (let i = 0; i < 3; i++) await act(() => new Promise(resolve => setTimeout(resolve)))
}
const button = (name: string) => [...host.querySelectorAll('button')]
  .find(b => b.textContent === name || b.getAttribute('aria-label') === name)!
const tap = async (name: string) => {
  await act(async () => { button(name).click() })
  await act(() => new Promise(resolve => setTimeout(resolve)))
}

beforeEach(() => {
  localStorage.clear()
  useGuided.setState({ current: null, results: [], buttonTop: null })
  vi.spyOn(checksApi, 'list').mockResolvedValue([])
  vi.spyOn(checksApi, 'send').mockResolvedValue({} as never)
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})

afterEach(async () => {
  act(() => root.unmount())
  host.remove()
  await sendWaiting()
  vi.restoreAllMocks()
})

test('every check has its own id and no empty text', () => {
  expect(new Set(CHECKS.map(c => c.id)).size).toBe(CHECKS.length)
  for (const c of CHECKS) {
    expect([c.id, c.title, c.expect, ...c.steps].every(text => text.trim() !== '')).toBe(true)
    expect(c.steps.length).toBeGreaterThan(0)
    expect(c.revision).toBeGreaterThan(0)
  }
})

test('due until an iPhone passes the current revision; Fail is reported, Skip goes last until the next version', () => {
  const checks = [check('a'), check('b'), check('c', 2), check('d')]
  const results = [
    result('a', 'skip'),
    result('b', 'pass', { browser: 'Mozilla/5.0 (X11; Linux)' }),
    result('b', 'fail', { end: '2' }),
    result('c', 'pass'), // an earlier revision
    result('d', 'pass'),
  ]
  expect(dueChecks(checks, results, '3.0.0').map(d => [d.check.id, d.reported, d.skipped]))
    .toEqual([['b', true, false], ['c', false, false], ['a', false, true]])
  expect(dueChecks(checks, results, '3.1.0').map(d => d.check.id)).toEqual(['a', 'b', 'c'])
})

test('the check in progress and unsent answers are still there after a restart', async () => {
  vi.mocked(checksApi.send).mockRejectedValue(new Error('offline'))
  useGuided.getState().start(CHECKS[0].id)
  await useGuided.getState().answer(CHECKS[0], 'fail', 'x'.repeat(2000))
  vi.resetModules()
  const again = (await import('./results')).useGuided.getState()
  expect(again.current?.checkId).toBe(CHECKS[0].id)
  expect(again.results).toHaveLength(1)
  expect(again.results[0]).toMatchObject({ sent: false, outcome: 'fail', version: '3.0.0', build: 'abc1234' })
  expect(again.results[0].note).toHaveLength(1000)
  expect(again.results[0].log).toContain('StaveCast 3.0.0')
})

test('an unsent answer is sent later, once, with the same id', async () => {
  const send = vi.mocked(checksApi.send)
  send.mockRejectedValueOnce(new Error('offline'))
  await useGuided.getState().answer(CHECKS[0], 'pass', '')
  expect(useGuided.getState().results[0].sent).toBe(false)
  await Promise.all([sendWaiting(), sendWaiting()])
  await sendWaiting()
  expect(send).toHaveBeenCalledTimes(2)
  expect(send.mock.calls[0][0].id).toBe(send.mock.calls[1][0].id)
  expect(send.mock.calls[1][0]).not.toHaveProperty('sent')
  expect(useGuided.getState().results[0]).toMatchObject({ sent: true, log: undefined })
})

const answered = (status: number) => Object.assign(new Error(), { response: { status } })

test('the log is cut by the bytes it is sent as, keeping the newest', () => {
  const log = 'é漢"\n'.repeat(50_000) + 'last line'
  const kept = newestOfLog(log)
  expect(new TextEncoder().encode(JSON.stringify(kept)).length).toBeLessThanOrEqual(90_000)
  expect(kept.endsWith('last line')).toBe(true)
  expect(newestOfLog('short')).toBe('short')
})

test('an answer too large is sent again without its log', async () => {
  const send = vi.mocked(checksApi.send)
  send.mockRejectedValueOnce(answered(413))
  await useGuided.getState().answer(CHECKS[0], 'fail', 'n')
  expect(send.mock.calls.map(c => c[0].log === '')).toEqual([false, true])
  expect(useGuided.getState().results[0]).toMatchObject({ sent: true, outcome: 'fail', note: 'n' })
})

test('a refused answer is not counted as sent, keeps its log and says so', async () => {
  vi.mocked(checksApi.send).mockRejectedValue(answered(400))
  await useGuided.getState().answer(CHECKS[0], 'fail', '')
  expect(useGuided.getState().results[0]).toMatchObject({ sent: false, refused: true })
  expect(useGuided.getState().results[0].log).toContain('StaveCast')
  await render(<GuidedChecks />)
  expect(host.textContent).toContain('Not accepted by the server.')
})

test('the note survives closing the sheet and a restart', async () => {
  useGuided.getState().start(CHECKS[0].id)
  useGuided.getState().draft('half written')
  await render(<CheckButton />)
  await tap('Test in progress')
  expect(host.querySelector('textarea')!.value).toBe('half written')
  vi.resetModules()
  expect((await import('./results')).useGuided.getState().current?.note).toBe('half written')
})

test('opening the sheet and answering leave a playing video alone; Pass goes on to the next check', async () => {
  const video = document.body.appendChild(document.createElement('video'))
  const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  const blur = vi.spyOn(video, 'blur')
  const either = CHECKS.find(c => c.where === 'either')!
  useGuided.getState().start(either.id)
  await render(<CheckButton />)
  await tap('Test in progress')
  expect(host.textContent).toContain(either.expect)
  await tap('Pass')
  expect(pause).not.toHaveBeenCalled()
  expect(blur).not.toHaveBeenCalled()
  expect(useGuided.getState().results[0]).toMatchObject({ checkId: either.id, outcome: 'pass' })
  expect(useGuided.getState().current?.checkId).not.toBe(either.id)
  video.remove()
})

test('Fail says it was reported, Stop testing ends it', async () => {
  useGuided.getState().start(CHECKS[0].id)
  await render(<CheckButton />)
  await tap('Test in progress')
  await tap('Fail')
  expect(host.textContent).toContain('Reported.')
  await tap('Next check')
  await tap('Stop testing')
  expect(useGuided.getState().current).toBeNull()
})

test('a check for the other place says where to open it, and hostile text is shown as text', async () => {
  const note = '<img src=x onerror="window.pwned=1">'
  const { id, revision } = CHECKS.find(c => c.id === 'locked-video-sound')!
  vi.mocked(checksApi.list).mockResolvedValue([{ ...result(id, 'fail', { note, revision }), serverId: 's1' }])
  await render(<GuidedChecks />)
  expect(host.textContent).toContain('open this page in the Home Screen app.')
  expect(host.textContent).toContain(note)
  expect(host.textContent).toContain('Reported')
  expect(host.querySelector('img')).toBeNull()
})
