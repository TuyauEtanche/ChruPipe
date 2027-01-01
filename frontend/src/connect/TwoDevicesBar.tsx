/** "Also playing on (device)": Pause it there, or Keep both (#162). Takes its own space, and no focus. */
import { X } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTwoDevicesBar } from './useTwoDevicesBar'
import { keepBoth, pauseItThere } from './twoDevicesActions'
import { playingOn } from './twoDevices'

const button = 'min-h-11 flex-1 rounded-full bg-neutral-700 px-3 text-sm font-semibold hover:bg-neutral-600'

/** [onChange] opens the Devices sheet, from the message after "Keep both". [otherwise] takes its place while unused. */
export default function TwoDevicesBar({ onChange, className = '', otherwise = null }: {
  onChange: () => void; className?: string; otherwise?: ReactNode
}) {
  const { others, notNow } = useTwoDevicesBar()
  if (others.length === 0) return <>{otherwise}</>
  const several = others.length > 1
  return (
    <section aria-label="Another device is playing"
      className={`shrink-0 rounded-2xl bg-neutral-800 px-3 pb-3 pt-1 text-white ${className}`}>
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">
            Also playing on {several ? `${others.length} devices` : others[0].name}
          </p>
          <p className="truncate text-xs text-neutral-400">{others.map(d => playingOn(d)!.title).join(', ')}</p>
        </div>
        <button type="button" onClick={notNow} aria-label="Not now"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-neutral-400 hover:bg-neutral-700">
          <X size={18} />
        </button>
      </div>
      <div className="mt-1 flex gap-2">
        <button type="button" onClick={pauseItThere} className={button}>{several ? 'Pause them' : 'Pause it there'}</button>
        <button type="button" onClick={() => keepBoth(onChange)} className={button}>Keep both</button>
      </div>
    </section>
  )
}
