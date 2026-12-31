/*
 * The record of the lock-screen sound test (#245): what happened during one
 * run, and what it means in plain words. See LockSoundTest.tsx.
 */

/** A: the sound starts when the page is hidden. B: it already runs, muted. */
export type Method = 'A' | 'B'

export interface LogLine { ms: number; what: string }

export interface Run {
  method: Method
  date: string
  app: 'Home Screen app' | 'Safari'
  version: string
  device: string
  log: LogLine[]
  /** Set once the page was hidden */
  hidden?: { ms: number; videoAt: number; videoWasPaused: boolean }
  /** Set once the page was shown again */
  back?: { awaySeconds: number; soundSeconds: number; soundStillPlaying: boolean; videoResumedByItself: boolean }
  startedAfterMs?: number
  /** Test B: the muted sound was already paused when the page was hidden */
  mutedSoundStopped?: boolean
  refused?: string
  pictureOk?: boolean
  heard?: boolean
}

export const METHOD_NAMES: Record<Method, string> = {
  A: 'Test A: the sound starts at the lock',
  B: 'Test B: the sound already runs, muted',
}

const seconds = (n: number) => `${Math.round(n)} second${Math.round(n) === 1 ? '' : 's'}`

export function describe(run: Run): string[] {
  const { hidden, back } = run
  if (!hidden) return ['The phone has not been locked yet, or it never told the page.']
  const lines: string[] = []

  const videoPause = run.log.find(l => l.what === 'video: pause')
  if (hidden.videoWasPaused) lines.push('The video stopped before the page was told it was hidden.')
  else if (videoPause) lines.push('The page was told it was hidden before the video stopped.')

  if (!back) {
    lines.push('The page did not see you come back. If you did unlock, the phone closed or reloaded the page while it was locked.')
    return lines
  }
  if (back.awaySeconds < 20) lines.push(`You were away for only ${seconds(back.awaySeconds)}. Run it again and wait about a minute.`)

  if (run.mutedSoundStopped) lines.push('The phone had already stopped the muted sound, so the page started it again at the lock, as in test A.')
  if (run.refused) lines.push(`The phone refused to start the sound (${run.refused}).`)
  if (run.method === 'A' && run.startedAfterMs !== undefined) {
    lines.push(`The sound reported that it started ${(run.startedAfterMs / 1000).toFixed(1)} s after the page was hidden.`)
  }
  // A second of slack: hiding and showing the page each take a moment
  if (back.soundSeconds < 1) lines.push('The sound did not play while you were away.')
  else lines.push(`The sound played ${seconds(back.soundSeconds)} of the ${seconds(back.awaySeconds)} you were away.`)
  lines.push(back.soundStillPlaying ? 'It was still playing when you came back.' : 'It was not playing any more when you came back.')

  if (back.videoResumedByItself) lines.push('The phone started the video again by itself.')
  if (run.pictureOk !== undefined) {
    lines.push(run.pictureOk ? 'The picture came back at the right place.' : 'The picture did not come back at the right place.')
  }
  if (run.heard !== undefined) lines.push(run.heard ? 'You heard the low beeps while locked.' : 'You did not hear the low beeps while locked.')
  return lines
}
