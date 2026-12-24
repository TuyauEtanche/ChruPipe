/** The sleep timer's choices as a sheet, above the queue */
import BottomSheet from '../components/ui/BottomSheet'
import { cancelSleepTimer, sleepAtEndOfTrack, startSleepTimer } from './player'
import { SLEEP_MINUTES } from './sleepTimer'
import { useMusicStore } from './useMusicStore'

export default function SleepSheet({ episode, onClose }: { episode: boolean; onClose: () => void }) {
  const running = useMusicStore(s => s.sleep != null)
  return (
    <BottomSheet onClose={onClose} label="Sleep timer" zClass="z-[61]"
      className="w-full rounded-t-2xl bg-neutral-900 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:w-96 sm:rounded-2xl">
      {close => {
        const pick = (fn: () => void) => { fn(); close() }
        const choice = 'min-h-12 rounded-lg bg-neutral-800 px-3 text-sm hover:bg-neutral-700'
        return (
          <>
            <h2 className="pb-3 text-base font-bold">Sleep timer</h2>
            <div className="grid grid-cols-3 gap-2">
              {SLEEP_MINUTES.map(m => (
                <button key={m} type="button" onClick={() => pick(() => startSleepTimer(m))} className={choice}>{m} min</button>
              ))}
            </div>
            <button type="button" onClick={() => pick(sleepAtEndOfTrack)} className={`${choice} mt-2 w-full`}>
              End of this {episode ? 'episode' : 'song'}
            </button>
            {running && (
              <button type="button" onClick={() => pick(cancelSleepTimer)} className={`${choice} mt-2 w-full text-red-400`}>Turn off</button>
            )}
          </>
        )
      }}
    </BottomSheet>
  )
}
