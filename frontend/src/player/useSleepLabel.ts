import { useEffect, useState } from 'react'
import { formatRemaining, remainingMs, type SleepTimer } from './sleepTimer'
import { useMusicStore } from './useMusicStore'

/** `short` sits beside the moon icon (null when off); `text` names the queue's button */
export function sleepLabels(sleep: SleepTimer | null, now: number, episode: boolean): { short: string | null; text: string } {
  if (sleep?.mode === 'time') {
    const left = formatRemaining(remainingMs(sleep, now))
    return { short: left, text: left }
  }
  if (sleep?.mode === 'track') return { short: 'End', text: episode ? 'End of episode' : 'End of song' }
  return { short: null, text: 'Sleep timer' }
}

export function useSleepLabel(episode = false) {
  const sleep = useMusicStore(s => s.sleep)
  const [now, setNow] = useState(() => Date.now())

  // The minutes left tick down while a timed sleep runs
  useEffect(() => {
    if (sleep?.mode !== 'time') return
    setNow(Date.now())
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [sleep])

  return { sleep, ...sleepLabels(sleep, now, episode) }
}
