/** Under the main buttons, for songs and episodes: where it plays, and the queue */
import { ListMusic } from 'lucide-react'
import clsx from 'clsx'
import { useConnectStore } from '../connect/useConnectStore'
import { thisDeviceLabel } from './connectSheetState'
import { DevicesButton } from './DevicesButton'
import { useMusicStore } from './useMusicStore'

/**
 * An episode has no shuffle or repeat button, so while either is on the queue button says so (red): otherwise an
 * episode could repeat with no visible reason.
 */
export function queueButtonState(episode: boolean, shuffle: boolean, repeatOn: boolean): { on: boolean; label: string } {
  const on = episode && (shuffle || repeatOn)
  const why = shuffle && repeatOn ? 'Shuffle and repeat are on' : shuffle ? 'Shuffle is on' : 'Repeat is on'
  return { on, label: on ? `Show the queue. ${why}` : 'Show the queue' }
}

export default function PlayerBottomRow({ episode, onQueue }: { episode: boolean; onQueue: () => void }) {
  const shuffle = useMusicStore(s => s.shuffle)
  const repeat = useMusicStore(s => s.repeat)
  const deviceName = useConnectStore(s => s.deviceName)
  const queue = queueButtonState(episode, shuffle, repeat !== 'off')
  return (
    <div className="flex items-center justify-between gap-3">
      <DevicesButton label={thisDeviceLabel(deviceName)} size={20}
        className="flex min-h-11 min-w-0 items-center gap-2 rounded-full px-2 hover:bg-white/10" />
      <button type="button" onClick={onQueue} aria-label={queue.label} aria-haspopup="dialog"
        className={clsx('flex h-11 w-11 shrink-0 items-center justify-center rounded-full hover:bg-white/10', queue.on && 'text-red-400')}>
        <ListMusic size={22} />
      </button>
    </div>
  )
}
