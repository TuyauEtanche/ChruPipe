import { describe, expect, it } from 'vitest'
import { SONGS_FOR_EVERYONE } from './downloadAccess'
import profileSheets from '../../pages/admin/ProfileSheets.tsx?raw'

describe('download settings say they are about videos', () => {
  it('explains songs are for everyone and not counted', () => {
    expect(SONGS_FOR_EVERYONE).toMatch(/Only for videos/)
    expect(SONGS_FOR_EVERYONE).toMatch(/Every profile can download songs/)
  })

  it('labels the switch and the limit as video ones, for new and existing profiles', () => {
    expect(profileSheets.match(/Can download videos/g)).toHaveLength(3)
    expect(profileSheets).not.toMatch(/Can download\s*\n\s*<\/label>/)
    expect(profileSheets).toMatch(/Video download limit in GB/)
    expect(profileSheets).toMatch(/Video download limit for \$\{user\.username\} in GB/)
    // The explanation shows under both
    expect(profileSheets.match(/\{SONGS_FOR_EVERYONE\}/g)).toHaveLength(2)
  })
})
