/**
 * Sleep timer: stops playback after some minutes, or at the end of what's
 * playing. Written as a small controller with injectable clock and timers so
 * it can be tested without audio (sleepTimer.test.ts); player.ts wires it up.
 *
 * Rules:
 *  - 'time' counts wall-clock time (it keeps counting while paused) and
 *    fires once, then clears itself.
 *  - 'track' means "the end of whatever is playing": changing track by hand
 *    moves it to the new track, so it never goes stale.
 *  - Stopping or clearing the queue, or turning it off, cancels it. It is not
 *    saved across reloads.
 */
export type SleepTimer =
  | { mode: 'time'; endsAt: number }
  | { mode: 'track'; trackId: string | null }

/** Choices offered in the UI, in minutes */
export const SLEEP_MINUTES = [5, 10, 15, 30, 45, 60] as const

export function remainingMs(timer: SleepTimer | null, now: number): number {
  return timer?.mode === 'time' ? Math.max(0, timer.endsAt - now) : 0
}

export function sleepExpired(timer: SleepTimer | null, now: number): boolean {
  return timer?.mode === 'time' && now >= timer.endsAt
}

/** "12:05" or "1:02:05" for the countdown */
export function formatRemaining(ms: number): string {
  const total = Math.ceil(Math.max(0, ms) / 1000)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`
}

export interface SleepDeps {
  now: () => number
  setTimer: (fn: () => void, ms: number) => unknown
  clearTimer: (handle: unknown) => void
  /** Time ran out: pause playback */
  onFire: () => void
  /** The timer changed (for the store / UI) */
  onChange: (timer: SleepTimer | null) => void
}

export interface SleepController {
  readonly timer: SleepTimer | null
  startIn(minutes: number): void
  startAtTrackEnd(currentTrackId: string | null): void
  cancel(): void
  /** A different track is now current */
  trackChanged(trackId: string | null): void
  /**
   * The current track ended by itself. Returns true when that should stop
   * playback (and clears the timer); false when nothing is armed for it.
   */
  trackEnded(): boolean
  /** Call from a frequent event or after the page wakes: fires if overdue */
  check(): void
}

export function createSleepController(deps: SleepDeps): SleepController {
  let timer: SleepTimer | null = null
  let handle: unknown = null

  const stopHandle = () => {
    if (handle !== null) { deps.clearTimer(handle); handle = null }
  }
  const apply = (t: SleepTimer | null) => {
    timer = t
    deps.onChange(t)
  }
  const fire = () => {
    handle = null
    if (!sleepExpired(timer, deps.now())) return
    apply(null)
    deps.onFire()
  }

  return {
    get timer() { return timer },
    startIn(minutes) {
      stopHandle()
      if (!Number.isFinite(minutes) || minutes <= 0) { apply(null); return }
      const ms = minutes * 60_000
      apply({ mode: 'time', endsAt: deps.now() + ms })
      handle = deps.setTimer(fire, ms)
    },
    startAtTrackEnd(currentTrackId) {
      stopHandle()
      apply({ mode: 'track', trackId: currentTrackId })
    },
    cancel() {
      stopHandle()
      if (timer) apply(null)
    },
    trackChanged(trackId) {
      if (timer?.mode === 'track' && timer.trackId !== trackId) apply({ mode: 'track', trackId })
    },
    trackEnded() {
      if (timer?.mode !== 'track') return false
      apply(null)
      return true
    },
    check() {
      if (sleepExpired(timer, deps.now())) { stopHandle(); fire() }
    },
  }
}
