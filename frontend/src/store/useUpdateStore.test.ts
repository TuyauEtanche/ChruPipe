import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useUpdateStore } from './useUpdateStore'
import { APP_VERSION, GIT_SHA } from '../version'

const initial = useUpdateStore.getState()

/** What the server's /version.json says (a different build = an update) */
function serverHas(body: unknown, status = 200) {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status }))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
const sameBuild = { version: APP_VERSION, build: GIT_SHA }
const newBuild = { version: '99.0.0', build: 'fffffff' }

beforeEach(() => {
  useUpdateStore.setState(initial, true)
  vi.useFakeTimers()
  vi.setSystemTime(1_000_000)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('background checks', () => {
  it('stay quiet when nothing changed', async () => {
    serverHas(sameBuild)
    await useUpdateStore.getState().check()
    expect(useUpdateStore.getState().available).toBeNull()
    expect(useUpdateStore.getState().result).toBeNull() // the green check is only for checks you start
  })

  it('announce a new build', async () => {
    serverHas(newBuild)
    await useUpdateStore.getState().check()
    expect(useUpdateStore.getState().available).toEqual(newBuild)
    expect(useUpdateStore.getState().result).toBe('available')
  })

  it('ignore network errors and odd answers', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline') }))
    await useUpdateStore.getState().check()
    serverHas('<!doctype html>')
    await useUpdateStore.getState().check()
    serverHas({}, 502)
    await useUpdateStore.getState().check()
    expect(useUpdateStore.getState().available).toBeNull()
    expect(useUpdateStore.getState().result).toBeNull()
  })

  it('bring a dismissed banner back only for an even newer build', async () => {
    serverHas(newBuild)
    await useUpdateStore.getState().check()
    useUpdateStore.getState().dismiss()
    await useUpdateStore.getState().check()
    expect(useUpdateStore.getState().dismissed).toBe(true)
    serverHas({ version: '99.0.1', build: 'eeeeeee' })
    await useUpdateStore.getState().check()
    expect(useUpdateStore.getState().dismissed).toBe(false)
  })

  it('never cache the answer', async () => {
    const fetchMock = serverHas(sameBuild)
    await useUpdateStore.getState().check()
    const [url, options] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toMatch(/^\/version\.json\?t=\d+$/)
    expect(options.cache).toBe('no-store')
  })
})

describe('checking from the version button', () => {
  it('reports up to date, then waits 15 seconds before checking again', async () => {
    const fetchMock = serverHas(sameBuild)
    await useUpdateStore.getState().checkNow()
    expect(useUpdateStore.getState().result).toBe('upToDate')
    expect(useUpdateStore.getState().checking).toBe(false)

    vi.setSystemTime(1_000_000 + 14_000)
    await useUpdateStore.getState().checkNow()
    expect(fetchMock).toHaveBeenCalledTimes(1)

    vi.setSystemTime(1_000_000 + 15_000)
    await useUpdateStore.getState().checkNow()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('reports a failed check', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline') }))
    await useUpdateStore.getState().checkNow()
    expect(useUpdateStore.getState().result).toBe('failed')
    serverHas({}, 502)
    vi.setSystemTime(1_000_000 + 20_000)
    await useUpdateStore.getState().checkNow()
    expect(useUpdateStore.getState().result).toBe('failed')
  })

  it('finds an update and shows the banner even if it was dismissed', async () => {
    serverHas(newBuild)
    useUpdateStore.setState({ dismissed: true })
    await useUpdateStore.getState().checkNow()
    expect(useUpdateStore.getState().result).toBe('available')
    expect(useUpdateStore.getState().dismissed).toBe(false)
  })
})
