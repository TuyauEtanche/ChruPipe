import type { StreamModel, StreamUrl, SubtitleTrack } from '../types'
import { useAppStore } from '../store/useAppStore'
import { ORIGINAL, pickByLanguage } from './languages'

/** Build the watch page path for any service. */
export function watchPath(video: { id: string; url?: string; service?: string }): string {
  // Archive VODs: id is "<source>:<key>" and the key has slashes ("dec_2026/14_….mp4")
  if (video.service === 'archive' && video.id.includes(':')) {
    const colon = video.id.indexOf(':')
    const key = video.id.slice(colon + 1).split('/').map(encodeURIComponent).join('/')
    return `/archive/${encodeURIComponent(video.id.slice(0, colon))}/${key}`
  }
  if (video.url?.startsWith('http')) {
    return `/watch?url=${encodeURIComponent(video.url)}`
  }
  return `/watch/${video.id}`
}

/**
 * Thumbnails load fine cross-origin in <img> tags — no proxy needed.
 * Proxying every card thumbnail was overloading /api/proxy and causing 500s.
 */
export function thumbnailUrl(url: string): string {
  return url || ''
}

/** Route playable media through our backend proxy to avoid CDN CORS blocks. */
export function proxyMediaUrl(url: string, title?: string): string {
  if (!url || url.startsWith('/api/')) return url
  const safeTitle = title ? title.replace(/[^a-zA-Z0-9.-]/g, '_').substring(0, 100) : ''
  const titleParam = safeTitle ? `&title=${encodeURIComponent(safeTitle)}` : ''
  return `/api/proxy?url=${encodeURIComponent(url)}${titleParam}`
}

export function isHlsSource(url: string, format?: string): boolean {
  const f = format?.toUpperCase() ?? ''
  const u = url.toLowerCase()
  return f.includes('M3U8') || u.includes('.m3u8') || u.includes('application/vnd.apple.mpegurl')
}

export interface HlsLevelInfo {
  height: number
  levelIndex: number
  codecSet?: string
  videoCodec?: string
  audioCodec?: string
  supported?: boolean
}

export interface HlsQualityOption {
  height: number
  levelIndex: number
}

function resolutionHeight(quality: string): number | null {
  const match = quality.match(/(\d+)/)
  if (!match) return null
  const value = Number.parseInt(match[1], 10)
  return Number.isFinite(value) ? value : null
}

export function pickProgressiveFallback(
  stream: StreamModel,
  preferredQuality: string,
): StreamUrl | null {
  const progressiveVideo = stream.videoStreams.filter(s =>
    !s.isVideoOnly && !isHlsSource(s.url, s.format),
  )

  const normalizedPreferred = normalizePreferredQuality(preferredQuality)
  const preferredHeight = normalizedPreferred === 'auto'
    ? null
    : resolutionHeight(normalizedPreferred)

  if (preferredHeight !== null) {
    const exactMatch = progressiveVideo.find(s => resolutionHeight(s.quality) === preferredHeight)
    if (exactMatch) return exactMatch

    const lowerMatch = [...progressiveVideo]
      .sort((a, b) => (resolutionHeight(b.quality) ?? 0) - (resolutionHeight(a.quality) ?? 0))
      .find(s => (resolutionHeight(s.quality) ?? 0) < preferredHeight)
    if (lowerMatch) return lowerMatch
  }

  return progressiveVideo[0]
    ?? pickAudioStream(stream)
    ?? null
}

/**
 * Picks the audio-only stream to play or download. Videos with dubs have one
 * stream per language, and the first one isn't necessarily the original.
 * Tries the preferred languages in order (from Settings), then the original
 * track; never audio description. Among those, M4A/AAC first (plays
 * everywhere, including iOS), then the highest bitrate.
 */
export function pickAudioStream(
  stream: Pick<StreamModel, 'audioStreams'>,
  preferredLanguages: string[] = useAppStore.getState().audioLanguages,
): StreamUrl | null {
  const candidates = stream.audioStreams
    .filter(s => !isHlsSource(s.url, s.format) && s.audioTrackType !== 'DESCRIPTIVE')
  if (candidates.length === 0) return stream.audioStreams[0] ?? null
  const quality = (s: StreamUrl) => [
    /M4A|AAC|MP4/i.test(s.format) ? 1 : 0,
    s.bitrate ?? (parseInt(s.quality, 10) || 0),
  ]
  const sorted = [...candidates].sort((a, b) => {
    const qa = quality(a), qb = quality(b)
    return (qb[0] - qa[0]) || (qb[1] - qa[1])
  })
  // Original first, so a language that has both an original and a dubbed
  // track gets the original. A track with no type only counts as the original
  // when no track is marked ORIGINAL (otherwise an untagged auto-dub could win).
  const rank = (s: StreamUrl) => s.audioTrackType === 'ORIGINAL' ? 0 : s.audioTrackType ? 2 : 1
  const ordered = [...sorted].sort((a, b) => rank(a) - rank(b))
  const hasMarkedOriginal = candidates.some(s => s.audioTrackType === 'ORIGINAL')
  return pickByLanguage(
    ordered,
    [...preferredLanguages, ORIGINAL],
    s => s.audioLanguage,
    s => hasMarkedOriginal
      ? s.audioTrackType === 'ORIGINAL'
      : !s.audioTrackType && !/dub/i.test(s.audioTrackName ?? ''),
  ) ?? ordered[0]
}

/** Subtitle track for the preferred languages: manual captions before auto-generated */
export function pickSubtitle(
  subtitles: SubtitleTrack[],
  preferredLanguages: string[] = useAppStore.getState().subtitleLanguages,
): SubtitleTrack | null {
  if (subtitles.length === 0) return null
  const manual = subtitles.filter(s => !s.isAutoGenerated)
  const auto = subtitles.filter(s => s.isAutoGenerated)
  for (const language of preferredLanguages) {
    const match = pickByLanguage(manual, [language], s => s.languageCode, () => false)
      ?? pickByLanguage(auto, [language], s => s.languageCode, () => false)
    if (match) return match
  }
  return manual[0] ?? subtitles[0]
}

export function pickDownloadStreams(
  stream: StreamModel,
  preferredQuality: string,
): { video: StreamUrl | null; audio: StreamUrl | null } {
  const audioStreams = stream.audioStreams
    .filter(s => !isHlsSource(s.url, s.format))
    .sort((a, b) => (resolutionHeight(b.quality) ?? 0) - (resolutionHeight(a.quality) ?? 0))
  const candidates = stream.videoStreams
    .filter(s => !isHlsSource(s.url, s.format) && (!s.isVideoOnly || audioStreams.length > 0))
    .sort((a, b) => {
      const heightDifference = (resolutionHeight(b.quality) ?? 0) - (resolutionHeight(a.quality) ?? 0)
      return heightDifference || Number(a.isVideoOnly) - Number(b.isVideoOnly)
    })

  const normalizedPreferred = normalizePreferredQuality(preferredQuality)
  const preferredHeight = normalizedPreferred === 'auto'
    ? null
    : resolutionHeight(normalizedPreferred)
  const video = preferredHeight === null
    ? candidates[0] ?? null
    : candidates.find(s => resolutionHeight(s.quality) === preferredHeight)
      ?? candidates.find(s => (resolutionHeight(s.quality) ?? 0) < preferredHeight)
      ?? candidates[0]
      ?? null

  return {
    video,
    audio: video?.isVideoOnly ? pickAudioStream(stream) : null,
  }
}

function hlsLevelIsPlayable(level: HlsLevelInfo): boolean {
  if (level.supported === false) return false

  const codecs = [level.videoCodec, level.audioCodec]
    .filter((codec): codec is string => Boolean(codec))
    .join(',') || level.codecSet || ''
  if (!codecs || typeof MediaSource === 'undefined' || !MediaSource.isTypeSupported) {
    return true
  }

  return ['video/mp4', 'video/mp2t'].some(type => {
    try {
      return MediaSource.isTypeSupported(`${type}; codecs="${codecs}"`)
    } catch {
      return false
    }
  })
}

/** Keep the first browser-playable HLS level for each resolution. */
export function getPlayableHlsQualities(levels: readonly HlsLevelInfo[]): HlsQualityOption[] {
  const bestByHeight = new Map<number, HlsLevelInfo>()

  levels.forEach(level => {
    if (level.height <= 0 || !hlsLevelIsPlayable(level)) return
    if (!bestByHeight.has(level.height)) bestByHeight.set(level.height, level)
  })

  return [...bestByHeight.values()]
    .sort((a, b) => a.height - b.height)
    .map(({ height, levelIndex }) => ({ height, levelIndex }))
}

export function normalizePreferredQuality(quality: string | null | undefined): string {
  if (!quality) return 'auto'
  const trimmed = quality.trim()
  return trimmed.toLowerCase() === 'auto' ? 'auto' : trimmed
}

export function pickPreferredHlsLevel(
  levels: readonly HlsLevelInfo[],
  preferredQuality: string,
): number {
  const playableLevels = getPlayableHlsQualities(levels)
  if (playableLevels.length === 0) return -1

  const normalizedPreferred = normalizePreferredQuality(preferredQuality)
  if (normalizedPreferred === 'auto') return -1

  const preferredHeight = Number.parseInt(normalizedPreferred.match(/\d+/)?.[0] ?? '', 10)
  if (!Number.isFinite(preferredHeight)) return playableLevels[0].levelIndex

  const exactMatch = playableLevels.find(level => level.height === preferredHeight)
  if (exactMatch) return exactMatch.levelIndex

  const lowerMatch = [...playableLevels]
    .reverse()
    .find(level => level.height < preferredHeight)
  if (lowerMatch) return lowerMatch.levelIndex

  return playableLevels[0].levelIndex
}

/**
 * Pick the best stream for HTML5 playback.
 * SoundCloud and similar services often expose audio-only streams.
 */
export function pickDefaultStream(
  stream: StreamModel,
  preferredQuality: string,
): { stream: StreamUrl | null; useHls: boolean; hlsUrl: string | null } {
  if (stream.service === 'youtube' && stream.hlsUrl) {
    return {
      stream: pickProgressiveFallback(stream, preferredQuality),
      useHls: true,
      hlsUrl: stream.hlsUrl,
    }
  }

  const video = pickProgressiveFallback(stream, preferredQuality)

  if (video) {
    return {
      stream: video,
      useHls: isHlsSource(video.url, video.format),
      hlsUrl: null,
    }
  }

  const audio = pickAudioStream(stream)
  if (audio) {
    return {
      stream: audio,
      useHls: isHlsSource(audio.url, audio.format),
      hlsUrl: null,
    }
  }

  if (stream.hlsUrl) {
    return { stream: null, useHls: true, hlsUrl: stream.hlsUrl }
  }

  return { stream: null, useHls: false, hlsUrl: null }
}

/**
 * What a newly loaded video starts with: the sound only (in the preferred
 * language) when background audio is on and there is one, else the usual pick.
 */
export function pickStartStream(
  stream: StreamModel,
  prefs: { preferredQuality: string; backgroundAudio: boolean; audioLanguages: string[] },
): ReturnType<typeof pickDefaultStream> {
  const audio = prefs.backgroundAudio ? pickAudioStream(stream, prefs.audioLanguages) : null
  if (!audio) return pickDefaultStream(stream, prefs.preferredQuality)
  return { stream: { ...audio, isVideoOnly: false }, useHls: isHlsSource(audio.url, audio.format), hlsUrl: null }
}
