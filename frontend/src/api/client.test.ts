import { describe, expect, it } from 'vitest'
import { apiErrorMessage, isUnreachable, videoUnavailableReason } from './client'

describe('apiErrorMessage', () => {
  it("shows the server's own message", () => {
    expect(apiErrorMessage({ response: { data: { error: 'Wrong name or password' } } })).toBe('Wrong name or password')
    expect(apiErrorMessage({ response: { data: 'URL not allowed' } })).toBe('URL not allowed')
  })

  it('falls back when there is nothing useful', () => {
    expect(apiErrorMessage({ response: { data: '' } }, "Couldn't sign in")).toBe("Couldn't sign in")
    expect(apiErrorMessage({ response: { data: { error: 42 } } })).toBe('Something went wrong')
    expect(apiErrorMessage(undefined)).toBe('Something went wrong')
  })

  it('never shows a proxy error page or a long body', () => {
    const html = '<html><head><title>502 Bad Gateway</title></head><body><center><h1>502 Bad Gateway</h1></center><hr><center>nginx</center></body></html>'
    expect(apiErrorMessage({ response: { status: 500, data: html } })).toBe('Something went wrong')
    expect(apiErrorMessage({ response: { status: 500, data: '  <!DOCTYPE html>' } }, 'Nope')).toBe('Nope')
    expect(apiErrorMessage({ response: { status: 400, data: 'x'.repeat(500) } }, 'Nope')).toBe('Nope')
    expect(apiErrorMessage({ response: { status: 400, data: { error: 'y'.repeat(500) } } }, 'Nope')).toBe('Nope')
  })

  it("says it can't reach StaveCast for network errors and 502, 503 and 504", () => {
    expect(apiErrorMessage(new Error('Network Error'))).toBe("Can't reach StaveCast right now.")
    expect(apiErrorMessage({ code: 'ERR_NETWORK' }, 'Nope')).toBe("Can't reach StaveCast right now.")
    for (const status of [502, 503, 504]) {
      expect(apiErrorMessage({ response: { status, data: '<html>nginx</html>' } }, 'Nope')).toBe("Can't reach StaveCast right now.")
    }
    expect(isUnreachable({ response: { status: 500 } })).toBe(false)
    expect(isUnreachable({ response: { status: 404, data: 'x' } })).toBe(false)
  })
})

describe('videoUnavailableReason', () => {
  it("gives the server's reason for a restricted video", () => {
    const message = "This video is only for members of its channel, so StaveCast can't play it."
    expect(videoUnavailableReason({ response: { status: 400, data: { error: 'video_unavailable', message } } })).toBe(message)
  })

  it('stays silent for every other failure', () => {
    expect(videoUnavailableReason({ response: { status: 400, data: { error: 'BAD_REQUEST', message: 'Failed to extract stream' } } })).toBeNull()
    expect(videoUnavailableReason({ response: { data: '<html></html>' } })).toBeNull()
    expect(videoUnavailableReason(new Error('Network Error'))).toBeNull()
    expect(videoUnavailableReason(null)).toBeNull()
  })
})
