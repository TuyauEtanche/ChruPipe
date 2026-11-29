import { describe, expect, it } from 'vitest'
import { isWatched } from './watched'

describe('isWatched', () => {
  it('is false without a History entry', () => {
    expect(isWatched(undefined, 600)).toBe(false)
  })
  it('needs 80% of the video', () => {
    expect(isWatched({ watchedSeconds: 470, duration: 600 })).toBe(false)
    expect(isWatched({ watchedSeconds: 480, duration: 600 })).toBe(true)
    expect(isWatched({ watchedSeconds: 600, duration: 600 })).toBe(true)
  })
  it("uses the card's length when History has none", () => {
    expect(isWatched({ watchedSeconds: 100, duration: 0 }, 600)).toBe(false)
    expect(isWatched({ watchedSeconds: 500, duration: 0 }, 600)).toBe(true)
  })
  it('counts any entry when no length is known', () => {
    expect(isWatched({ watchedSeconds: 0, duration: 0 }, 0)).toBe(true)
  })
})
