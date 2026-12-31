/** Podcast speed: all the choices at once, instead of stepping through them */
import clsx from 'clsx'
import BottomSheet from '../components/ui/BottomSheet'
import { setRate } from './player'
import { RATES, formatRate } from './playbackKind'
import { useMusicStore } from './useMusicStore'

export default function SpeedSheet({ onClose }: { onClose: () => void }) {
  const rate = useMusicStore(s => s.rate)
  return (
    <BottomSheet onClose={onClose} label="Speed" zClass="z-[60]"
      className="w-full rounded-t-2xl bg-neutral-900 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:w-96 sm:rounded-2xl">
      {close => (
        <>
          <h2 className="text-base font-bold">Speed</h2>
          <p className="pb-3 pt-1 text-xs text-neutral-400">For podcasts only. Music always plays at normal speed.</p>
          <div className="grid grid-cols-3 gap-2">
            {RATES.map(r => (
              <button key={r} type="button" aria-pressed={r === rate} onClick={() => { setRate(r); close() }}
                className={clsx('min-h-12 rounded-lg text-sm font-semibold tabular-nums',
                  r === rate ? 'bg-red-600 text-white' : 'bg-neutral-800 hover:bg-neutral-700')}>
                {formatRate(r)}
              </button>
            ))}
          </div>
        </>
      )}
    </BottomSheet>
  )
}
