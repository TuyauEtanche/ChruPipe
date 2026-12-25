/**
 * Long-form (podcast) audio is streamed through the app-wide <audio> element
 * instead of being downloaded whole into memory. When the network drops
 * mid-episode the engine reloads the stream at the same spot; the rules for
 * that live here so they can be tested without audio (streamRecovery.test.ts).
 */

/** Reloads attempted in a row before giving up and showing an error */
export const MAX_RECOVERY_ATTEMPTS = 6
/** Playing this many seconds past the last failure counts as recovered */
export const HEALTHY_AFTER_S = 10
/** Buffering for this long with no progress is treated as a dropped connection */
export const STALL_MS = 20_000

/** Wait before reload number `attempt` (1-based): 1 s, 2 s, 4 s … capped at 15 s */
export function retryDelayMs(attempt: number): number {
  const n = Math.max(1, Math.floor(attempt))
  return Math.min(15_000, 1000 * 2 ** (n - 1))
}

export interface RecoveryState {
  attempts: number
  /** Where playback was when the last failure happened (seconds) */
  failedAt: number
}

export const freshRecovery = (): RecoveryState => ({ attempts: 0, failedAt: 0 })

/** Records a failure; `giveUp` once the attempts are used up */
export function recordFailure(state: RecoveryState, position: number): { state: RecoveryState; giveUp: boolean } {
  const next = { attempts: state.attempts + 1, failedAt: Number.isFinite(position) ? position : 0 }
  return { state: next, giveUp: next.attempts > MAX_RECOVERY_ATTEMPTS }
}

/** Playback moved on far enough since the last failure: forget the failures */
export function recovered(state: RecoveryState, position: number): boolean {
  return state.attempts > 0 && position - state.failedAt >= HEALTHY_AFTER_S
}
