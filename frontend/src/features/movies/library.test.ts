// @vitest-environment jsdom
import { describe, expect, it, beforeEach } from 'vitest'
import type { HistoryModel } from '../../types'
import { continueWatching, latestPerTitle } from './library'
import { forgetPlaces, savePlace, savedPlace } from './resume'

const entry = (videoId: string, watchedSeconds: number, duration = 1000) =>
  ({ videoId, watchedSeconds, duration }) as HistoryModel

describe('Continue watching', () => {
  it('keeps one entry per title, the newest, and drops what is finished', () => {
    const history = [
      entry('movies:series:s1:1:2', 990), entry('movies:series:s1:1:1', 500),
      entry('movies:movie:m1', 100), entry('dQw4w9WgXcQ', 100),
    ]
    expect(latestPerTitle(history).map(h => h.videoId)).toEqual(['movies:series:s1:1:2', 'movies:movie:m1'])
    expect(continueWatching(history).map(h => h.videoId)).toEqual(['movies:movie:m1'])
  })
})

describe('the place kept on this device', () => {
  beforeEach(() => localStorage.clear())

  it('is per profile, forgotten once watched to the end', () => {
    savePlace(1, 'movies:movie:m1', 300.7, 1000)
    expect(savedPlace(1, 'movies:movie:m1')).toBe(300)
    expect(savedPlace(2, 'movies:movie:m1')).toBeNull()
    savePlace(1, 'movies:movie:m1', 995, 1000)
    expect(savedPlace(1, 'movies:movie:m1')).toBeNull()
    savePlace(1, 'movies:movie:m1', 300, 1000)
    forgetPlaces(1)
    expect(savedPlace(1, 'movies:movie:m1')).toBeNull()
  })
})
