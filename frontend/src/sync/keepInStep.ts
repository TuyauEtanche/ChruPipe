/**
 * What a player has to do to be where it should be. It compares and corrects, and never replays commands:
 * that is what makes a reload, a lost connection or a slow phone come right by themselves.
 * Pure: the caller carries the step out.
 */
export interface SyncPlayback {
  phase: 'paused' | 'gathering' | 'playing'
  /** Where it is at the server time [at] (ms). While playing, [at] can lie ahead: the common start */
  position: number
  at: number
  speed: number
}

export interface StepInput {
  /** Server time, ms */
  now: number
  playback: SyncPlayback
  /** 0 when unknown */
  duration: number
  position: number
  paused: boolean
  ended: boolean
  /** Enough is loaded to start */
  canPlay: boolean
  seeking: boolean
  /** Safari freezes briefly at each speed change, so it only jumps */
  safari: boolean
  /** The correction in use: 1, or 5% faster or slower */
  rate: number
  /** The last jump, and how many seconds it took */
  lastJump: { at: number; took: number } | null
}

export type Step =
  | { type: 'nothing' }
  | { type: 'place'; position: number }
  | { type: 'startAt'; time: number }
  | { type: 'start' }
  | { type: 'stop' }
  | { type: 'rate'; value: number }
  | { type: 'jump'; position: number }

export const PLACE_BEYOND_S = 0.3
export const CLOSE_S = 0.3
export const CORRECTED_S = 0.1
export const JUMP_BEYOND_S = 2.5
export const SAFARI_JUMP_BEYOND_S = 1
export const STARTING_JUMP_BEYOND_S = 1
export const JUMP_EVERY_MS = 10_000
export const SAFARI_JUMP_EVERY_MS = 20_000
export const MAX_JUMP_AHEAD_S = 2
export const RATE_STEP = 0.05
/** This close to the end it runs out by itself */
export const END_ZONE_S = 3
/** In Safari a paused player may never load further than this: enough after a moment */
export const SAFARI_READY_AFTER_MS = 1000

const NOTHING: Step = { type: 'nothing' }

const capped = (position: number, duration: number) => (duration > 0 ? Math.min(position, duration) : position)

/** Where the party is at the server time [now] */
export function expectedPosition(playback: SyncPlayback, duration: number, now: number) {
  if (playback.phase !== 'playing') return playback.position
  return capped(playback.position + Math.max(0, now - playback.at) / 1000 * playback.speed, duration)
}

export function keepInStep(input: StepInput): Step {
  const { now, playback, duration, position, paused, ended, canPlay, seeking, safari, rate, lastJump } = input

  // Over for the party
  if (playback.phase === 'paused' && duration > 0 && playback.position >= duration) {
    return paused ? NOTHING : { type: 'stop' }
  }

  // While gathering, and before the common start: stop, and get in place
  if (playback.phase !== 'playing' || playback.at > now) {
    if (!paused) return { type: 'stop' }
    if (!seeking && Math.abs(position - playback.position) > PLACE_BEYOND_S) {
      return { type: 'place', position: playback.position }
    }
    return playback.phase === 'playing' ? { type: 'startAt', time: playback.at } : NOTHING
  }

  const expected = expectedPosition(playback, duration, now)
  const nearEnd = duration > 0 && expected > duration - END_ZONE_S
  // Running out by itself; a player still paused there has to be started all the same
  if (nearEnd && (ended || !paused)) return NOTHING
  if (seeking) return NOTHING

  /** Positive: this player is ahead */
  const off = position - expected
  const jumpEvery = safari ? SAFARI_JUMP_EVERY_MS : JUMP_EVERY_MS
  const mayJump = !lastJump || now - lastJump.at >= jumpEvery
  const jump = (): Step => ({
    type: 'jump',
    position: capped(expected + Math.min(lastJump?.took ?? 0, MAX_JUMP_AHEAD_S), duration),
  })

  if (paused) {
    // An ended player would start from the beginning, and near the end a wrong place lasts until the end:
    // both jump first, however recent the last jump
    if (ended) return jump()
    if (!canPlay) return NOTHING
    return Math.abs(off) > STARTING_JUMP_BEYOND_S && (mayJump || nearEnd) ? jump() : { type: 'start' }
  }

  if (Math.abs(off) > (safari ? SAFARI_JUMP_BEYOND_S : JUMP_BEYOND_S) && mayJump) return jump()
  if (safari) return { type: 'rate', value: 1 }
  // Once correcting, go on until it is really close
  const enough = rate !== 1 ? CORRECTED_S : CLOSE_S
  if (Math.abs(off) < enough) return { type: 'rate', value: 1 }
  return { type: 'rate', value: off > 0 ? 1 - RATE_STEP : 1 + RATE_STEP }
}

export interface ReadyInput {
  target: number
  position: number
  seeking: boolean
  readyState: number
  safari: boolean
  /** Since when readyState has been HAVE_CURRENT_DATA or more, in ms of [now]; null while below */
  currentDataSince: number | null
  now: number
}

const HAVE_CURRENT_DATA = 2
const HAVE_FUTURE_DATA = 3

/** In place and able to start with the others */
export function isReady({ target, position, seeking, readyState, safari, currentDataSince, now }: ReadyInput) {
  if (seeking || Math.abs(position - target) > PLACE_BEYOND_S) return false
  if (readyState >= HAVE_FUTURE_DATA) return true
  return safari && readyState >= HAVE_CURRENT_DATA
    && currentDataSince !== null && now - currentDataSince >= SAFARI_READY_AFTER_MS
}
