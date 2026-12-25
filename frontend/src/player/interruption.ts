/**
 * Audio interruptions (phone call, Siri, another app taking the audio
 * session). The only real signal on the web is `navigator.audioSession`
 * (Safari / iOS 16.4+): its state becomes "interrupted" and later returns.
 * Chrome/Firefox expose no such event; there the browser just pauses and the
 * app does NOT resume on its own. Tab visibility, focus and minimizing are
 * never treated as interruptions. Pure rules here; the engine wires them up
 * (interruption.test.ts, playerInterruption.test.ts).
 */

/** A pause with no user action this close before "interrupted" belongs to it (the events can arrive in either order) */
export const SYSTEM_PAUSE_WINDOW_MS = 2000

export interface InterruptionState {
  /** The system says the audio session is interrupted */
  active: boolean
  /** Playback was running when it started and nothing since asked to stop it */
  resume: boolean
  /** When the element last paused without the user asking */
  systemPauseAt: number | null
}

export const idleInterruption = (): InterruptionState => ({ active: false, resume: false, systemPauseAt: null })

/** "interrupted" arrived; `playing` is whether audio was running just now. Repeated signals keep the first verdict. */
export function interruptionStarted(s: InterruptionState, playing: boolean, now: number): InterruptionState {
  if (s.active) return s
  const justPaused = s.systemPauseAt !== null && now - s.systemPauseAt <= SYSTEM_PAUSE_WINDOW_MS
  return { active: true, resume: playing || justPaused, systemPauseAt: null }
}

/** The element paused and the user did not ask for it */
export function pausedBySystem(s: InterruptionState, now: number): InterruptionState {
  return s.active ? { ...s, resume: true } : { ...s, systemPauseAt: now }
}

/** The user (or the app on purpose) paused, played, changed track or stopped: never resume afterwards */
export function intentChanged(s: InterruptionState): InterruptionState {
  return { ...s, resume: false, systemPauseAt: null }
}

/** The interruption ended; `resume` says whether to start playing again. Ending without a start does nothing. */
export function interruptionEnded(s: InterruptionState): { state: InterruptionState; resume: boolean } {
  return { state: idleInterruption(), resume: s.active && s.resume }
}
