import { describe, expect, it } from 'vitest'
import { apiErrorMessage } from './client'

describe('apiErrorMessage', () => {
  it("shows the server's own message", () => {
    expect(apiErrorMessage({ response: { data: { error: 'Wrong name or password' } } })).toBe('Wrong name or password')
    expect(apiErrorMessage({ response: { data: 'URL not allowed' } })).toBe('URL not allowed')
  })

  it('falls back when there is nothing useful', () => {
    expect(apiErrorMessage(new Error('Network Error'))).toBe('Something went wrong')
    expect(apiErrorMessage({ response: { data: '' } }, "Couldn't sign in")).toBe("Couldn't sign in")
    expect(apiErrorMessage({ response: { data: { error: 42 } } })).toBe('Something went wrong')
    expect(apiErrorMessage(undefined)).toBe('Something went wrong')
  })
})
