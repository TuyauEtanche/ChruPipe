/**
 * State of the Music player: the queue, what's playing, shuffle/repeat and
 * recently played songs. The queue and position are kept on this device so a
 * reload picks up where you left off (paused). The audio itself is driven by
 * ./player.ts; components call its functions and read this store.
 */
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { MusicTrack } from '../types'
import type { RepeatMode } from './queue'
import type { SleepTimer } from './sleepTimer'
import type { SkipRange } from './skipRules'
import type { LibraryFilter } from '../features/music/yourLibrary'
import type { LibrarySort, LibraryView } from '../components/library/libraryItems'
import type { PlayingFrom } from './playingFrom'

export type SidePanel = 'playing' | 'queue' | 'hidden'

export interface MusicState {
  queue: MusicTrack[]
  /** Position of the playing song in the queue, -1 for none */
  index: number
  shuffle: boolean
  repeat: RepeatMode
  recent: MusicTrack[]
  /** Where to continue the current song after a reload (seconds) */
  resumeAt: number
  /** The list the queue was started from, for the player's header; kept and cleared with the queue */
  playingFrom: PlayingFrom | null
  /** Computers: sound level, 0–1 (phones use their own buttons) */
  volume: number
  /** Computers: what the panel on the right shows */
  panel: SidePanel
  /** Podcast speed (music always plays at 1x); see playbackKind.ts */
  rate: number
  /** Your Library: chip, order and list or grid (kept on this device) */
  libraryFilter: LibraryFilter
  librarySort: LibrarySort
  libraryView: LibraryView
  /** Your Library pages and when they were last opened here (for Recents) */
  opened: Record<string, number>

  // Not kept across reloads
  playing: boolean
  loading: boolean
  error: string | null
  position: number
  duration: number
  /** The browser refused to start sound without a tap (iPhone) */
  needsTap: boolean
  nowPlayingOpen: boolean
  /** The Connect sheet (devices and speakers) is open */
  connectOpen: boolean
  /** Adding radio songs right now */
  radioLoading: boolean
  /** Whether the playing stream's server supports seeking; null = unknown or not a stream */
  streamRanges: boolean | null
  /** The sleep timer, if one is running (not kept across reloads) */
  sleep: SleepTimer | null
  /** Now Playing shows the video of the episode that is playing (muted; the audio stays the master). Not kept across reloads. */
  episodeVideo: boolean
  /** The parts of the current track that are jumped over (skipRules.ts). Not kept across reloads. */
  skips: SkipRange[]
}

export const useMusicStore = create<MusicState>()(
  persist(
    (): MusicState => ({
      queue: [],
      index: -1,
      shuffle: false,
      repeat: 'off',
      recent: [],
      resumeAt: 0,
      playingFrom: null,
      volume: 1,
      rate: 1,
      panel: 'playing',
      libraryFilter: 'all',
      librarySort: 'recents',
      libraryView: 'list',
      opened: {},
      playing: false,
      loading: false,
      error: null,
      position: 0,
      duration: 0,
      needsTap: false,
      episodeVideo: false,
      nowPlayingOpen: false,
      connectOpen: false,
      radioLoading: false,
      sleep: null,
      streamRanges: null,
      skips: [],
    }),
    {
      name: 'chrupipe-music',
      version: 1,
      partialize: s => ({
        queue: s.queue,
        playingFrom: s.playingFrom,
        index: s.index,
        shuffle: s.shuffle,
        repeat: s.repeat,
        recent: s.recent,
        resumeAt: s.resumeAt,
        volume: s.volume,
        rate: s.rate,
        panel: s.panel,
        libraryFilter: s.libraryFilter,
        librarySort: s.librarySort,
        libraryView: s.libraryView,
        opened: s.opened,
      }),
    },
  ),
)

/** The song at the queue position, if any */
export const selectCurrentTrack = (s: MusicState): MusicTrack | null =>
  s.index >= 0 && s.index < s.queue.length ? s.queue[s.index] : null
