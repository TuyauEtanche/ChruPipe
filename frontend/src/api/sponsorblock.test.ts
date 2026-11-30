import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchSponsorSegments } from './sponsorblock'

afterEach(() => vi.unstubAllGlobals())

function answer(body: unknown, status = 200) {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status }))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('fetchSponsorSegments', () => {
  it('asks only for the chosen categories and converts the times', async () => {
    const fetchMock = answer([
      { segment: [10, 20.5], category: 'sponsor', actionType: 'skip', UUID: 'u1' },
      { segment: [30], category: 'intro', actionType: 'skip', UUID: 'broken' },
    ])
    const segments = await fetchSponsorSegments('abc', ['sponsor', 'selfpromo'])
    expect(segments).toEqual([{ startTime: 10, endTime: 20.5, category: 'sponsor', actionType: 'skip', UUID: 'u1' }])

    const url = new URL(fetchMock.mock.calls[0][0] as unknown as string)
    expect(url.searchParams.get('videoID')).toBe('abc')
    expect(JSON.parse(url.searchParams.get('categories')!)).toEqual(['sponsor', 'selfpromo'])
  })

  it('sends nothing without a video or categories', async () => {
    const fetchMock = answer([])
    expect(await fetchSponsorSegments('', ['sponsor'])).toEqual([])
    expect(await fetchSponsorSegments('abc', [])).toEqual([])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('never breaks playback when SponsorBlock has nothing or is down', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    answer('Not Found', 404)
    expect(await fetchSponsorSegments('abc', ['sponsor'])).toEqual([])
    answer('error', 500)
    expect(await fetchSponsorSegments('abc', ['sponsor'])).toEqual([])
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline') }))
    expect(await fetchSponsorSegments('abc', ['sponsor'])).toEqual([])
    warn.mockRestore()
  })
})
