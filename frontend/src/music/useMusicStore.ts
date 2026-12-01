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

export interface MusicState {
  queue: MusicTrack[]
  /** Position of the playing song in the queue, -1 for none */
  index: number
  shuffle: boolean
  repeat: RepeatMode
  recent: MusicTrack[]
  /** Where to continue the current song after a reload (seconds) */
  resumeAt: number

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
      playing: false,
      loading: false,
      error: null,
      position: 0,
      duration: 0,
      needsTap: false,
      nowPlayingOpen: false,
      connectOpen: false,
      radioLoading: false,
    }),
    {
      name: 'chrupipe-music',
      version: 1,
      partialize: s => ({
        queue: s.queue,
        index: s.index,
        shuffle: s.shuffle,
        repeat: s.repeat,
        recent: s.recent,
        resumeAt: s.resumeAt,
      }),
    },
  ),
)

/** The song at the queue position, if any */
export const selectCurrentTrack = (s: MusicState): MusicTrack | null =>
  s.index >= 0 && s.index < s.queue.length ? s.queue[s.index] : null
