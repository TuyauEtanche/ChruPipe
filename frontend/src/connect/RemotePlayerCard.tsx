/** Shown in place of the player while this video plays on another device */
import { MonitorSpeaker, Smartphone } from 'lucide-react'
import { connectApi } from '../api/client'
import { useConnectStore } from './useConnectStore'
import RemoteControls, { type RemoteNext } from './RemoteControls'
import BlockedNotice from './BlockedNotice'
import { DeviceIcon } from './DevicePicker'
import type { ConnectDevice } from './types'

export default function RemotePlayerCard({ device, onPickDevice, next }: {
  device: ConnectDevice
  onPickDevice: () => void
  next?: RemoteNext | null
}) {
  const playback = useConnectStore(s => s.playback)
  const myId = useConnectStore(s => s.deviceId)
  const video = playback?.video

  return (
    <div className="relative h-full w-full overflow-hidden bg-neutral-950">
      {video?.thumbnailUrl && (
        <img src={video.thumbnailUrl} alt="" className="absolute inset-0 h-full w-full object-cover opacity-25 blur-sm" />
      )}
      <div className="relative h-full flex flex-col justify-center gap-3 p-4 sm:p-8 max-w-lg mx-auto">
        <p className="text-center text-sm text-red-400 flex items-center justify-center gap-2">
          <DeviceIcon kind={device.kind} size={16} /> Playing on {device.name}
        </p>
        {playback?.blocked && <BlockedNotice deviceName={device.name} />}
        <RemoteControls compact next={next} />
        <div className="flex justify-center gap-2">
          <button
            onClick={() => connectApi.transfer(myId).catch(() => {})}
            className="flex items-center gap-1.5 rounded-full bg-neutral-800 hover:bg-neutral-700 px-3 py-1.5 text-xs"
          >
            <Smartphone size={14} /> Play here instead
          </button>
          <button onClick={onPickDevice}
            className="flex items-center gap-1.5 rounded-full bg-neutral-800 hover:bg-neutral-700 px-3 py-1.5 text-xs">
            <MonitorSpeaker size={14} /> Devices
          </button>
        </div>
      </div>
    </div>
  )
}
