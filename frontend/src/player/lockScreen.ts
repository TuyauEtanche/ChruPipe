/**
 * Whose buttons the lock screen (and Control Center) shows. The browser has one set for the whole page, and once
 * any are set it stops moving the playing <video> by itself. So a video holds the lock screen from the moment it
 * plays, and the music player gets it back when it plays, or when the video is gone (#258).
 */
import { musicLog } from './diagnostics'
import { ALL_SESSION_ACTIONS, type SessionAction } from './mediaSessionPlan'
import { onStateSent } from '../utils/leader'
import { viewerPause, viewerPlay, viewerSeek } from '../utils/viewerIntent'

export interface VideoInfo {
  title: string
  artist: string
  artworkUrl: string
  /** The server's length in seconds, 0 when unknown: Safari reads some sound files as twice as long */
  duration: number
  live: boolean
}

const JUMP_S = 10

let holder: HTMLMediaElement | null = null
let onFree: (() => void) | null = null
/** Sends the described video's position again */
let shown: (() => void) | null = null

const session = () => ('mediaSession' in navigator ? navigator.mediaSession : null)

onStateSent(() => { if (holder) shown?.() })

/** While true, the music player leaves the lock screen alone */
export const videoHoldsLockScreen = () => holder !== null

/** What gives the music player its buttons back when a video lets go */
export function onLockScreenFree(restore: () => void) { onFree = restore }

/** Music is about to play: the lock screen is its own again */
export function takeLockScreenForMusic() { holder = null }

function setHandlers(handlers: Partial<Record<SessionAction, MediaSessionActionHandler>>) {
  for (const action of ALL_SESSION_ACTIONS) {
    try { session()?.setActionHandler(action, handlers[action] ?? null) } catch { /* not offered here */ }
  }
}

function lengthOf(video: HTMLMediaElement, info: VideoInfo): number {
  if (info.live || !Number.isFinite(video.duration)) return 0
  return info.duration > 0 && video.duration > info.duration + 2 ? info.duration : video.duration
}

/**
 * A video starts playing. Without `info` (the pages that don't describe their video) the buttons are cleared,
 * and the browser controls the video itself.
 */
export function holdLockScreen(video: HTMLMediaElement, info?: VideoInfo) {
  const ms = session()
  if (!ms) return
  holder = video
  shown = info ? () => showVideoPosition(video, info) : null
  try {
    ms.metadata = info
      ? new MediaMetadata({ title: info.title, artist: info.artist, artwork: info.artworkUrl ? [{ src: info.artworkUrl }] : [] })
      : null
  } catch { /* old browsers */ }
  if (!info) {
    setHandlers({})
    try { ms.setPositionState?.() } catch { /* ignore */ }
    return
  }
  const seekTo = (seconds: number) => {
    const at = Math.min(Math.max(0, seconds), lengthOf(video, info) || Infinity)
    musicLog('lock screen: video seek', { from: video.currentTime, to: at })
    viewerSeek(video, at)
  }
  setHandlers({
    play: () => viewerPlay(video),
    pause: () => viewerPause(video),
    ...(info.live ? {} : {
      seekto: d => { if (d.seekTime != null) seekTo(d.seekTime) },
      seekforward: d => seekTo(video.currentTime + (d.seekOffset || JUMP_S)),
      seekbackward: d => seekTo(video.currentTime - (d.seekOffset || JUMP_S)),
    }),
  })
  showVideoPosition(video, info)
}

/** Position, length and speed; the lock screen counts on from them by itself */
export function showVideoPosition(video: HTMLMediaElement, info: VideoInfo) {
  if (holder !== video) return
  const duration = lengthOf(video, info)
  try {
    if (duration > 0) {
      session()?.setPositionState?.({ duration, position: Math.min(video.currentTime, duration), playbackRate: video.playbackRate || 1 })
    } else {
      session()?.setPositionState?.()
    }
  } catch { /* ignore */ }
}

/** The video page closed, or its video moved to another device */
export function releaseLockScreen(video: HTMLMediaElement | null) {
  if (!holder || holder !== video) return
  holder = null
  onFree?.()
}

/** For videos whose page doesn't say when it closes */
export function releaseIfVideoGone() {
  if (holder && !holder.isConnected) releaseLockScreen(holder)
}
