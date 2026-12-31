import { describe, expect, it } from 'vitest'
import { canGoBack } from './BackButton'

describe('Back on music pages', () => {
  it('goes back only when the app has an earlier page', () => {
    expect(canGoBack({ idx: 3, key: 'x' })).toBe(true)
    expect(canGoBack({ idx: 0, key: 'x' })).toBe(false)
    expect(canGoBack(null)).toBe(false)
    expect(canGoBack(undefined)).toBe(false)
    expect(canGoBack({ idx: '2' })).toBe(false)
  })
})
