// @vitest-environment jsdom
// What the watch page plays today: source, quality, fallbacks and subtitles (#108, step 9.1)
import {
  VIDEO_A, VIDEO_B, click, findButton, fire, goTo, hls, hlsEvent, hlsInstances, manifestParsed, open, playTo,
  proxied, server, setupWatchHarness, source, sourceOf, streamFor, text, unmount, video,
} from './watchHarness'
import { act } from 'react'
import { describe, expect, it } from 'vitest'
import { useAppStore } from '../store/useAppStore'

setupWatchHarness()

const MASTER = `https://media/${VIDEO_A}/master.m3u8`
const P360 = `https://media/${VIDEO_A}/360`
const P720 = `https://media/${VIDEO_A}/720`
const noHls = () => { server.streams[VIDEO_A] = streamFor(VIDEO_A, { hlsUrl: undefined }) }

describe('source and quality', () => {
  it('plays YouTube HLS through the proxy and offers Auto plus each height', async () => {
    useAppStore.setState({ preferredQuality: 'auto' })
    await open()
    expect(hls().loadSource).toHaveBeenCalledWith(proxied(MASTER))
    expect(hls().attachMedia).toHaveBeenCalledWith(video())
    expect(sourceOf()).toBeNull()

    await manifestParsed([360, 720])
    expect(['Auto', '360p', '720p'].every(findButton)).toBe(true)

    await click('360p')
    expect(hls().currentLevel).toBe(0)
    expect(useAppStore.getState().preferredQuality).toBe('360p')

    await click('Auto')
    expect(hls().currentLevel).toBe(-1)
    expect(useAppStore.getState().preferredQuality).toBe('auto')
  })

  it('without HLS starts at the preferred quality and keeps the position when it changes', async () => {
    noHls()
    await open()
    expect(sourceOf()).toBe(proxied(P720))
    expect(hlsInstances()).toHaveLength(0)

    await fire('loadedmetadata')
    await playTo(42)
    await click('360p')
    expect(sourceOf()).toBe(proxied(P360))
    await fire('loadedmetadata')
    expect(video().currentTime).toBe(42)
  })

  it('applies the saved quality once the manifest arrives, and starts playing', async () => {
    useAppStore.setState({ preferredQuality: '360p' })
    await open()
    expect(video().paused).toBe(true)
    await manifestParsed([360, 720])
    expect(hls().currentLevel).toBe(0)
    expect(video().paused).toBe(false)
  })

  it('goes back through the proxy when another quality is chosen after the direct retry', async () => {
    noHls()
    await open()
    await fire('error')
    expect(sourceOf()).toBe(P720)
    await click('360p')
    expect(sourceOf()).toBe(proxied(P360))
  })

  for (const [type, recovery] of [['network', 'startLoad'], ['media', 'recoverMediaError']] as const) {
    it(`recovers from one fatal ${type} error, then falls back to a progressive stream`, async () => {
      await open()
      await manifestParsed()
      await playTo(33)
      const player = hls()

      await hlsEvent('error', { fatal: true, type })
      expect(player[recovery]).toHaveBeenCalledTimes(1)
      expect(text()).not.toContain('Adaptive playback is unavailable')

      await hlsEvent('error', { fatal: true, type })
      expect(player[recovery]).toHaveBeenCalledTimes(1)
      expect(player.destroy).toHaveBeenCalled()
      expect(text()).toContain('Adaptive playback is unavailable. Using a progressive stream.')
      expect(sourceOf()).toBe(proxied(P720))
      await fire('loadedmetadata')
      expect(video().currentTime).toBe(33)
    })
  }

  it('retries a failing proxied link directly, then says it cannot play it', async () => {
    noHls()
    await open()
    await fire('error')
    expect(sourceOf()).toBe(P720)
    expect(text()).not.toContain('This video could not be played')
    await fire('error')
    expect(text()).toContain('This video could not be played')
  })

  it('switches to audio only and back, at the same position and in the language that was playing', async () => {
    server.streams[VIDEO_A] = streamFor(VIDEO_A, {
      audioStreams: [
        source('https://media/audio-en', '128', { format: 'M4A', audioLanguage: 'en' }),
        source('https://media/audio-fr', '128', { format: 'M4A', audioLanguage: 'fr' }),
      ],
    })
    useAppStore.setState({ audioLanguages: ['fr'] })
    await open()
    hls().audioTracks = [
      { id: 0, name: 'English', lang: 'en', default: true, autoselect: true },
      { id: 1, name: 'French', lang: 'fr', default: false, autoselect: true },
    ]
    await manifestParsed()
    expect(hls().audioTrack).toBe(1)
    // The setting changes while French is still playing: audio only follows what is playing
    await act(() => useAppStore.setState({ audioLanguages: ['en'] }))
    await playTo(25)

    await click('Background audio only')
    expect(sourceOf()).toBe(proxied('https://media/audio-fr'))
    await fire('loadedmetadata')
    expect(video().currentTime).toBe(25)
    expect(findButton('360p')).toBeUndefined()

    await playTo(31)
    const before = hlsInstances().length
    await click('Background audio only')
    expect(hlsInstances()).toHaveLength(before + 1)
    expect(hls().loadSource).toHaveBeenCalledWith(proxied(MASTER))
    await fire('loadedmetadata')
    expect(video().currentTime).toBe(31)
  })

  it('destroys the HLS player when the video changes and when leaving', async () => {
    await open()
    const first = hls()
    await goTo(`/watch/${VIDEO_B}`)
    expect(first.destroy).toHaveBeenCalled()
    const second = hls()
    expect(second).not.toBe(first)
    await unmount()
    expect(second.destroy).toHaveBeenCalled()
  })
})

describe('subtitles', () => {
  const track = () => video().querySelector('track')

  it('keeps a quality chosen by hand when subtitles are turned on or off', async () => {
    server.streams[VIDEO_A] = streamFor(VIDEO_A, {
      hlsUrl: undefined,
      subtitles: [{ url: 'https://subs/en', languageCode: 'en', languageName: 'English', isAutoGenerated: false }],
    })
    await open()
    await click('360p')
    await click('Turn subtitles on')
    expect(sourceOf()).toBe(proxied(P360))
    await click('Turn subtitles off')
    expect(sourceOf()).toBe(proxied(P360))
  })

  it('uses the preferred language and turns on and off without reloading the video', async () => {
    noHls()
    server.streams[VIDEO_A] = streamFor(VIDEO_A, {
      hlsUrl: undefined,
      subtitles: [
        { url: 'https://subs/en', languageCode: 'en', languageName: 'English', isAutoGenerated: false },
        { url: 'https://subs/fr', languageCode: 'fr', languageName: 'French', isAutoGenerated: false },
      ],
    })
    useAppStore.setState({ subtitlesEnabled: true, subtitleLanguages: ['fr'] })
    await open()
    const element = video()
    const src = sourceOf()
    expect(track()?.getAttribute('srclang')).toBe('fr')
    expect(track()?.getAttribute('src')).toBe(`/api/subtitles?url=${encodeURIComponent('https://subs/fr')}`)

    await click('Turn subtitles off')
    expect(track()).toBeNull()
    await click('Turn subtitles on')
    expect(track()?.getAttribute('srclang')).toBe('fr')
    expect(video()).toBe(element)
    expect(sourceOf()).toBe(src)
  })
})
