/** What the cards under the phone's player show, and when their data may be asked for */
import { extractorApi } from '../api/client'
import { podcastApi } from '../features/podcast/api'
import type { Chapter, MusicTrack } from '../types'
import { youtubeIdOf } from './playbackKind'

/** Chapters shown before "Show all" */
export const CHAPTERS_SHORT = 5

/** The index of the chapter playing at `seconds`, -1 before the first one (chapters sorted by start) */
export function chapterIndex(chapters: Chapter[], seconds: number): number {
  let index = -1
  while (index + 1 < chapters.length && chapters[index + 1].start <= seconds) index++
  return index
}

/** The rows to show: all of them when there are few (or asked for), else CHAPTERS_SHORT around the current one */
export function chapterWindow(count: number, current: number, all: boolean): { from: number; to: number } {
  if (all || count <= CHAPTERS_SHORT + 1) return { from: 0, to: count }
  const from = Math.min(Math.max(current - 2, 0), count - CHAPTERS_SHORT)
  return { from, to: from + CHAPTERS_SHORT }
}

/**
 * The video to read chapters from, or null when they must not be asked for: a song, publisher audio, or an episode
 * that is still loading (the lookup must not compete with the start of playback).
 */
export function chapterVideo(track: MusicTrack, loading: boolean): string | null {
  return track.kind === 'podcast' && !loading ? youtubeIdOf(track) : null
}

/**
 * Whether the lookup may be on: from the first moment loading has ended, and then for good. Following `loading`
 * would turn a failed lookup back on after every buffering, and that fetches it again.
 */
export function lookupReady(was: boolean, loading: boolean): boolean {
  return was || !loading
}

/**
 * An episode's chapters, once: the full stream lookup is the only one that has them. Only the chapters are kept,
 * never the stream links (D11).
 */
export function chapterQuery(videoId: string) {
  return {
    queryKey: ['episode-chapters', videoId],
    queryFn: async () => (await extractorApi.getStreamById(videoId)).chapters ?? [],
    staleTime: Infinity,
    retry: false,
    retryOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  }
}

export function episodeQuery(episodeId: string) {
  return { queryKey: ['podcast-episode', episodeId], queryFn: () => podcastApi.episode(episodeId), staleTime: 5 * 60_000, retry: false }
}
