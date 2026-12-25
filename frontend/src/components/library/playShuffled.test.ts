import { beforeEach, describe, expect, it, vi } from 'vitest'

const played: { titles: string[]; start: number }[] = []
vi.mock('../../player/player', () => ({ playTracks: (t: { title: string }[], start = 0) => { played.push({ titles: t.map(x => x.title), start }) } }))
vi.mock('../../offline/SaveButtons', () => ({ SaveAllButton: () => null }))
vi.mock('../../player/useMusicStore', () => ({ useMusicStore: { getState: () => ({ shuffle: false }) } }))

import { playShuffled } from './ListHeader'

const t = (title: string) => ({ id: title, title, artist: 'a', duration: 1, thumbnailUrl: '' })

describe('header Shuffle', () => {
  beforeEach(() => { played.length = 0 })

  it('shuffles only the songs it is given (the displayed list)', () => {
    const shown = [t('B'), t('A'), t('C')]
    for (let i = 0; i < 20; i++) playShuffled(shown)
    for (const p of played) expect([...p.titles].sort()).toEqual(['A', 'B', 'C'])
    expect(played.every(p => p.start === 0)).toBe(true)
  })

  it('starts nothing for an empty list', () => {
    playShuffled([])
    expect(played).toEqual([])
  })
})
