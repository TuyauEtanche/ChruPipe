import { describe, expect, it } from 'vitest'
import { apiErrorMessage, isUnreachable } from './client'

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

  it("says it can't reach ChruPipe for network errors and 502, 503 and 504", () => {
    expect(apiErrorMessage(new Error('Network Error'))).toBe("Can't reach ChruPipe right now.")
    expect(apiErrorMessage({ code: 'ERR_NETWORK' }, 'Nope')).toBe("Can't reach ChruPipe right now.")
    for (const status of [502, 503, 504]) {
      expect(apiErrorMessage({ response: { status, data: '<html>nginx</html>' } }, 'Nope')).toBe("Can't reach ChruPipe right now.")
    }
    expect(isUnreachable({ response: { status: 500 } })).toBe(false)
    expect(isUnreachable({ response: { status: 404, data: 'x' } })).toBe(false)
  })
})
