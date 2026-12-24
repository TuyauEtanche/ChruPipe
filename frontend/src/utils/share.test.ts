import { afterEach, describe, expect, it, vi } from 'vitest'
import { shareUrl, shareVideo } from './share'

vi.mock('./copyText', () => ({ copyText: vi.fn(async () => true) }))
import { copyText } from './copyText'

const video = { id: 'abc', title: 'T', url: 'https://example.org/v', service: 'youtube' }

afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks() })

describe('shareVideo', () => {
  it("shares the original page, not this app's address", () => {
    expect(shareUrl(video)).toBe('https://www.youtube.com/watch?v=abc')
    expect(shareUrl({ ...video, service: 'soundcloud' })).toBe(video.url)
  })

  it('uses the share sheet, called straight away', async () => {
    const share = vi.fn(async () => {})
    vi.stubGlobal('navigator', { share })
    const result = shareVideo(video)
    expect(share).toHaveBeenCalledWith({ title: 'T', url: 'https://www.youtube.com/watch?v=abc' })
    expect(await result).toBe('shared')
  })

  it('treats closing the sheet as nothing to do', async () => {
    vi.stubGlobal('navigator', { share: async () => { throw Object.assign(new Error('closed'), { name: 'AbortError' }) } })
    expect(await shareVideo(video)).toBe('cancelled')
    expect(copyText).not.toHaveBeenCalled()
  })

  it('copies the link where there is no share sheet', async () => {
    vi.stubGlobal('navigator', {})
    expect(await shareVideo(video)).toBe('copied')
    expect(copyText).toHaveBeenCalledWith('https://www.youtube.com/watch?v=abc')
  })
})
