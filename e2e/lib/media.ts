/** Proof of playing: time moves. A button that changed state is not proof. */
import { expect, type Page } from '@playwright/test'

export interface Media {
  time: number
  duration: number
  width: number
  height: number
  video: boolean
}

/** The element that is playing (the longest, so the silent unlocking clip never counts) */
export function media(page: Page): Promise<Media | null> {
  return page.evaluate(() => {
    const all = [...((window as unknown as { __media?: Set<HTMLMediaElement> }).__media ?? []), ...document.querySelectorAll('video')]
    const playing = all.filter(m => !m.paused && m.duration > 30).sort((a, b) => b.duration - a.duration)[0]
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
