/** Spotify-style device list: pick where the video plays */
import { Laptop, Smartphone, Tablet, Tv, Volume2, X } from 'lucide-react'
import clsx from 'clsx'
import { useState } from 'react'
import { apiErrorMessage, connectApi } from '../api/client'
import BottomSheet from '../components/ui/BottomSheet'
import { useConnectStore } from './useConnectStore'
import type { ConnectDevice } from './types'
import OneDeviceSwitch from './OneDeviceSwitch'
import { playingOn } from './twoDevices'

const icons = { computer: Laptop, phone: Smartphone, tablet: Tablet, tv: Tv }

export function DeviceIcon({ kind, size = 18 }: { kind: ConnectDevice['kind']; size?: number }) {
  const Icon = icons[kind] ?? Laptop
  return <Icon size={size} aria-hidden="true" />
}

/** [from]: the device whose video is to move (the watch page's own); else the active one's */
export default function DevicePicker({ onClose, from }: { onClose: () => void; from?: string }) {
  const devices = useConnectStore(s => s.devices)
  const myId = useConnectStore(s => s.deviceId)
  const playback = useConnectStore(s => s.playback)
  const activeId = useConnectStore(s => s.activeDeviceId)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  // This device first, then the others
  const sorted = [...devices].sort((a, b) => Number(b.id === myId) - Number(a.id === myId))

  const choose = async (device: ConnectDevice, close: () => void) => {
    if (device.id === activeId && (!from || device.id === from)) return close()
    setBusy(device.id)
    setError(null)
    try {
      await connectApi.transfer(device.id, undefined, from)
      useConnectStore.getState().setPicked(device.id)
      close()
    } catch (e) {
      setError(apiErrorMessage(e, "Couldn't switch devices"))
    } finally {
      setBusy(null)
    }
  }

  return (
    <BottomSheet onClose={onClose} label="Choose a device" zClass="z-[110]"
      className="w-full sm:max-w-sm rounded-t-2xl sm:rounded-2xl bg-neutral-900 border border-neutral-800 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
      {close => (<>
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-base font-semibold">Play on</h2>
          <button onClick={close} aria-label="Close" className="p-1.5 rounded-full hover:bg-neutral-800 text-neutral-400">
            <X size={18} />
          </button>
        </div>
        <OneDeviceSwitch />
        <ul className="space-y-1">
          {sorted.map(device => {
            const active = device.id === activeId
            const mine = device.id === myId
            // Its live connection is gone while its sound plays
            const away = !mine && !!device.away
            const playing = mine ? null : playingOn(device)
            const sound = playing?.kind === 'sound' ? (device.audio!.item.kind === 'episode' ? 'Playing an episode' : 'Playing a song') : null
            return (
              <li key={device.id}>
                <button
                  onClick={() => choose(device, close)}
                  disabled={busy !== null || away}
                  className={clsx(
                    'w-full flex items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors',
                    active ? 'bg-red-600/15 text-red-400' : 'hover:bg-neutral-800 disabled:opacity-50 disabled:hover:bg-transparent',
                  )}
                >
                  <DeviceIcon kind={device.kind} />
                  <span className="flex-1 min-w-0">
                    <span className="block text-sm font-medium truncate">
                      {device.id === myId ? 'This device' : device.name}
                    </span>
                    <span className="block text-xs text-neutral-400 truncate">
                      {mine ? device.name : away ? "Can't be reached for videos right now" : sound
                        ?? (active ? (playback?.video ? 'Playing now' : 'Selected') : 'Connected')}
                    </span>
                  </span>
                  {active && <Volume2 size={16} aria-label="Playing here" />}
                  {busy === device.id && <span className="text-xs text-neutral-400">Switching…</span>}
                </button>
              </li>
            )
          })}
        </ul>
        {!playback?.video && devices.length > 1 && (
          <p className="mt-3 text-xs text-neutral-400">
            Pick a device and the next video you open plays there.
          </p>
        )}
        {devices.length <= 1 && (
          <p className="mt-3 text-xs text-neutral-400">
            Open StaveCast on another device signed in to your profile and it shows up here.
          </p>
        )}
        {error && <p className="mt-3 text-xs text-red-400">{error}</p>}
      </>)}
    </BottomSheet>
  )
}
