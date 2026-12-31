import { describe, expect, it } from 'vitest'
import { chapterAt } from './chapters'

const chapters = [{ title: 'Intro', start: 0 }, { title: 'Main', start: 60 }, { title: 'Outro', start: 300 }]

describe('chapterAt', () => {
  it('finds the chapter playing at a time', () => {
    expect(chapterAt(chapters, 0)?.title).toBe('Intro')
    expect(chapterAt(chapters, 59.9)?.title).toBe('Intro')
    expect(chapterAt(chapters, 60)?.title).toBe('Main')
    expect(chapterAt(chapters, 9999)?.title).toBe('Outro')
  })
  it('is empty without chapters or before the first one', () => {
    expect(chapterAt([], 10)).toBeNull()
    expect(chapterAt(undefined, 10)).toBeNull()
    expect(chapterAt([{ title: 'Late', start: 30 }, { title: 'Later', start: 60 }], 10)).toBeNull()
  })
})
