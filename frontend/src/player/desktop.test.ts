import { describe, expect, it } from 'vitest'
import { clampVolume, nextPanel } from './desktop'

describe('player bar', () => {
  it('pressing Queue again closes the panel; another view switches to it', () => {
    expect(nextPanel('playing', 'queue')).toBe('queue')
    expect(nextPanel('queue', 'queue')).toBe('hidden')
    expect(nextPanel('hidden', 'playing')).toBe('playing')
    expect(nextPanel('queue', 'hidden')).toBe('hidden')
  })
  it('keeps the volume between silent and full', () => {
    expect(clampVolume(0.4)).toBe(0.4)
    expect(clampVolume(-1)).toBe(0)
    expect(clampVolume(3)).toBe(1)
    expect(clampVolume(NaN)).toBe(1)
  })
})

describe('clicking the cover in the player bar', () => {
  it('shows the song in the panel on wide screens, full screen otherwise', async () => {
    const { coverClickOpens } = await import('./desktop')
    expect(coverClickOpens(true)).toBe('panel')
    expect(coverClickOpens(false)).toBe('fullScreen')
  })
})
