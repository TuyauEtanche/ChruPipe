/**
 * Playback kind, speed and skip: pure rules shared by the audio engine
 * (player.ts) and the UI. Unit tested in playbackKind.test.ts.
 *
 * A track is "music" unless it says otherwise, so every existing caller and
 * every queue saved before podcasts existed keeps behaving as music.
 */
import type { MusicTrack, PlaybackKind } from '../types'

export type { PlaybackKind }

/** Podcast "back" and "forward" buttons, in seconds */
export const REWIND_S = 15
export const FORWARD_S = 30

/** Speeds offered for podcasts; music always plays at 1x */
export const RATES = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3] as const
export const MIN_RATE = RATES[0]
export const MAX_RATE = RATES[RATES.length - 1]

export function kindOf(track: Pick<MusicTrack, 'kind'> | null | undefined): PlaybackKind {
  return track?.kind === 'podcast' ? 'podcast' : 'music'
}

/** The YouTube video behind a track: its id, except an episode paired with a video, or with none (publisher audio) */
export function youtubeIdOf(track: Pick<MusicTrack, 'id' | 'youtubeId'>): string | null {
  return track.youtubeId === undefined ? track.id : track.youtubeId
}

/** An episode that isn't on YouTube: it plays the publisher's own audio */
export function isPublisherAudio(track: Pick<MusicTrack, 'youtubeId'> | null | undefined): boolean {
  return track?.youtubeId === null
}

/** The server's route for that audio (the server fetches it from the publisher) */
export function publisherAudioUrl(episodeId: string): string {
  return `/api/podcasts/episodes/${encodeURIComponent(episodeId)}/audio`
}

/** Keeps a speed inside the supported range; junk becomes 1x */
export function clampRate(rate: number): number {
  if (!Number.isFinite(rate) || rate <= 0) return 1
  return Math.min(MAX_RATE, Math.max(MIN_RATE, Math.round(rate * 100) / 100))
}

/** The speed the audio element should run at: music is never sped up */
export function effectiveRate(kind: PlaybackKind, rate: number): number {
  return kind === 'podcast' ? clampRate(rate) : 1
}

/** The next speed in the list after `rate`, wrapping to the slowest */
export function nextRate(rate: number): number {
  const r = clampRate(rate)
  return RATES.find(x => x > r + 1e-6) ?? RATES[0]
}

/** Where a skip of `delta` seconds lands, kept inside the episode */
export function skipTarget(position: number, delta: number, duration: number): number {
  const from = Number.isFinite(position) ? position : 0
  const end = Number.isFinite(duration) && duration > 0 ? Math.max(0, duration - 0.25) : Infinity
  return Math.min(end, Math.max(0, from + delta))
}

/** "1.5×", "1×" */
export function formatRate(rate: number): string {
  return `${Number(clampRate(rate).toFixed(2))}×`
}
