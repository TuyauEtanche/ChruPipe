import { describe, expect, it } from 'vitest'
import { audioPlaylistUrl, wantsAudioPlaylist } from './audioPlaylist'

const file = 'https://rr1---sn-x.googlevideo.com/videoplayback?mime=audio%2Fmp4&dur=10.5&sig=a%3D%3D'
const proxied = (url: string) => `/api/proxy?url=${encodeURIComponent(url)}`

describe('audio playlists for Safari', () => {
  it("point at the same file, for YouTube's MP4 audio only", () => {
    const url = audioPlaylistUrl(proxied(file))!
    expect(url.startsWith('/api/audio.m3u8?url=')).toBe(true)
    expect(new URLSearchParams(url.split('?')[1]).get('url')).toBe(file)
    expect(audioPlaylistUrl(proxied(file.replace('audio%2Fmp4', 'audio%2Fwebm')))).toBeNull()
    expect(audioPlaylistUrl(proxied('https://cdn.example.org/a.mp3'))).toBeNull()
    expect(audioPlaylistUrl(proxied('https://googlevideo.com.example.org/x?mime=audio%2Fmp4'))).toBeNull()
    expect(audioPlaylistUrl('blob:saved')).toBeNull()
    expect(audioPlaylistUrl(proxied('nonsense'))).toBeNull()
  })

  it('are for Apple browsers that play HLS', () => {
    const plays = { canPlayType: () => 'maybe' as const }
    expect(wantsAudioPlaylist(plays, { vendor: 'Apple Computer, Inc.' })).toBe(true)
    expect(wantsAudioPlaylist(plays, { vendor: 'Google Inc.' })).toBe(false) // newer Chrome says it plays HLS too
    expect(wantsAudioPlaylist(plays, { vendor: '' })).toBe(false)
    expect(wantsAudioPlaylist({ canPlayType: () => '' }, { vendor: 'Apple Computer, Inc.' })).toBe(false)
  })
})
