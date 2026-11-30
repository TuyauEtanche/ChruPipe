/** Mirrors the backend's services/PlaybackHub.kt */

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
}

export interface ConnectDevice {
  id: string
  name: string
  kind: 'computer' | 'phone' | 'tablet' | 'tv'
  isActive: boolean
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
}

export type ConnectCommand =
  | { type: 'load'; video: ConnectVideo; position?: number; play?: boolean }
  | { type: 'play' | 'pause' | 'stop' }
  | { type: 'seek'; position: number }
  | { type: 'skip'; delta: number }
  | { type: 'volume'; volume: number }
  | { type: 'captions'; captions: boolean }
