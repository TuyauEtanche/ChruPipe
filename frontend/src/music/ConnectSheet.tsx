/**
 * ChruPipe Music's Connect sheet, opened from the devices button on the mini
 * player and the full player: this device and what it's playing, your other
 * devices, and (in Safari) AirPlay and Bluetooth speakers. It replaces the
 * "devices connected" bar on the Music side.
 */
import { useEffect } from 'react'
import { Bluetooth, Pause, Play, X } from 'lucide-react'
import clsx from 'clsx'
import { connectApi } from '../api/client'
import { useConnectStore } from '../connect/useConnectStore'
import { DeviceIcon } from '../connect/DevicePicker'
import { canPickSpeaker, pickSpeaker, setConnectOpen } from './player'
import { selectCurrentTrack, useMusicStore } from './useMusicStore'
import { otherDevices, thisDeviceLabel } from './connectSheetState'

export default function ConnectSheet() {
  const open = useMusicStore(s => s.connectOpen)
  const track = useMusicStore(selectCurrentTrack)
  const enabled = useConnectStore(s => s.enabled)
  const devices = useConnectStore(s => s.devices)
  const myId = useConnectStore(s => s.deviceId)
  const myName = useConnectStore(s => s.deviceName)
  const myKind = useConnectStore(s => s.deviceKind)
  const activeId = useConnectStore(s => s.activeDeviceId)
  const playback = useConnectStore(s => s.playback)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setConnectOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  if (!open) return null
  const close = () => setConnectOpen(false)
  const others = enabled ? otherDevices(devices, myId, activeId, playback) : []
  const speakers = canPickSpeaker()

  return (
    <div className="fixed inset-0 z-[120] flex items-end justify-center bg-black/60 sm:items-center" onClick={close}>
      <div role="dialog" aria-label="Connect"
        className="w-full rounded-t-3xl bg-neutral-900 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl sm:max-w-md sm:rounded-3xl"
        onClick={e => e.stopPropagation()}>
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-neutral-700 sm:hidden" />
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-xl font-bold">Connect</h2>
          <button type="button" onClick={close} aria-label="Close" className="rounded-full p-1.5 text-neutral-400 hover:bg-neutral-800">
            <X size={20} />
          </button>
        </div>

        {/* This device */}
        <div className="flex items-center gap-4 rounded-2xl bg-neutral-800 p-4" data-testid="this-device">
          <span className="min-w-0 flex-1">
            <span className="block text-xl font-bold">{thisDeviceLabel(myName)}</span>
            <span className="block truncate text-sm text-red-400">
              {track ? `${track.title} — ${track.artist}` : 'Music plays here'}
            </span>
          </span>
          <span className="shrink-0 text-red-400"><DeviceIcon kind={myKind} size={36} /></span>
        </div>

        {/* Your other devices */}
        <div className="mt-4">
          {others.length > 0 && (
            <ul className="space-y-1">
              {others.map(({ device, detail, hasVideo }) => (
                <li key={device.id} className="flex items-center gap-3 rounded-xl px-2 py-2.5">
                  <span className={clsx(hasVideo ? 'text-red-400' : 'text-neutral-300')}><DeviceIcon kind={device.kind} size={22} /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{device.name}</span>
                    <span className={clsx('block truncate text-xs', hasVideo ? 'text-red-400' : 'text-neutral-400')}>{detail}</span>
                  </span>
                  {hasVideo && playback && (
                    <button type="button"
                      onClick={() => { connectApi.command({ type: playback.playing ? 'pause' : 'play' }).catch(() => {}) }}
                      aria-label={playback.playing ? `Pause on ${device.name}` : `Play on ${device.name}`}
                      className="rounded-full p-2 hover:bg-neutral-800">
                      {playback.playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          <p className="px-2 pt-2 text-xs text-neutral-400">
            {!enabled ? 'Your other devices are hidden: device connections are turned off in Settings.'
              : others.length === 0 ? 'Open StaveCast on another device signed in to your profile and it shows up here.'
              : 'Music plays on this device. Videos can be sent to your other devices from the video player.'}
          </p>
        </div>

        {speakers && (
          <button type="button" onClick={pickSpeaker}
            className="mt-4 flex w-full items-center justify-center gap-2 rounded-2xl bg-neutral-800 py-3.5 text-sm font-medium hover:bg-neutral-700">
            <Bluetooth size={18} /> Bluetooth & AirPlay
          </button>
        )}
      </div>
    </div>
  )
}
