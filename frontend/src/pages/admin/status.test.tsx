import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { Status } from './StatusPage'
import type { ServerStatus } from './status'

const quiet: ServerStatus = {
  state: 'fine', reason: null, playingOthers: 0, preparing: 0, saving: 0,
  processorPercent: 12, memoryUsedPercent: 41, diskWaitPercent: 1, diskUsedPercent: 58,
}
const page = (patch: Partial<ServerStatus> = {}) => renderToStaticMarkup(<Status status={{ ...quiet, ...patch }} />)

describe('server status page', () => {
  it('says a quiet server is a good moment to restart', () => {
    const html = page()
    expect(html).toContain('Running fine')
    expect(html).toContain('Nobody else is playing anything')
    expect(html).toContain('A good moment to restart or update.')
    expect(html).not.toContain('busiest')
  })

  it('counts the others who are playing, without names', () => {
    expect(page({ playingOthers: 1 })).toContain('1 other person is playing something')
    expect(page({ playingOthers: 2 })).toContain('2 other people are playing something')
    expect(page({ playingOthers: 2 })).toContain('A restart would interrupt them.')
  })

  it('says a podcast listener can be missed whenever nobody else is counted', () => {
    const missed = 'Someone streaming a podcast can be missed.'
    expect(page()).toContain(missed)
    expect(page({ saving: 1 })).toContain(missed)
    expect(page({ playingOthers: 1 })).not.toContain(missed)
  })

  it('does not call it a good moment while work is going on', () => {
    expect(page({ saving: 1 })).toContain('A restart would interrupt the work below.')
  })

  it('names what it is struggling with and marks that bar', () => {
    const html = page({ state: 'struggling', reason: 'disk', diskWaitPercent: 46 })
    expect(html).toContain('Struggling')
    expect(html).toContain('The disk can&#x27;t keep up.')
    expect(html).toContain('46% of the time')
    expect(html.match(/This is what slows things down\./g)).toHaveLength(1)
  })

  it('shows a number that could not be read as not available, never as fine', () => {
    const html = page({ state: 'unknown', diskWaitPercent: null })
    expect(html).toContain('Not available')
    expect(html).toContain('Can&#x27;t tell')
    expect(html).not.toContain('Running fine')
  })
})
