/** "Play on one device at a time", at the top of the Devices sheets (#162) */
import clsx from 'clsx'
import { useConnectStore } from './useConnectStore'
import { syncedValues } from './syncedValues'
import { pauseOthers } from './twoDevicesActions'
import { playingOn } from './twoDevices'

export default function OneDeviceSwitch() {
  const enabled = useConnectStore(s => s.enabled)
  const together = syncedValues.useSyncedValue('playback.together')
  const playsHere = useConnectStore(s => s.devices.some(d => d.id === s.deviceId && !!playingOn(d)))
  if (!enabled) return null
  const on = together === 'one'
  const toggle = () => {
    syncedValues.set('playback.together', on ? 'both' : 'one')
    if (!on && playsHere) pauseOthers()
  }
  return (
    <button type="button" role="switch" aria-checked={on} aria-label="Play on one device at a time" onClick={toggle}
      className="mb-3 flex min-h-11 w-full items-center gap-3 rounded-2xl bg-neutral-800 px-4 py-3 text-left">
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-bold">Play on one device at a time</span>
        <span className="block text-xs text-neutral-400">
          {on ? 'On. Starting something on one device pauses the others.'
            : together === 'both' ? 'Off. Your devices can play at the same time.'
            : 'Off. You will be asked when two devices play.'}
        </span>
      </span>
      <span aria-hidden="true" className={clsx('flex h-6 w-11 shrink-0 rounded-full p-0.5', on ? 'justify-end bg-red-600' : 'justify-start bg-neutral-600')}>
        <span className="h-5 w-5 rounded-full bg-white" />
      </span>
    </button>
  )
}
