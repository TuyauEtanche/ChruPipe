/**
 * Small pure helpers for saving songs and videos on the phone (tested in
 * helpers.test.ts).
 */
import type { StreamModel, StreamUrl } from '../types'
import { isHlsSource, pickAudioStream } from '../utils/playback'
import { isActive, offlineKey, type OfflineItem, type OfflineList, type VideoQuality } from './types'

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

export function formatBytes(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`
  if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`
  return `${Math.max(0, Math.round(bytes / 1e3))} KB`
}

/** "3 songs", "1 video" */
export function countOf(n: number, kind: 'song' | 'video'): string {
  return `${n} ${kind}${n === 1 ? '' : 's'}`
}

/** What the "On this phone" page shows, each part in the order things were saved */
export function sections(items: OfflineItem[]) {
  const sorted = [...items].sort((a, b) => a.addedAt - b.addedAt)
  return {
    songs: sorted.filter(i => i.kind === 'song' && i.status === 'done'),
    videos: sorted.filter(i => i.kind === 'video' && i.status === 'done'),
    inProgress: sorted.filter(i => isActive(i.status) || i.status === 'failed'),
  }
}

/** Space all saved files take */
export function bytesUsed(items: OfflineItem[]): number {
  return items.reduce((sum, i) => sum + i.bytes, 0)
}

/** How far along the copy to the phone is, 0–1 (0 while the server prepares a video) */
export function progressOf(item: OfflineItem): number {
  if (item.status === 'done') return 1
  if (item.status === 'preparing') return 0
  if (item.total <= 0) return 0
  return Math.min(1, item.bytes / item.total)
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
