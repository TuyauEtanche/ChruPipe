import { describe, it, expect } from 'vitest'
import { appTitle, IS_DEV_ENV } from './version'

describe('environment', () => {
  it('tests run as the production build (no APP_ENV)', () => {
    expect(IS_DEV_ENV).toBe(false)
  })

  it('marks the dev copy in the tab title', () => {
    expect(appTitle(true)).toBe('[DEV] StaveCast')
    expect(appTitle(false)).toBe('StaveCast')
  })
})
