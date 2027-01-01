/** Mirrors the backend's connect/PlaybackHub.kt */

export interface ConnectVideo {
  videoId: string
  url?: string
  title?: string
  uploader?: string
  thumbnailUrl?: string
  duration?: number
}

export interface PlaybackState {
  video: ConnectVideo | null
  position: number
  playing: boolean
  volume: number
  muted: boolean
  captions: boolean
  /** The browser on that device wouldn't start sound until someone clicks it */
  blocked: boolean
  updatedAt: number
  /** Playback speed on that device. Absent from an older server or device. */
  speed?: number
  /** This page has only just opened the video and doesn't know yet where it was left: the server looks it up */
  starting?: boolean
}

export interface ConnectDevice {
  id: string
  name: string
  kind: 'computer' | 'phone' | 'tablet' | 'tv'
  isActive: boolean
  /** The video it last reported. Absent from an older server. */
  state?: PlaybackState | null
  /** Its song or episode. An older server sends neither this nor `away`. */
  audio?: AudioState | null
  /** Its live connection is gone while its sound plays: it can't be sent videos */
  away?: boolean
}

export interface AudioItem {
  kind: 'song' | 'episode'
  id: string
  title: string
  artist: string
  thumbnailUrl: string
  duration: number
}

export interface AudioState {
  item: AudioItem
  position: number
  playing: boolean
  speed: number
  blocked: boolean
  updatedAt: number
}

/** `n` is given by the server */
export interface AudioCommand {
  type: 'play' | 'pause' | 'seek'
  position?: number | null
  n: number
  /** With a play (Undo): starting it pauses nobody */
  together?: boolean
}

export interface AudioAnswer {
  connected: boolean
  commands: AudioCommand[]
}

export interface QueueItem {
  id: number
  video: ConnectVideo
}

export interface ConnectSnapshot {
  devices: ConnectDevice[]
  activeDeviceId: string | null
  state: PlaybackState | null
  serverTime: number
  /** The profile's play queue ("Up next"), shared by its devices */
  queue?: QueueItem[]
  /** Changes when a synced value does (see syncedValues.ts). Absent from an older server. */
  valuesRevision?: number | null
  /** How often each part of the library changed since the server started; older servers send none */
  library?: LibraryVersions | null
  /** The device picked for the next video, while nothing plays on it yet. Absent from an older server. */
  videosGoTo?: string | null
}

/** A YouTube playlist being played with Play all (see features/video/playlist/playlistContext.ts) */
export interface PlaylistRef {
  id: string
  index: number
  resume?: boolean
}

export type ConnectCommand =
  | { type: 'load'; video: ConnectVideo; position?: number; play?: boolean; playlist?: PlaylistRef }
  /** `together` (Undo): starting it pauses nobody */
  | { type: 'play'; together?: boolean }
  /** `by` is the device that started something, or took the video */
  | { type: 'pause'; by?: string | null }
  | { type: 'stop' }
  | { type: 'seek'; position: number }
  | { type: 'skip'; delta: number }
  | { type: 'volume'; volume: number }
  | { type: 'captions'; captions: boolean }

export interface LibraryVersions {
  /** Changes when the server restarts: the numbers began again */
  start: number
  /** A topic that's absent is at 0; `by` is the device that made the latest change */
  topics: Record<string, { n: number; by?: string | null }>
}
