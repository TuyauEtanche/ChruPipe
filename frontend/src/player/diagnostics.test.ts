import { describe, it, expect, beforeEach } from 'vitest'
import { clearMusicLog, musicLog, musicLogEntries, musicLogText } from './diagnostics'

describe('music diagnostics log', () => {
  beforeEach(() => clearMusicLog())

  it('records events with details and keeps only the newest 300', () => {
    musicLog('seek', { to: 12.345, hidden: true })
    musicLog('pagehide')
    const [first, second] = musicLogEntries()
    expect(first[1]).toBe('seek')
    expect(first[2]).toBe('to=12.3 hidden=true')
    expect(second).toHaveLength(2)
    for (let i = 0; i < 400; i++) musicLog('tick')
    expect(musicLogEntries()).toHaveLength(300)
  })

  it('the copied text starts with the version and the browser', () => {
    musicLog('play')
    const text = musicLogText()
    expect(text.split('\n')[0]).toMatch(/^StaveCast /)
    expect(text).toContain('play')
  })
})
