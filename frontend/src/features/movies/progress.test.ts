import { describe, expect, it } from 'vitest'
import { clock, seenNote } from './progress'

describe('how far you are', () => {
  it('reads as a time and as what is left', () => {
    expect(clock(3312)).toBe('55:12')
    expect(clock(3729)).toBe('1:02:09')
    expect(seenNote({ watchedSeconds: 3000, duration: 5460 })).toBe('41 min left')
    expect(seenNote({ watchedSeconds: 995, duration: 1000 })).toBe('Watched')
    expect(seenNote({ watchedSeconds: 0, duration: 1000 })).toBe('')
    expect(seenNote(undefined)).toBe('')
  })
})
