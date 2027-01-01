/** Opens the Connect sheet; red while another of your devices is connected */
import { MonitorSpeaker } from 'lucide-react'
import clsx from 'clsx'
import { useConnectStore } from '../connect/useConnectStore'
import { setConnectOpen } from './player'
import { hasOtherDevices } from './connectSheetState'
import { devicesPlaying } from '../connect/twoDevices'

export function DevicesButton({ className, size, label }: { className: string; size: number; label?: string }) {
  const lit = useConnectStore(s => hasOtherDevices(s.enabled, s.connected, s.devices, s.deviceId))
  const playing = useConnectStore(devicesPlaying)
  return (
    <button type="button" onClick={() => setConnectOpen(true)} aria-label="Devices" title="Devices"
      className={clsx(className, lit ? 'text-red-400' : 'text-neutral-300')}>
      <MonitorSpeaker size={size} />
      {label && <span className="truncate text-xs">{playing > 1 ? `${playing} devices playing` : label}</span>}
    </button>
  )
}
