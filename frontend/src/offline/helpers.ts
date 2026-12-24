/**
 * Small pure helpers for saving songs and videos on the phone (tested in
 * helpers.test.ts).
 */
import type { StreamModel, StreamUrl } from '../types'
import { isHlsSource, pickAudioStream } from '../utils/playback'
import {
  isActive, offlineKey, type OfflineItem, type OfflineList, type SongQuality, type VideoQuality,
} from './types'

/** The Range header for the piece starting at `position` */
export function pieceRange(position: number, pieceBytes: number): string {
  return `bytes=${position}-${position + pieceBytes - 1}`
}

/**
 * Size of the whole file, from an answer to a Range request. A server that
 * ignores ranges answers 200 with the whole file, so its length is the size.
 */
export function totalSize(status: number, contentRange: string | null, received: number): number {
  if (status === 206 && contentRange) {
    const total = Number(contentRange.split('/')[1])
    if (Number.isFinite(total) && total > 0) return total
  }
  return status === 200 ? received : 0
}

/** YouTube's links carry the song's exact length (…&dur=226.413&…) */
export function exactLength(url: string): number {
  try {
    const value = Number(new URL(url, 'http://x').searchParams.get('dur'))
    return Number.isFinite(value) && value > 0 ? value : 0
  } catch {
    return 0
  }
}

const height = (quality: string) => Number.parseInt(quality, 10) || 0
const isH264 = (s: StreamUrl) => /^avc1/i.test(s.codec ?? '')
const isAac = (s: StreamUrl) => /^mp4a/i.test(s.codec ?? '') || /M4A/i.test(s.format)

/**
 * The streams to make an iPhone-friendly MP4 from: H.264 video (every iPhone
 * plays it; AV1 and VP9 only play on some) up to the chosen size, plus AAC
 * audio in your preferred language. Falls back to YouTube's ready-made MP4
 * (360p, picture and sound together). Null when there's nothing suitable.
 */
export function pickPhoneStreams(
  stream: Pick<StreamModel, 'videoStreams' | 'audioStreams'>,
  quality: VideoQuality,
  audioLanguages?: string[],
): { video: StreamUrl; audio: StreamUrl | null } | null {
  const max = height(quality)
  const usable = (s: StreamUrl) => !isHlsSource(s.url, s.format)
  const audioStreams = stream.audioStreams.filter(s => usable(s) && isAac(s))
  const audio = audioStreams.length > 0 ? pickAudioStream({ audioStreams }, audioLanguages) : null

  if (audio) {
    const video = stream.videoStreams
      .filter(s => s.isVideoOnly && usable(s) && isH264(s) && height(s.quality) > 0 && height(s.quality) <= max)
      .sort((a, b) => height(b.quality) - height(a.quality) || (b.bitrate ?? 0) - (a.bitrate ?? 0))[0]
    if (video) return { video, audio }
  }
  const progressive = stream.videoStreams
    .filter(s => !s.isVideoOnly && usable(s) && /MPEG_4|MP4/i.test(s.format) && height(s.quality) <= max)
    .sort((a, b) => height(b.quality) - height(a.quality))[0]
  return progressive ? { video: progressive, audio: null } : null
}

/**
 * The sound to save for a song: AAC (every iPhone plays it) in your
 * preferred language; for "saver", the smallest AAC in that language.
 * Falls back to whatever plays when there's no AAC.
 */
export function pickSongAudio(
  stream: Pick<StreamModel, 'audioStreams'>,
  quality: SongQuality = 'normal',
  audioLanguages?: string[],
): StreamUrl | null {
  const aac = stream.audioStreams.filter(s => !isHlsSource(s.url, s.format) && isAac(s))
  if (aac.length === 0) return pickAudioStream(stream, audioLanguages)
  const best = pickAudioStream({ audioStreams: aac }, audioLanguages)
  if (quality === 'normal' || !best) return best
  const rate = (s: StreamUrl) => s.bitrate ?? (Number.parseInt(s.quality, 10) || 0)
  return aac
    .filter(s => s.audioLanguage === best.audioLanguage && s.audioTrackType === best.audioTrackType && rate(s) > 0)
    .sort((a, b) => rate(a) - rate(b))[0] ?? best
}

/** What each song quality is, for the choice on "On this device" */
export const SONG_QUALITY_INFO: Record<SongQuality, { name: string; kbps: number; mbPerMinute: number }> = {
  normal: { name: 'High', kbps: 128, mbPerMinute: 1 },
  saver: { name: 'Low', kbps: 48, mbPerMinute: 0.4 },
}

/** Bytes a song of `seconds` takes at a quality (sound only, as YouTube sends it) */
export const songBytes = (seconds: number, quality: SongQuality) => seconds * SONG_QUALITY_INFO[quality].kbps * 1000 / 8

/** Typical song length, when there are no saved songs to go by */
const TYPICAL_SONG_SECONDS = 210

/**
 * What Low saves compared with High, in things you can picture: per song,
 * per 100 songs, and for the songs already saved at High
 */
export function qualitySavings(saved: Pick<OfflineItem, 'kind' | 'status' | 'duration' | 'songQuality'>[]) {
  const songs = saved.filter(i => i.kind === 'song' && i.status === 'done' && i.duration > 0)
  const average = songs.length > 0 ? songs.reduce((t, i) => t + i.duration, 0) / songs.length : TYPICAL_SONG_SECONDS
  const perSong = songBytes(average, 'normal') - songBytes(average, 'saver')
  const high = songs.filter(i => (i.songQuality ?? 'normal') === 'normal')
  const highSeconds = high.reduce((t, i) => t + i.duration, 0)
  return {
    perSong,
    per100: perSong * 100,
    /** Saved songs at High, and their size at High and at Low */
    highSongs: high.length,
    highBytes: songBytes(highSeconds, 'normal'),
    lowBytes: songBytes(highSeconds, 'saver'),
  }
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`
  if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`
  return `${Math.max(0, Math.round(bytes / 1e3))} KB`
}

/** "3 songs", "1 video" */
export function countOf(n: number, kind: 'song' | 'video'): string {
  return `${n} ${kind}${n === 1 ? '' : 's'}`
}

/** What the "On this device" page shows, each part in the order things were saved */
export function sections(items: OfflineItem[]) {
  const sorted = [...items].sort((a, b) => a.addedAt - b.addedAt)
  return {
    songs: sorted.filter(i => i.kind === 'song' && i.status === 'done' && i.source !== 'podcast'),
    podcasts: sorted.filter(i => i.kind === 'song' && i.status === 'done' && i.source === 'podcast'),
    videos: sorted.filter(i => i.kind === 'video' && i.status === 'done'),
    inProgress: sorted.filter(i => isActive(i.status) || i.status === 'failed'),
  }
}

/** Space all saved files take */
export function bytesUsed(items: OfflineItem[]): number {
  return items.reduce((sum, i) => sum + i.bytes, 0)
}

/** The server's part of a video, 0–1; null while it hasn't said how big the video is */
export function serverProgress(item: OfflineItem): number | null {
  if (!item.preparedTotal) return null
  return Math.min(1, (item.preparedBytes ?? 0) / item.preparedTotal)
}

/** How far along the copy to this device is, 0–1 */
export function copyProgress(item: OfflineItem): number {
  if (item.total <= 0) return 0
  return Math.min(1, item.bytes / item.total)
}

/**
 * The whole download, 0–1, for overall rings. A video has two stages of half each:
 * the server fetching it from YouTube, then the copy to this device.
 */
export function progressOf(item: OfflineItem): number {
  if (item.status === 'done') return 1
  if (item.kind !== 'video') return copyProgress(item)
  if (item.status !== 'preparing' && item.total > 0) return 0.5 + copyProgress(item) / 2
  return (serverProgress(item) ?? 0) / 2
}

/**
 * How far along the current downloads are, as one number (0–1): counts the
 * ones that finished since they started, so it never goes backwards as
 * finished ones leave the list. Failed ones aren't counted.
 */
export function batchProgress(items: OfflineItem[]): { active: number; finished: number; progress: number } {
  const active = items.filter(i => isActive(i.status))
  if (active.length === 0) return { active: 0, finished: 0, progress: 1 }
  // Finished since the oldest download still going was asked for
  const since = Math.min(...active.map(i => i.addedAt))
  const finished = items.filter(i => i.status === 'done' && (i.finishedAt ?? 0) >= since).length
  const sum = finished + active.reduce((total, i) => total + progressOf(i), 0)
  return { active: active.length, finished, progress: sum / (finished + active.length) }
}

/** An album or playlist's songs: saved, still coming, and how far along (0–1) */
export function listProgress(list: OfflineList, items: Record<string, OfflineItem>) {
  const songs = list.trackIds.map(id => items[offlineKey(list.owner, 'song', id)]).filter(Boolean)
  const saved = songs.filter(i => i.status === 'done').length
  const coming = songs.filter(i => isActive(i.status)).length
  const counted = saved + coming
  const progress = counted === 0 ? 0 : (saved + songs.filter(i => isActive(i.status)).reduce((t, i) => t + progressOf(i), 0)) / counted
  return { saved, coming, progress }
}

/**
 * The space line on "On this device". `quota` is what the browser says this
 * app may use in all (on iPhone, iOS sets it: up to about 60% of the phone's
 * storage, less as the phone fills up). Browsers only say so on a secure
 * (https) address: on plain http there's no number, and `why` says so.
 */
export function spaceSummary(
  savedBytes: number,
  estimate: { usage?: number; quota?: number } | null,
  secure = true,
): { text: string; share: number | null; why: string | null } {
  if (!estimate?.quota) {
    return {
      text: `Using ${formatBytes(savedBytes)} · limit not shown here`,
      share: null,
      why: secure
        ? "This browser doesn't say how much it lets StaveCast use."
        : "Your device only says how much StaveCast may use on its secure (https) address. This address isn't secure, so the limit can't be shown here.",
    }
  }
  const used = Math.max(savedBytes, estimate.usage ?? 0)
  return {
    text: `Using ${formatBytes(savedBytes)} of about ${formatBytes(estimate.quota)} this app may use`,
    share: Math.min(1, used / estimate.quota),
    why: null,
  }
}

/** Room to leave free on the phone, on top of the file itself */
export const SPACE_MARGIN_BYTES = 200 * 1e6

/** Whether a file of `needed` more bytes fits, given the browser's estimate */
export function fitsOnPhone(needed: number, estimate: { usage?: number; quota?: number } | null): boolean {
  if (!estimate?.quota) return true // unknown: try, and let the phone say no
  return estimate.quota - (estimate.usage ?? 0) >= needed + SPACE_MARGIN_BYTES
}

/** iPhone or iPad (iPads say they're Macs, but have touch screens) */
export function isAppleMobile(ua = navigator.userAgent, touchPoints = navigator.maxTouchPoints): boolean {
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1)
}

/** Running as the Home Screen app rather than in a Safari tab */
export function isHomeScreenApp(): boolean {
  return (navigator as Navigator & { standalone?: boolean }).standalone === true ||
    (typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches)
}

/** The saved songs of an album or playlist, in its order (missing ones left out) */
export function savedSongsOf(list: OfflineList, items: Record<string, OfflineItem>): OfflineItem[] {
  return list.trackIds
    .map(id => items[offlineKey(list.owner, 'song', id)])
    .filter((i): i is OfflineItem => i?.status === 'done')
}
