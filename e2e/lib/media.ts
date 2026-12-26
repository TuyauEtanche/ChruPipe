/** Proof of playing: time moves. A button that changed state is not proof. */
import { expect, test, type Page } from '@playwright/test'

export interface Media {
  time: number
  duration: number
  width: number
  height: number
  video: boolean
}

type Playing = { __playing: () => HTMLMediaElement | undefined }

/** The element that is playing */
export function media(page: Page): Promise<Media | null> {
  return page.evaluate(() => {
    const playing = (window as unknown as Playing).__playing()
    return playing
      ? { time: playing.currentTime, duration: playing.duration, width: (playing as HTMLVideoElement).videoWidth ?? 0, height: (playing as HTMLVideoElement).videoHeight ?? 0, video: playing instanceof HTMLVideoElement }
      : null
  })
}

/** Waits until something is playing and its time has grown by 3 s within 20 s; returns where it is */
export async function expectPlaying(page: Page, what: { video?: boolean } = {}): Promise<Media> {
  let first: number | null = null
  let now: Media | null = null
  await expect.poll(async () => {
    now = await media(page)
    if (!now) return 'nothing is playing'
    if (what.video && !(now.video && now.width > 0)) return 'no picture'
    if (first === null || now.time < first) first = now.time
    return now.time - first >= 3 ? 'playing' : 'time is not moving'
  }, { timeout: 40_000, intervals: [500] }).toBe('playing')
  return now!
}

/**
 * Something is really heard. Time that moves is not enough: a track can be missing or silent, and the
 * player muted. So the element must be playing, not muted, and its sound track must carry a signal.
 */
export async function expectSound(page: Page) {
  await expectPlaying(page)
  const heard = await page.evaluate(async () => {
    const wait = (ms: number) => new Promise(r => setTimeout(r, ms))
    const element = (window as unknown as Playing).__playing() as
      (HTMLMediaElement & { captureStream(): MediaStream; webkitAudioDecodedByteCount?: number }) | undefined
    if (!element) return { problem: 'nothing is playing' }
    if (element.muted) return { problem: 'the player is muted' }
    if (element.volume <= 0) return { problem: 'the volume is 0' }
    let stream: MediaStream
    try {
      stream = element.captureStream()
    } catch {
      // Media from another site can't be captured; decoded bytes are the next best sign
      const before = element.webkitAudioDecodedByteCount ?? 0
      await wait(3000)
      return (element.webkitAudioDecodedByteCount ?? 0) > before
        ? { note: 'sound level not measured' }
        : { problem: 'no sound was decoded' }
    }
    const context = new AudioContext()
    try {
      await context.resume()
      let analyser: AnalyserNode | null = null
      const samples = new Float32Array(2048)
      let loudest = 0
      for (const end = Date.now() + 15_000; Date.now() < end; await wait(100)) {
        if (!analyser) {
          if (!stream.getAudioTracks().length) continue
          // Read only: never connected to the speakers
          analyser = context.createAnalyser()
          analyser.fftSize = samples.length
          context.createMediaStreamSource(stream).connect(analyser)
        }
        analyser.getFloatTimeDomainData(samples)
        for (const sample of samples) loudest = Math.max(loudest, Math.abs(sample))
        if (loudest > 0.005) return {}
      }
      return { problem: analyser ? `the sound track is silent (loudest sample ${loudest})` : 'there is no sound track' }
    } finally {
      await context.close()
    }
  })
  expect(heard.problem ?? '', 'no sound').toBe('')
  if (heard.note) test.info().annotations.push({ type: 'note', description: heard.note })
}
