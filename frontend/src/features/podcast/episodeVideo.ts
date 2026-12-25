/**
 * "Watch video" inside Now Playing (M5.2a follow-up). The Music player's audio
 * stays the master: the video is a muted, small picture that follows the
 * audio's clock. Locking an iPhone pauses the video but not the audio; on
 * unlock the video catches up. Pure decisions here (tested); the element and
 * timers are in EpisodeVideo.tsx.
 */
import type { StreamModel, StreamUrl } from '../../types'
import { isHlsSource } from '../../utils/playback'

/** The picture is small (a phone screen); a higher height only costs data */
export const VIDEO_MAX_HEIGHT = 480

/** More than this apart (seconds) and the video jumps to the audio */
export const MAX_DRIFT_S = 0.6

/** How often the video is compared with the audio (ms) */
export const SYNC_EVERY_MS = 500

function heightOf(quality: string): number {
  const n = Number.parseInt(/(\d+)/.exec(quality)?.[1] ?? '', 10)
  return Number.isFinite(n) ? n : 0
}

/** H.264 in MP4 plays on iPhones; WebM/VP9/AV1 may not */
function isMp4(s: StreamUrl): boolean {
  const format = s.format.toUpperCase()
  if (format.includes('WEBM')) return false
  if (s.codec && !/^avc1/i.test(s.codec)) return false
  return format.includes('MPEG_4') || format.includes('MP4') || /^avc1/i.test(s.codec ?? '')
}

/**
 * The picture for an episode: a video-only MP4 up to 480p (no second copy of
 * the sound), else a normal MP4 of that size (it plays muted). Never HLS.
 * Null when YouTube gave nothing usable (an audio-only episode).
 */
export function pickEpisodeVideo(stream: Pick<StreamModel, 'videoStreams'>): StreamUrl | null {
  const usable = stream.videoStreams.filter(s => s.url && !isHlsSource(s.url, s.format) && isMp4(s))
  const best = (list: StreamUrl[]): StreamUrl | null => {
    if (list.length === 0) return null
    const small = list.filter(s => heightOf(s.quality) > 0 && heightOf(s.quality) <= VIDEO_MAX_HEIGHT)
    if (small.length > 0) return small.reduce((a, b) => (heightOf(b.quality) > heightOf(a.quality) ? b : a))
    // Nothing that small: the smallest there is
    return list.reduce((a, b) => (heightOf(b.quality) < heightOf(a.quality) ? b : a))
  }
  return best(usable.filter(s => s.isVideoOnly)) ?? best(usable.filter(s => !s.isVideoOnly))
}

export interface SyncInput {
  /** Seconds, from the Music player's audio */
  audioTime: number
  audioPlaying: boolean
  audioRate: number
  videoTime: number
  videoPaused: boolean
  videoRate: number
  /** The page is on screen (an iPhone pauses video, and refuses to start it, when it isn't) */
  visible: boolean
  /** Length of the audio, to keep the video inside it (0: unknown) */
  duration: number
}

export interface SyncActions {
  /** Jump the video here */
  seekTo?: number
  play?: boolean
  pause?: boolean
  rate?: number
}

/** What to do to the video so it follows the audio */
export function syncPlan(i: SyncInput): SyncActions {
  const actions: SyncActions = {}
  if (Math.abs(i.videoRate - i.audioRate) > 0.001) actions.rate = i.audioRate

  // Hidden: leave it alone. Nothing can start there, and it catches up when it is seen again.
  if (!i.visible) return actions

  const limit = i.duration > 0 ? Math.max(0, i.duration - 0.25) : Infinity
  const target = Math.min(Math.max(0, i.audioTime), limit)
  if (Math.abs(i.videoTime - target) > MAX_DRIFT_S) actions.seekTo = target

  if (i.audioPlaying && i.videoPaused) actions.play = true
  else if (!i.audioPlaying && !i.videoPaused) actions.pause = true
  return actions
}
