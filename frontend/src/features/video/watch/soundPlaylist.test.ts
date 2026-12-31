import { describe, expect, it } from 'vitest'
import { pickSoundPlaylist } from './soundPlaylist'

const MASTER = 'https://manifest.example/api/master.m3u8'
const sound = (group: string, lang: string, kind: string, uri: string, isDefault = 'NO') =>
  `#EXT-X-MEDIA:URI="${uri}",TYPE=AUDIO,GROUP-ID="${group}",LANGUAGE="${lang}",NAME="${lang}, ${kind}",DEFAULT=${isDefault},AUTOSELECT=YES`
const variant = (bandwidth: number, group: string) =>
  `#EXT-X-STREAM-INF:BANDWIDTH=${bandwidth},CODECS="avc1.4d401f,mp4a.40.2",RESOLUTION=1280x720,AUDIO="${group}"\nhttps://x/v.m3u8`

const playlist = [
  '#EXTM3U',
  sound('233', 'fr', 'original', 'https://x/low-fr'), sound('233', 'en', 'dubbed', 'https://x/low-en', 'YES'),
  sound('234', 'fr', 'original', 'https://x/high-fr'), sound('234', 'en', 'dubbed', 'https://x/high-en', 'YES'),
  variant(900000, '233'), variant(2000000, '234'),
].join('\n')

describe('the sound of a master playlist', () => {
  it('takes the better quality, in the preferred language, else the original', () => {
    expect(pickSoundPlaylist(playlist, MASTER, ['en'])).toBe('https://x/high-en')
    expect(pickSoundPlaylist(playlist, MASTER, ['de'])).toBe('https://x/high-fr')
    expect(pickSoundPlaylist(playlist, MASTER, [])).toBe('https://x/high-fr')
  })
  it('understands relative addresses and Windows line ends', () => {
    expect(pickSoundPlaylist(['#EXTM3U', sound('1', 'en', '', 'sound/1.m3u8')].join('\r\n'), MASTER, []))
      .toBe('https://manifest.example/api/sound/1.m3u8')
  })
  it('is null without a separate sound', () => {
    expect(pickSoundPlaylist(`#EXTM3U\n${variant(1, '1')}`, MASTER, [])).toBeNull()
    expect(pickSoundPlaylist('[]', MASTER, [])).toBeNull()
  })
})
