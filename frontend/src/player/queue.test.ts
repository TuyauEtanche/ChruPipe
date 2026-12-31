import { describe, it, expect } from 'vitest'
import type { MusicTrack } from '../types'
import {
  nextIndex, previousIndex, insertAfter, removeAt, shuffleUpcoming,
  radioAdditions, addRecent, formatTrackTime, RECENT_LIMIT, songsToKeep,
} from './queue'

const t = (id: string): MusicTrack => ({ id, title: id, artist: 'A', duration: 100, thumbnailUrl: '' })
const ids = (q: MusicTrack[]) => q.map(x => x.id)

describe('music queue', () => {
  it('moves to the next song, stopping at the end unless repeating', () => {
    expect(nextIndex(3, 0, 'off', true)).toBe(1)
    expect(nextIndex(3, 2, 'off', true)).toBe(-1)
    expect(nextIndex(3, 2, 'all', true)).toBe(0)
    expect(nextIndex(0, -1, 'all', true)).toBe(-1)
  })

  it('repeat one replays when a song ends, but Next still moves on', () => {
    expect(nextIndex(3, 1, 'one', true)).toBe(1)
    expect(nextIndex(3, 1, 'one', false)).toBe(2)
  })

  it('goes back, wrapping around only with repeat', () => {
    expect(previousIndex(3, 2, 'off')).toBe(1)
    expect(previousIndex(3, 0, 'off')).toBe(-1)
    expect(previousIndex(3, 0, 'all')).toBe(2)
  })

  it('play next puts songs right after the playing one', () => {
    expect(ids(insertAfter([t('a'), t('b'), t('c')], 0, [t('x')]))).toEqual(['a', 'x', 'b', 'c'])
    expect(ids(insertAfter([], -1, [t('x')]))).toEqual(['x'])
  })

  it('removing a song keeps the playing one playing', () => {
    const q = [t('a'), t('b'), t('c')]
    expect(removeAt(q, 2, 0)).toEqual({ queue: [t('b'), t('c')], index: 1 })
    expect(removeAt(q, 0, 2)).toEqual({ queue: [t('a'), t('b')], index: 0 })
    // Removing the playing one: the next song takes its place
    expect(removeAt(q, 1, 1)).toEqual({ queue: [t('a'), t('c')], index: 1 })
    expect(removeAt([t('a')], 0, 0)).toEqual({ queue: [], index: -1 })
    expect(removeAt(q, 1, 9).queue).toBe(q)
  })

  it('shuffle only reorders the songs coming up', () => {
    const q = ['a', 'b', 'c', 'd', 'e'].map(t)
    const shuffled = shuffleUpcoming(q, 1, () => 0)
    expect(ids(shuffled).slice(0, 2)).toEqual(['a', 'b'])
    expect([...ids(shuffled)].sort()).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(ids(shuffled)).not.toEqual(ids(q))
  })

  it('radio skips songs already coming up and duplicates', () => {
    const q = [t('a'), t('b'), t('c')]
    expect(ids(radioAdditions(q, 1, [t('b'), t('c'), t('d'), t('d'), t('a')]))).toEqual(['d', 'a'])
  })

  it('recently played keeps each song once, newest first, up to the limit', () => {
    let recent: MusicTrack[] = []
    recent = addRecent(recent, t('a'))
    recent = addRecent(recent, t('b'))
    recent = addRecent(recent, t('a'))
    expect(ids(recent)).toEqual(['a', 'b'])
    for (let i = 0; i < 40; i++) recent = addRecent(recent, t(`s${i}`))
    expect(recent).toHaveLength(RECENT_LIMIT)
  })

  it('formats song times', () => {
    expect(formatTrackTime(0)).toBe('0:00')
    expect(formatTrackTime(185)).toBe('3:05')
    expect(formatTrackTime(3723)).toBe('1:02:03')
    expect(formatTrackTime(NaN)).toBe('0:00')
  })

  it('keeps the playing, next and previous songs downloaded, nothing else', () => {
    const q = ['a', 'b', 'c', 'd', 'e'].map(t)
    expect([...songsToKeep(q, 2, 'off', 'c')].sort()).toEqual(['b', 'c', 'd'])
    // The last song with repeat all: the next one is the first
    expect([...songsToKeep(q, 4, 'all', 'e')].sort()).toEqual(['a', 'd', 'e'])
    // A song still loading stays even if the queue moved on
    expect([...songsToKeep(q, 0, 'off', 'x')].sort()).toEqual(['a', 'b', 'x'])
    expect(songsToKeep([], -1, 'off', null).size).toBe(0)
  })
})
