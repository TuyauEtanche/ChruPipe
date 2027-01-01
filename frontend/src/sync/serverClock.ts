/**
 * How far this device's clock is from the server's, so that devices can start something at the same moment.
 * Each question to the server gives a sample; the one that travelled fastest is the most exact.
 */
const KEPT = 10
export const JOIN_SAMPLES = 5

interface Sample { offset: number; roundTrip: number }

export function createServerClock(localNow: () => number = Date.now) {
  let samples: Sample[] = []

  /** One answer: sent and received in this device's time, [serverTime] in the server's */
  function add(sentAt: number, serverTime: number, receivedAt: number) {
    const roundTrip = receivedAt - sentAt
    if (roundTrip < 0 || !Number.isFinite(serverTime)) return
    samples = [...samples, { offset: serverTime - (sentAt + receivedAt) / 2, roundTrip }].slice(-KEPT)
  }

  const offset = () => samples.reduce<Sample | null>(
    (best, sample) => (!best || sample.roundTrip < best.roundTrip ? sample : best), null)?.offset ?? 0

  /** Several questions in a row. One that fails gives no sample. */
  async function measure(ask: () => Promise<{ serverTime: number }>, count = JOIN_SAMPLES) {
    for (let i = 0; i < count; i++) {
      const sentAt = localNow()
      try {
        const { serverTime } = await ask()
        add(sentAt, serverTime, localNow())
      } catch { /* offline: the next answer helps */ }
    }
  }

  const reset = () => { samples = [] }

  /** A hidden page's clock and timers can't be trusted afterwards: start over, and measure again */
  function watchVisibility(ask: () => Promise<{ serverTime: number }>) {
    const onChange = () => {
      if (document.visibilityState === 'hidden') reset()
      else void measure(ask)
    }
    document.addEventListener('visibilitychange', onChange)
    return () => document.removeEventListener('visibilitychange', onChange)
  }

  return {
    add, measure, reset, watchVisibility, offset,
    known: () => samples.length > 0,
    now: () => localNow() + offset(),
  }
}
