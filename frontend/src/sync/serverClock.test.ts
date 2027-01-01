// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createServerClock } from './serverClock'

describe('serverClock', () => {
  it('takes the offset from the middle of the trip, and trusts the fastest of the last 10', () => {
    const clock = createServerClock(() => 0)
    expect(clock.known()).toBe(false)
    // Server 5000 ms ahead. Slow one way only: 400 ms off
    clock.add(0, 5_900, 1_000)
    expect(clock.offset()).toBe(5_400)
    clock.add(2_000, 7_050, 2_100)
    expect(clock.offset()).toBe(5_000)
    clock.add(3_000, 8_700, 4_000)
    expect(clock.offset()).toBe(5_000)
    // Ten slower ones push the fast one out
    for (let i = 0; i < 10; i++) clock.add(i * 10_000, i * 10_000 + 6_300, i * 10_000 + 600)
    expect(clock.offset()).toBe(6_000)
    expect(clock.now()).toBe(6_000)
  })

  it('asks 5 times in a row, past failures', async () => {
    let time = 0
    const clock = createServerClock(() => time)
    let asked = 0
    await clock.measure(async () => {
      asked++
      if (asked === 1) throw new Error('offline')
      time += 100
      return { serverTime: time + 950 }
    })
    expect(asked).toBe(5)
    expect(clock.offset()).toBe(1_000)
  })

  it('starts over after the page was hidden', async () => {
    const clock = createServerClock(() => 0)
    const ask = vi.fn(async () => ({ serverTime: 2_000 }))
    const stop = clock.watchVisibility(ask)
    clock.add(0, 500, 0)
    const visibility = (state: string) => {
      vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state as DocumentVisibilityState)
      document.dispatchEvent(new Event('visibilitychange'))
    }
    visibility('hidden')
    expect(clock.known()).toBe(false)
    visibility('visible')
    await vi.waitFor(() => expect(ask).toHaveBeenCalledTimes(5))
    expect(clock.offset()).toBe(2_000)
    stop()
    visibility('hidden')
    expect(clock.known()).toBe(true)
    vi.restoreAllMocks()
  })
})
