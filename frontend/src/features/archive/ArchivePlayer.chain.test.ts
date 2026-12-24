import { describe, expect, it } from 'vitest'
import { chainResumeEntry } from './ArchivePlayer'
import { resumePosition } from '../../hooks/useWatchProgress'
import type { HistoryModel } from '../../types'
import type { ArchiveChainPart } from './types'

const chain: ArchiveChainPart[] = [
  { key: 'dec/1_a_100_000.mp4', offsetSec: 0, durationSec: 3600 },
  { key: 'dec/1_a_100_001.mp4', offsetSec: 3600, durationSec: 1800 },
  { key: 'dec/1_b_6000_000.mp4', offsetSec: 5400, durationSec: 600 },
]
const row = (key: string, watchedSeconds: number) => ({ videoId: `fake:${key}`, watchedSeconds }) as HistoryModel

describe('chainResumeEntry (stitched archive entries)', () => {
  it('a position saved on a later file, from before the files were stitched, lands at that file\'s offset', () => {
    const entry = chainResumeEntry([row(chain[1].key, 120)], 'fake', chain[0].key, chain)
    expect(entry?.watchedSeconds).toBe(3600 + 120)
    expect(resumePosition(entry, 6000)).toBe(3720)
  })

  it('the furthest saved position wins, the entry\'s own row counts as a position in the first file', () => {
    expect(chainResumeEntry([row(chain[0].key, 900), row(chain[2].key, 50)], 'fake', chain[0].key, chain)?.watchedSeconds).toBe(5450)
    expect(chainResumeEntry([row(chain[0].key, 900)], 'fake', chain[0].key, chain)?.watchedSeconds).toBe(900)
  })

  it('a position saved on the combined timeline (past the first file) is kept as it is', () => {
    expect(chainResumeEntry([row(chain[0].key, 4000)], 'fake', chain[0].key, chain)?.watchedSeconds).toBe(4000)
  })

  it('ignores short or missing positions and plain files', () => {
    expect(chainResumeEntry([row(chain[1].key, 5)], 'fake', chain[0].key, chain)).toBeUndefined()
    expect(chainResumeEntry([row(chain[0].key, 700)], 'fake', chain[0].key, null)?.watchedSeconds).toBe(700)
    expect(chainResumeEntry([], 'fake', chain[0].key, chain)).toBeUndefined()
  })
})
