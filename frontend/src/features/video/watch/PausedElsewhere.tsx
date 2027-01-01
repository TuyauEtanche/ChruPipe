/** Under the player, after another device's start paused this video (#162) */
import type { RefObject } from 'react'
import { MonitorSpeaker } from 'lucide-react'
import { useConnectStore } from '../../../connect/useConnectStore'
import { playingOn } from '../../../connect/twoDevices'
import { formatTrackTime } from '../../../player/queue'
import { startPlaying } from '../../../utils/leader'

export default function PausedElsewhere({ contentKey, playerRef }: { contentKey: string; playerRef: RefObject<HTMLMediaElement> }) {
  const pausedBy = useConnectStore(s => s.pausedBy)
  const device = useConnectStore(s => s.devices.find(d => d.id === s.pausedBy?.deviceId))
  if (!pausedBy || pausedBy.videoId !== contentKey || !device || !playingOn(device)) return null
  return (
    <section aria-label="Paused by another device" className="mt-3 flex items-center gap-3 rounded-2xl bg-neutral-800 px-4 py-3 text-white">
      <MonitorSpeaker size={22} aria-hidden="true" className="shrink-0 text-neutral-300" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">Paused here at {formatTrackTime(playerRef.current?.currentTime ?? 0)}</p>
        <p className="truncate text-xs text-neutral-400">{device.name} is playing</p>
      </div>
      {/* Started inside the tap, as iPhone wants; the server does the rest */}
      <button type="button" onClick={() => { const player = playerRef.current; if (player) startPlaying(player).catch(() => {}) }}
        className="min-h-11 shrink-0 rounded-full bg-neutral-700 px-4 text-sm font-semibold hover:bg-neutral-600">
        Play here
      </button>
    </section>
  )
}
