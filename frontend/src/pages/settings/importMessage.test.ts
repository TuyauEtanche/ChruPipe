import { describe, expect, it } from 'vitest'
import { importMessage } from './importMessage'

const base = { subscriptions: { added: 2 }, playlists: { added: 1 } }

describe('importMessage', () => {
  it('keeps the short message for a backup without podcasts', () => {
    expect(importMessage({ ...base, podcasts: null })).toBe('Imported: 2 subs · 1 playlists')
  })

  it('counts the restored follows', () => {
    expect(importMessage({ ...base, podcasts: { followsAdded: 1 } })).toBe('Imported: 2 subs · 1 playlists · 1 podcast')
  })

  it('says to import again when something could not be restored yet', () => {
    expect(importMessage({ ...base, podcasts: { followsAdded: 3, skippedUnknownEpisode: 5 } }))
      .toBe('Imported: 2 subs · 1 playlists · 3 podcasts. Import the file again later to restore the rest.')
    expect(importMessage({ ...base, podcasts: { followsSkipped: 1 } })).toContain('again later')
  })
})
