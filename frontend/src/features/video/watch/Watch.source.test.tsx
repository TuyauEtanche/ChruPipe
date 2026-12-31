// @vitest-environment jsdom
// What the watch page plays today: source, quality, fallbacks and subtitles (#108, step 9.1)
import {
  VIDEO_A, VIDEO_B, click, findButton, fire, goTo, hls, hlsEvent, hlsInstances, manifestParsed, open, playTo,
  proxied, server, setupWatchHarness, source, sourceOf, streamFor, text, unmount, video,
} from './watchHarness'
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Hls from 'hls.js'
import { useAppStore } from '../../../store/useAppStore'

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

  for (const [type, recovery, times] of [['network', 'startLoad', 1], ['media', 'recoverMediaError', 2]] as const) {
    it(`recovers from fatal ${type} errors, then falls back to a progressive stream`, async () => {
      await open()
      await manifestParsed()
      await playTo(33)
      const player = hls()

      for (let i = 1; i <= times; i++) {
        await hlsEvent('error', { fatal: true, type })
        expect(player[recovery]).toHaveBeenCalledTimes(i)
        expect(text()).not.toContain('Adaptive playback is unavailable')
      }

      await hlsEvent('error', { fatal: true, type })
      expect(player[recovery]).toHaveBeenCalledTimes(times)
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

describe('source set-up and fallbacks', () => {
  const notice = 'Adaptive playback is unavailable. Using a progressive stream.'
  const audio = () => source('https://media/audio-en', '128', { format: 'M4A', audioLanguage: 'en' })
  async function failTwice() {
    await hlsEvent('error', { fatal: true, type: 'network' })
    await hlsEvent('error', { fatal: true, type: 'network' })
  }

  it('falls back to a progressive stream where the browser cannot do HLS', async () => {
    const unsupported = vi.spyOn(Hls, 'isSupported').mockReturnValue(false)
    await open()
    expect(text()).toContain(notice)
    expect(sourceOf()).toBe(proxied(P720))
    unsupported.mockRestore()
  })

  it('gives another service\'s HLS straight to a browser that plays it itself', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('maybe')
    server.streams[VIDEO_A] = streamFor(VIDEO_A, { service: 'soundcloud', videoStreams: [] })
    await open()
    expect(sourceOf()).toBe(proxied(MASTER))
    expect(hlsInstances()).toHaveLength(0)
  })

  it('sends the addresses hls.js asks for through the proxy', async () => {
    await open()
    const opened = vi.fn()
    hls().options.xhrSetup({ open: opened }, 'https://media/segment.ts')
    expect(opened).toHaveBeenCalledWith('GET', proxied('https://media/segment.ts'), true)
  })

  it('picks the language from audio tracks that arrive after the manifest', async () => {
    useAppStore.setState({ audioLanguages: ['fr'] })
    await open()
    await manifestParsed()
    await hlsEvent('audioTracks', {
      audioTracks: [
        { id: 0, name: 'English', lang: 'en', default: true, autoselect: true },
        { id: 1, name: 'French', lang: 'fr', default: false, autoselect: true },
      ],
    })
    expect(hls().audioTrack).toBe(1)
  })

  it('falls back when the manifest has no usable picture height', async () => {
    await open()
    await manifestParsed([0])
    expect(text()).toContain(notice)
    expect(sourceOf()).toBe(proxied(P720))
  })

  it('plays the sound stream when Audio only is already on', async () => {
    server.streams[VIDEO_A] = streamFor(VIDEO_A, { audioStreams: [audio()] })
    useAppStore.setState({ backgroundAudioMode: true })
    await open()
    expect(sourceOf()).toBe(proxied('https://media/audio-en'))
    expect(hlsInstances()).toHaveLength(0)
  })

  it('falls back to a sound stream while Audio only is on', async () => {
    server.streams[VIDEO_A] = streamFor(VIDEO_A, { audioStreams: [audio()] })
    await open()
    await act(async () => useAppStore.setState({ backgroundAudioMode: true }))
    await failTwice()
    expect(sourceOf()).toBe(proxied('https://media/audio-en'))
  })

  // Today's behaviour: with nothing to fall back to, the "could not be played" message is cleared at once by the
  // reset that runs when the source changes, and only this is left
  it('says there is no playable stream when there is nothing to fall back to', async () => {
    server.streams[VIDEO_A] = streamFor(VIDEO_A, { videoStreams: [] })
    await open()
    await failTwice()
    expect(text()).toContain('No playable stream found')
    expect(text()).not.toContain('This video could not be played')
  })

  it('takes the fallback notice away with the next video', async () => {
    await open()
    await failTwice()
    expect(text()).toContain(notice)
    await goTo(`/watch/${VIDEO_B}`)
    expect(text()).not.toContain(notice)
  })

  it('stops at the end of a new source that is shorter than the kept position', async () => {
    noHls()
    await open()
    await playTo(150)
    await click('360p')
    await fire('loadedmetadata')
    expect(video().currentTime).toBe(100)
  })

  it('marks the chosen quality', async () => {
    useAppStore.setState({ preferredQuality: '360p' })
    await open()
    await manifestParsed([360, 720])
    expect(findButton('360p')!.classList).toContain('bg-red-600')
    expect(findButton('Auto')!.classList).not.toContain('bg-red-600')
    await click('720p')
    expect(findButton('720p')!.classList).toContain('bg-red-600')
  })

  it('remembers the volume and speed changed on the player', async () => {
    await open()
    video().volume = 0.3
    await fire('volumechange')
    video().playbackRate = 1.75
    await fire('ratechange')
    expect(useAppStore.getState()).toMatchObject({ volume: 0.3, playbackRate: 1.75 })
  })

  it('shows our subtitle track and disables the others', async () => {
    server.streams[VIDEO_A] = streamFor(VIDEO_A, {
      hlsUrl: undefined,
      subtitles: [{ url: 'https://subs/en', languageCode: 'en', languageName: 'English', isAutoGenerated: false }],
    })
    useAppStore.setState({ subtitlesEnabled: true })
    await open()
    const modes = () => [...(video().textTracks as unknown as Iterable<{ mode: string }>)].map(t => t.mode)
    expect(modes()).toEqual(['disabled', 'showing'])
  })
})

// YouTube refuses some plain sound files after their first megabyte, never the HLS version (#239)
describe('Audio only of a YouTube video', () => {
  const FILE = 'https://media/audio-en'
  const SOUND = 'https://media/sound/234.m3u8'
  const master = [
    '#EXTM3U',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="234",NAME="English",LANGUAGE="en",DEFAULT=YES,AUTOSELECT=YES,URI="' + SOUND + '"',
    '#EXT-X-STREAM-INF:BANDWIDTH=900,AUDIO="234"', 'https://media/720.m3u8',
  ].join('\n')
  let answer: () => Promise<Response>
  let asked: string[]

  beforeEach(() => {
    asked = []
    answer = async () => new Response(master)
    vi.stubGlobal('fetch', vi.fn(async (url: string) => { asked.push(url); return url === proxied(MASTER).split('&')[0] ? answer() : new Response('[]') }))
    server.streams[VIDEO_A] = streamFor(VIDEO_A, { audioStreams: [source(FILE, '128', { format: 'M4A', audioLanguage: 'en' })] })
  })
  afterEach(() => { vi.restoreAllMocks() })
  const inSafari = () => {
    vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('maybe')
    vi.spyOn(navigator, 'vendor', 'get').mockReturnValue('Apple Computer, Inc.')
  }
  const forSafari = `/api/hls?url=${encodeURIComponent(SOUND)}`

  it('iPhone: plays the sound\'s own playlist from the same position, and goes back to the video', async () => {
    inSafari()
    await open()
    await manifestParsed()
    await playTo(25)
    await click('Background audio only')
    expect(sourceOf()).toBe(forSafari)
    await fire('loadedmetadata')
    expect(video().currentTime).toBe(25)

    await playTo(80)
    await click('Background audio only')
    expect(hls().loadSource).toHaveBeenCalledWith(proxied(MASTER))
    await fire('loadedmetadata')
    expect(video().currentTime).toBe(80)
  })

  it('other browsers: plays it through hls.js, on the same element', async () => {
    await open()
    await manifestParsed()
    const before = video()
    await playTo(25)
    await click('Background audio only')
    expect(hls().loadSource).toHaveBeenCalledWith(proxied(SOUND))
    expect(video()).toBe(before)
    await manifestParsed([0])
    expect(video().paused).toBe(false)
    expect(text()).not.toContain('Adaptive playback is unavailable')
    await fire('loadedmetadata')
    expect(video().currentTime).toBe(25)
  })

  it('keeps the video going while the sound is looked up, and continues from where it got to', async () => {
    let found!: (r: Response) => void
    answer = () => new Promise(resolve => { found = resolve })
    await open()
    await manifestParsed()
    await playTo(25)
    const player = hls()
    await click('Background audio only')
    expect(hls()).toBe(player)
    expect(player.destroy).not.toHaveBeenCalled()
    await playTo(27)
    await act(async () => found(new Response(master)))
    expect(player.destroy).toHaveBeenCalled()
    await fire('loadedmetadata')
    expect(video().currentTime).toBe(27)
  })

  it('stays with the video when Audio only is turned off before the sound is found', async () => {
    let found!: (r: Response) => void
    answer = () => new Promise(resolve => { found = resolve })
    await open()
    await manifestParsed()
    await click('Background audio only')
    await click('Background audio only')
    await act(async () => found(new Response(master)))
    expect(hlsInstances().some(h => (h.loadSource.mock.calls[0] as string[])[0] === proxied(SOUND))).toBe(false)
  })

  it('starts with the sound when it was already on', async () => {
    inSafari()
    useAppStore.setState({ backgroundAudioMode: true })
    let found!: (r: Response) => void
    answer = () => new Promise(resolve => { found = resolve })
    await open()
    expect(text()).toContain('Loading audio')
    await act(async () => found(new Response(master)))
    expect(sourceOf()).toBe(forSafari)
    expect(hlsInstances()).toHaveLength(0)
  })

  it('plays the plain file when the playlist cannot be had', async () => {
    answer = async () => new Response('', { status: 502 })
    await open()
    await playTo(25)
    await click('Background audio only')
    expect(sourceOf()).toBe(proxied(FILE))
    await fire('loadedmetadata')
    expect(video().currentTime).toBe(25)
  })

  it('iPhone: falls back to the plain file when the playlist does not play, keeping the position', async () => {
    inSafari()
    await open()
    await playTo(25)
    await click('Background audio only')
    await fire('error') // before it loaded anything
    expect(sourceOf()).toBe(proxied(FILE))
    await fire('loadedmetadata')
    expect(video().currentTime).toBe(25)
  })
})

describe('a picture that cannot be decoded (#271)', () => {
  const broken = () => hlsEvent('error', { fatal: true, type: 'media' })
  /** Playback moves on by [seconds], a second at a time */
  const playOn = async (seconds: number) => {
    const from = video().currentTime
    for (let i = 0; i <= seconds; i++) await playTo(from + i)
  }
  /** Watching the chosen 720p, at 17 s */
  const at720 = async (heights = [360, 720]) => {
    useAppStore.setState({ preferredQuality: '720p' })
    await open()
    await manifestParsed(heights)
    await playTo(17)
  }

  it('tries the next lower quality the second time, and comes back after 10 s of playing', async () => {
    await at720()
    await broken()
    expect(hls().loadLevel).toBe(0) // untouched by the first rebuild
    hls().loadLevel = 1
    await broken()
    expect(hls().loadLevel).toBe(0)
    expect(hls().recoverMediaError).toHaveBeenCalledTimes(2)
    expect(text()).not.toContain('unavailable')
    expect(findButton('720p')).toBeTruthy()

    await playOn(9)
    expect(hls().nextLevel).toBe(1) // set when the quality was applied
    hls().nextLevel = -5
    await playOn(2)
    expect(hls().nextLevel).toBe(1)
  })

  it('goes up when there is nothing lower, then gives up', async () => {
    useAppStore.setState({ preferredQuality: '360p' })
    await open()
    await manifestParsed([360, 720])
    await playTo(17)
    await broken()
    await broken()
    expect(hls().loadLevel).toBe(1)
    const player = hls()
    await broken()
    expect(player.destroy).toHaveBeenCalled()
  })

  it('keeps a quality picked by hand meanwhile', async () => {
    await at720([360, 480, 720])
    await broken()
    await broken()
    await click('480p')
    hls().nextLevel = -5
    await playOn(12)
    expect(hls().nextLevel).toBe(-5)
  })

  it('counts again after 10 s of moving playback, not after 10 s paused', async () => {
    await at720()
    await broken()
    await broken()
    await playOn(11)
    await broken()
    expect(hls().recoverMediaError).toHaveBeenCalledTimes(3)
    expect(text()).not.toContain('unavailable')

    await act(async () => video().pause())
    await playOn(20)
    await broken()
    const player = hls()
    await broken()
    expect(player.destroy).toHaveBeenCalled()
  })

  it('without a file with a picture, plays the sound, says so, and Try again brings the picture back', async () => {
    server.streams[VIDEO_A] = streamFor(VIDEO_A, {
      videoStreams: [source(P720, '720p', { isVideoOnly: true })],
      audioStreams: [source('https://media/audio', '128', { format: 'M4A' })],
      hlsUrl: MASTER,
    })
    vi.stubGlobal('fetch', vi.fn(async () => new Response(
      '#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="234",NAME="Default",URI="audio.m3u8"\n'
      + '#EXT-X-STREAM-INF:BANDWIDTH=1000,AUDIO="234"\nvideo.m3u8\n')))
    await at720()
    const first = hls()
    for (let i = 0; i < 3; i++) await broken()
    expect(first.destroy).toHaveBeenCalled()
    expect(text()).toContain("The picture can't be played right now. Only the sound is playing.")
    expect(text()).not.toContain('Using a progressive stream')
    expect(hls().loadSource).toHaveBeenCalledWith(proxied(`https://media/${VIDEO_A}/audio.m3u8`))

    await click('Try again')
    await manifestParsed()
    expect(text()).not.toContain("The picture can't be played")
    expect(hls().loadSource).toHaveBeenCalledWith(proxied(MASTER))
    await fire('loadedmetadata')
    expect(video().currentTime).toBe(17)
  })
})
