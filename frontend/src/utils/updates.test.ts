import { describe, expect, it } from 'vitest'
import {
  isNewerDeploy, manualCheckWait, parseDeployedVersion, MANUAL_CHECK_COOLDOWN_MS,
} from './updates'

describe('parseDeployedVersion', () => {
  it('reads version and build', () => {
    expect(parseDeployedVersion({ version: '2.2.0', build: 'abc1234' })).toEqual({ version: '2.2.0', build: 'abc1234' })
  })
  it('accepts a missing build', () => {
    expect(parseDeployedVersion({ version: '2.2.0' })).toEqual({ version: '2.2.0', build: '' })
  })
  it('rejects junk such as the HTML fallback page', () => {
    expect(parseDeployedVersion('<!doctype html>')).toBeNull()
    expect(parseDeployedVersion(null)).toBeNull()
    expect(parseDeployedVersion({ build: 'abc' })).toBeNull()
    expect(parseDeployedVersion({ version: '' })).toBeNull()
  })
})

describe('isNewerDeploy', () => {
  const running = { version: '2.2.0', build: 'aaaaaaa' }
  it('is false when nothing changed or the check failed', () => {
    expect(isNewerDeploy(running, { ...running })).toBe(false)
    expect(isNewerDeploy(running, null)).toBe(false)
  })
  it('spots a new commit even without a version bump', () => {
    expect(isNewerDeploy(running, { version: '2.2.0', build: 'bbbbbbb' })).toBe(true)
  })
  it('falls back to the version when a build code is missing', () => {
    expect(isNewerDeploy({ version: '2.2.0', build: '' }, { version: '2.2.0', build: 'bbbbbbb' })).toBe(false)
    expect(isNewerDeploy({ version: '2.2.0', build: '' }, { version: '2.3.0', build: '' })).toBe(true)
  })
})

describe('manualCheckWait', () => {
  it('allows the first check', () => {
    expect(manualCheckWait(null, 1000)).toBe(0)
  })
  it('blocks repeat checks for 15 seconds', () => {
    expect(MANUAL_CHECK_COOLDOWN_MS).toBe(15_000)
    expect(manualCheckWait(10_000, 10_000)).toBe(15_000)
    expect(manualCheckWait(10_000, 20_000)).toBe(5_000)
    expect(manualCheckWait(10_000, 25_000)).toBe(0)
    expect(manualCheckWait(10_000, 99_000)).toBe(0)
  })
})
