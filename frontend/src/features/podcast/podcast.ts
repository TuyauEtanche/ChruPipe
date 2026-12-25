/**
 * Podcasts in ChruPipe Music (M5.2a): pure helpers for the screens. Episodes
 * play through the Music audio engine (player.ts) as `kind: 'podcast'` tracks.
 * They stream by their YouTube video id like songs (decision D1); an episode of
 * a feed that isn't on YouTube plays the publisher's audio (decision 0014).
 */
import type { MusicTrack } from '../../types'
import type { PodcastEpisode, PodcastShow } from './types'
import type { EpisodeProgress } from './episodeProgress'
import { artistPath } from '../../music/library'

export function podcastShowPath(id: number): string {
  return `/music/podcast/${id}`
}

/** An episode as a track for the audio engine */
export function episodeTrack(episode: PodcastEpisode, show: Pick<PodcastShow, 'id' | 'title' | 'thumbnailUrl'>): MusicTrack {
  const youtubeId = episode.audioSource === 'publisher' ? null
    : episode.youtubeId && episode.youtubeId !== episode.videoId ? episode.youtubeId : undefined
  return {
    ...(youtubeId !== undefined ? { youtubeId } : {}),
    id: episode.videoId,
    title: episode.title,
    artist: show.title,
    duration: episode.durationSeconds && episode.durationSeconds > 0 ? episode.durationSeconds : 0,
    thumbnailUrl: episode.thumbnailUrl || show.thumbnailUrl,
    kind: 'podcast',
    showId: show.id,
  }
}

/** Where the name under the title goes: the show for an episode, the artist for a song */
export function ownerPath(track: MusicTrack): string {
  if (track.kind === 'podcast' && track.showId != null) return podcastShowPath(track.showId)
  return artistPath(track)
}

/** The longest start time a link may ask for (a day) */
const MAX_START_S = 24 * 60 * 60

/** The video player at `seconds` into the episode (whole seconds; none under 1 s) */
export function watchEpisodePath(videoId: string, seconds = 0): string {
  const t = Math.floor(Number.isFinite(seconds) ? seconds : 0)
  const base = `/watch/${encodeURIComponent(videoId)}`
  return t >= 1 ? `${base}?t=${Math.min(t, MAX_START_S)}` : base
}

/** The watch page's ?t= start time in seconds, or null when absent or not a plain number */
export function startSecondsParam(value: string | null): number | null {
  if (!value || !/^\d{1,6}$/.test(value)) return null
  const n = Number(value)
  return n >= 1 && n <= MAX_START_S ? n : null
}

export type EpisodeState =
  | { state: 'new' }
  | { state: 'progress'; leftSeconds: number; fraction: number }
  | { state: 'played' }

/** Unplayed, part-way through (how much is left) or played, from saved progress */
export function episodeState(progress: EpisodeProgress | undefined, durationSeconds?: number | null): EpisodeState {
  if (!progress) return { state: 'new' }
  if (progress.done) return { state: 'played' }
  const duration = progress.duration > 0 ? progress.duration : (durationSeconds ?? 0)
  if (progress.position < 1 || duration <= 0) return { state: 'new' }
  const left = Math.max(0, Math.round(duration - progress.position))
  return { state: 'progress', leftSeconds: left, fraction: Math.min(1, progress.position / duration) }
}

/** "1 h 5 min", "42 min", "under 1 min" */
export function formatMinutes(seconds: number): string {
  const minutes = Math.round(seconds / 60)
  if (minutes < 1) return 'under 1 min'
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (h === 0) return `${m} min`
  return m === 0 ? `${h} h` : `${h} h ${m} min`
}

/** What the Podcasts search tab does with the text: look up a pasted link, or search */
export function podcastQueryKind(text: string): 'link' | 'search' {
  return /^(https?:\/\/)?((www|m|music)\.)?(youtube\.com|youtu\.be)\//i.test(text.trim()) ? 'link' : 'search'
}
