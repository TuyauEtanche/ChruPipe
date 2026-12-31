import type { PlaybackState } from './types'

type Moving = Pick<PlaybackState, 'position' | 'playing' | 'updatedAt' | 'speed'> & { video?: PlaybackState['video'] }

/**
 * Where another device's video, song or episode is right now. Reports arrive every few
 * seconds, so while it plays, add the time since the last report, at that
 * device's speed (on the server's clock, via [serverOffset] = server time − this device's time).
 */
export function livePosition(
  state: Moving | null, now: number, serverOffset: number, duration = state?.video?.duration ?? 0,
): number {
  if (!state) return 0
  let position = state.position
  if (state.playing && state.updatedAt > 0) {
    position += Math.max(0, now + serverOffset - state.updatedAt) / 1000 * (state.speed ?? 1)
  }
  return duration > 0 ? Math.min(position, duration) : position
}

/** Skip forward or back, kept inside the video */
export function skipTo(position: number, delta: number, duration: number): number {
  const target = Math.max(0, position + delta)
  return duration > 0 ? Math.min(target, duration) : target
}

/** 75 → "1:15", 3725 → "1:02:05" */
export function clockTime(seconds: number): string {
  const total = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`
}
