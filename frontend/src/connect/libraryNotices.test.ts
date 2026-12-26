// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createLibraryNotices, LIBRARY_TOPICS, type LibraryTopic } from './libraryNotices'
import { onLibraryChange, publishLibraryChange } from './registry'
import type { LibraryVersions } from './types'

function setup() {
  let time = 1_000
  let visible = true
  let timers: { at: number; run: () => void }[] = []
  const published: LibraryTopic[] = []
  const notices = createLibraryNotices({
    deviceId: () => 'me',
    now: () => time,
    schedule: (run, ms) => {
      const timer = { at: time + ms, run }
      timers.push(timer)
      return () => { timers = timers.filter(t => t !== timer) }
    },
    isVisible: () => visible,
    publish: topic => published.push(topic),
  })
  const stop = notices.start()
  return {
    notices, published, stop,
    advance(ms: number) {
      const end = time + ms
      for (;;) {
        const due = timers.filter(t => t.at <= end).sort((a, b) => a.at - b.at)[0]
        if (!due) break
        timers = timers.filter(t => t !== due)
        time = due.at
        due.run()
      }
      time = end
    },
    setVisible(next: boolean) { visible = next; if (next) notices.shown() },
    take() { return published.splice(0) },
  }
}

const at = (numbers: Partial<Record<string, number | [number, string]>>, start = 1): LibraryVersions => ({
  start,
  topics: Object.fromEntries(Object.entries(numbers).map(([topic, value]) =>
    [topic, Array.isArray(value) ? { n: value[0], by: value[1] } : { n: value as number }])),
})

describe('libraryNotices', () => {
  it('only remembers the first snapshot, unless it came late', () => {
    const early = setup()
    early.notices.noticed(at({ history: 3 }))
    early.advance(5_000)
    expect(early.take()).toEqual([])

    const late = setup()
    late.advance(10_001)
    late.notices.noticed(at({ history: 3 }))
    late.advance(300)
    expect(late.take()).toEqual([...LIBRARY_TOPICS])
  })

  it('refreshes everything when the server started again', () => {
    const s = setup()
    s.notices.noticed(at({ history: 3 }))
    s.notices.noticed(at({}, 2))
    s.advance(300)
    expect(s.take()).toEqual([...LIBRARY_TOPICS])
  })

  it('refreshes for someone else, not for one change of its own, but does when it also missed one', () => {
    const s = setup()
    s.notices.noticed(at({}))
    s.notices.noticed(at({ watchlist: [1, 'me'] }))
    s.advance(5_000)
    expect(s.take()).toEqual([])
    s.notices.noticed(at({ watchlist: [3, 'me'] }))
    s.advance(5_000)
    expect(s.take()).toEqual(['watchlist'])
    s.notices.noticed(at({ watchlist: [4, 'phone'] }))
    s.advance(5_000)
    expect(s.take()).toEqual(['watchlist'])
  })

  it('makes one refresh of a burst, at most one every 2 s, without losing the last', () => {
    const s = setup()
    s.notices.noticed(at({}))
    s.notices.noticed(at({ history: 1 }))
    s.notices.noticed(at({ history: 2 }))
    s.advance(299)
    expect(s.take()).toEqual([])
    s.advance(1)
    expect(s.take()).toEqual(['history'])
    s.notices.noticed(at({ history: 3 }))
    s.advance(1_999)
    expect(s.take()).toEqual([])
    s.advance(1)
    expect(s.take()).toEqual(['history'])
  })

  it('waits while the page is hidden and refreshes once when it shows', () => {
    const s = setup()
    s.notices.noticed(at({}))
    s.setVisible(false)
    s.notices.noticed(at({ playlists: 1 }))
    s.notices.noticed(at({ playlists: 2 }))
    s.advance(60_000)
    expect(s.take()).toEqual([])
    s.setVisible(true)
    s.advance(300)
    expect(s.take()).toEqual(['playlists'])
  })

  it('does nothing for an older server or a topic it does not know', () => {
    const s = setup()
    s.notices.noticed(undefined)
    s.notices.noticed(at({}))
    s.notices.noticed(null)
    s.notices.noticed(at({ somethingNew: 1 }))
    s.advance(5_000)
    expect(s.take()).toEqual([])
  })

  it('a throwing refresh stops nobody, and undo removes it', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const run = vi.fn()
    const undoBad = onLibraryChange('history', () => { throw new Error('boom') })
    const undo = onLibraryChange('history', run)
    publishLibraryChange('history')
    expect(run).toHaveBeenCalledTimes(1)
    undo()
    undoBad()
    publishLibraryChange('history')
    expect(run).toHaveBeenCalledTimes(1)
    error.mockRestore()
  })
})
