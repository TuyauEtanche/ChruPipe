// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import DevTests from './DevTests'
import { runsApi, type RunSummary } from './runsApi'
import { checksApi } from './results'

vi.hoisted(() => {
  vi.stubGlobal('__APP_VERSION__', '3.0.0')
  vi.stubGlobal('__GIT_SHA__', '')
  vi.stubGlobal('__APP_ENV__', 'dev')
})
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const auth = { user: { isAdmin: true } }
vi.mock('../../components/auth/AuthGate', () => ({ useAuth: () => auth }))

const HOSTILE = '<img src=x onerror="window.pwned=1">'
const summary = (id: string, version: string, counts: Record<string, number>): RunSummary =>
  ({ id, version, commit: 'abc', set: 'full', start: '2026-12-26T05:00:00Z', end: '2026-12-26T05:07:00Z', counts })
const tests = [
  { name: HOSTILE, project: 'p', status: 'failed', reason: HOSTILE, screenshot: 0 },
  { name: 'a passing test', project: 'p', status: 'passed', reason: '' },
  { name: 'a retried test', project: 'p', status: 'passed on retry', reason: 'slow' },
]

let root: Root
let host: HTMLDivElement

async function render() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  await act(async () => root.render(
    <QueryClientProvider client={client}><MemoryRouter><DevTests /></MemoryRouter></QueryClientProvider>))
  for (let i = 0; i < 5; i++) await act(() => new Promise(resolve => setTimeout(resolve)))
}

beforeEach(() => {
  auth.user.isAdmin = true
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ version: '3.0.0' }))))
  vi.spyOn(runsApi, 'list').mockResolvedValue([
    summary('new', '3.0.0', { failed: 1, passed: 1, 'passed on retry': 1 }),
    summary('old', '2.9.0', { passed: 3 }),
  ])
  vi.spyOn(runsApi, 'get').mockResolvedValue({ id: 'new', result: { ...summary('new', '3.0.0', {}), tests } })
  vi.spyOn(checksApi, 'list').mockResolvedValue([])
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.restoreAllMocks()
})

test('the newest run in full, earlier ones in a line, and hostile text shown as text', async () => {
  await render()
  const text = host.textContent!
  expect(text).toContain('1 test failed.')
  expect(text).toContain('full run')
  expect(text).toContain('Failed (1)')
  expect(text).toContain('Passed on retry (1)')
  expect(text).toContain('2.9.0')
  expect(text).toContain('Everything passed.')
  expect(text).not.toContain('Not tested yet')
  // Folded away, under the iPhone checks
  const automatic = host.querySelector('details')!
  expect(automatic.open).toBe(false)
  expect(automatic.querySelector('summary')!.textContent).toBe('Automatic tests: nothing for you to do. 1 test failed.')
  expect(text.indexOf('iPhone checks')).toBeLessThan(text.indexOf('Automatic tests'))
  expect(text).toContain(HOSTILE)
  expect([...host.querySelectorAll('img')].map(img => img.getAttribute('src')))
    .toEqual(['/api/dev-tests/runs/new/screenshots/0'])
})

test('says so when the version Dev serves has no run yet', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ version: '3.1.0' }))))
  await render()
  expect(host.textContent).toContain('Not tested yet for this version (3.1.0)')
})

test.each([['fffffff', true], ['abc', false]])('the same version built from commit %s: untested %s', async (build, untested) => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ version: '3.0.0', build }))))
  await render()
  expect(host.textContent!.includes('Not tested yet')).toBe(untested)
})

test('a normal profile gets one line and nothing is asked of the server', async () => {
  auth.user.isAdmin = false
  await render()
  expect(host.textContent).toContain('Only an admin can see the test results.')
  expect(runsApi.list).not.toHaveBeenCalled()
})
