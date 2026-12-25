/** Under the main buttons, for songs and episodes: where it plays, and the queue */
import { ListMusic } from 'lucide-react'
import clsx from 'clsx'
import { useConnectStore } from '../connect/useConnectStore'
import { thisDeviceLabel } from './connectSheetState'
import { DevicesButton } from './DevicesButton'
import { useMusicStore } from './useMusicStore'

/**
 * The queue button turns red for what nothing else on the screen shows: an episode has no shuffle or repeat
 * button (it could repeat with no visible reason), and a song has no sleep button (the music would just stop).
 */
export function queueButtonState(
  episode: boolean, shuffle: boolean, repeatOn: boolean, sleepOn: boolean,
): { on: boolean; label: string } {
  const on = episode ? shuffle || repeatOn : sleepOn
  const why = !episode ? 'Sleep timer is on'
    : shuffle && repeatOn ? 'Shuffle and repeat are on' : shuffle ? 'Shuffle is on' : 'Repeat is on'
  return { on, label: on ? `Show the queue. ${why}` : 'Show the queue' }
}

export default function PlayerBottomRow({ episode, onQueue }: { episode: boolean; onQueue: () => void }) {
  const shuffle = useMusicStore(s => s.shuffle)
  const repeat = useMusicStore(s => s.repeat)
  const deviceName = useConnectStore(s => s.deviceName)
  const sleepOn = useMusicStore(s => s.sleep != null)
  const queue = queueButtonState(episode, shuffle, repeat !== 'off', sleepOn)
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
