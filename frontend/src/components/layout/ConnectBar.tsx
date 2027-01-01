/**
 * Connection bar at the bottom of the app (like Spotify's), shown whenever
 * two or more of your devices are connected: "Playing on Chrome on Windows"
 * (tap for the full remote), "Connected to …", "Playing on this device" or
 * "2 devices connected" (tap to pick a device). See selectBarMode. A song or
 * episode on another device has its own bar (SoundBar), on both sides.
 */
import { useState } from 'react'
import { useLocation } from 'react-router-dom'
import { ChevronDown, MonitorSpeaker, Pause, Play } from 'lucide-react'
import { connectApi } from '../../api/client'
import { selectBarMode, selectRemoteActive, useConnectStore, type BarMode } from '../../connect/useConnectStore'
import { useModeStore, type AppMode } from '../../mode/appMode'
import { hasTabs } from '../../mode/sides'
import RemoteControls from '../../connect/RemoteControls'
import BlockedNotice from '../../connect/BlockedNotice'
import { othersPlaying } from '../../connect/twoDevices'
import { setConnectOpen } from '../../player/player'
import QueuePanel from '../../features/video/queue/QueuePanel'
import { useRemoteNext } from '../../features/video/queue/queue'
import { useBottomBanner } from './bottomBanner'
import SoundBar from './SoundBar'
import DevicePicker, { DeviceIcon } from '../../connect/DevicePicker'
import BottomSheet from '../ui/BottomSheet'

/** ChruPipe Music has no bar: its devices button opens the Connect sheet */
export function showsConnectBar(appMode: AppMode, barMode: BarMode | null): boolean {
  return barMode !== null && appMode !== 'music'
}

/** Only in the open sheet, so that the app doesn't read the video queue until it's needed */
function QueuedRemoteControls() {
  return <RemoteControls next={useRemoteNext()} />
}

export default function ConnectBar() {
  const barMode = useConnectStore(selectBarMode)
  const appMode = useModeStore(s => s.mode)
  const banner = useBottomBanner()
  // With a tab bar under it on phones, the bar leaves the home indicator to that
  const clear = hasTabs(appMode) ? 'md:pb-[max(0.5rem,env(safe-area-inset-bottom))]' : 'pb-[max(0.5rem,env(safe-area-inset-bottom))]'
  const mode = showsConnectBar(appMode, barMode) && banner === 'connect' ? barMode : null
  const remote = useConnectStore(selectRemoteActive)
  const playback = useConnectStore(s => s.playback)
  const devices = useConnectStore(s => s.devices)
  const myId = useConnectStore(s => s.deviceId)
  const [open, setOpen] = useState(false)
  const [picker, setPicker] = useState(false)
  const location = useLocation()

  // One picker at one place in the tree, whatever the bar shows: a transfer changes the bar, and a picker that
  // remounted then would lose its closing and stay open
  return (
    <>
      {bar()}
      {picker && <DevicePicker onClose={() => setPicker(false)} />}
    </>
  )

  function bar() {
    if (banner === 'sound') return <SoundBar clear={clear} />
    if (!mode) return null
    const video = playback?.video

    if (mode === 'several') {
      const others = othersPlaying({ enabled: true, connected: true, devices, deviceId: myId, partyDevices: useConnectStore.getState().partyDevices })
      const names = others.length > 1 ? `${others.length} other devices` : others[0]?.name
      return (
        <button onClick={() => setConnectOpen(true)} aria-label={`${others.length + 1} devices playing. Open Devices`}
          className={`shrink-0 w-full flex items-center gap-3 border-t border-neutral-800 bg-neutral-900 px-4 py-2 text-left ${clear}`}>
          <MonitorSpeaker size={18} className="text-red-400" />
          <span className="flex-1 min-w-0">
            <span className="block text-sm truncate text-red-400">{others.length + 1} devices playing</span>
            <span className="block text-xs text-neutral-400 truncate">{names}</span>
          </span>
          <span className="text-xs text-neutral-400 shrink-0">Devices</span>
        </button>
      )
    }

    // Another device is playing this very video and its watch page is open
    // here: the page itself is the remote, so no bar
    if (mode === 'remotePlaying' && video && (location.pathname === `/watch/${video.videoId}` ||
        (video.url && new URLSearchParams(location.search).get('url') === video.url))) return null

    if (mode !== 'remotePlaying' || !remote || !video) {
      const others = devices.filter(d => d.id !== myId)
      const label =
        mode === 'remoteTarget' && remote ? `Connected to ${remote.name}` :
        mode === 'here' ? (playback?.video ? 'Playing on this device' : 'This device is selected') :
        `${devices.length} devices connected`
      const detail =
        mode === 'remoteTarget' ? 'Videos you open play there' :
        others.length === 1 ? `${others[0].name} is also connected` :
        `${others.length} other devices connected`
      return (
        <>
          <button
            onClick={() => setPicker(true)}
            aria-label={`${label}. Choose a device`}
            className={`shrink-0 w-full flex items-center gap-3 border-t border-neutral-800 bg-neutral-900 px-4 py-2 text-left ${clear}`}
          >
            {mode === 'remoteTarget' && remote
              ? <span className="text-red-400"><DeviceIcon kind={remote.kind} /></span>
              : <MonitorSpeaker size={18} className={mode === 'here' ? 'text-red-400' : 'text-neutral-400'} />}
            <span className="flex-1 min-w-0">
              <span className={`block text-sm truncate ${mode === 'idle' ? 'text-neutral-200' : 'text-red-400'}`}>{label}</span>
              <span className="block text-xs text-neutral-400 truncate">{detail}</span>
            </span>
            <span className="text-xs text-neutral-400 shrink-0">Devices</span>
          </button>
        </>
      )
    }

    const toggle = (e: React.MouseEvent) => {
      e.stopPropagation()
      connectApi.command({ type: playback.playing ? 'pause' : 'play' }).catch(() => {})
    }

    return (
      <>
        <div
          role="button"
          tabIndex={0}
          aria-label={`Playing on ${remote.name}. Open the remote`}
          onClick={() => setOpen(true)}
          onKeyDown={e => { if (e.key === 'Enter') setOpen(true) }}
          className={`shrink-0 flex items-center gap-3 border-t border-neutral-800 bg-neutral-900 px-3 py-2 cursor-pointer ${clear}`}
        >
          {video.thumbnailUrl
            ? <img src={video.thumbnailUrl} alt="" className="h-10 w-16 rounded object-cover shrink-0" />
            : <div className="h-10 w-16 rounded bg-neutral-800 shrink-0" />}
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium truncate">{video.title || 'Video'}</p>
            <p className="text-xs text-red-400 truncate flex items-center gap-1">
              <DeviceIcon kind={remote.kind} size={12} /> Playing on {remote.name}
            </p>
          </div>
          <button aria-label={playback.playing ? 'Pause' : 'Play'} onClick={toggle} className="p-2 rounded-full hover:bg-neutral-800">
            {playback.playing ? <Pause size={20} fill="currentColor" /> : <Play size={20} fill="currentColor" />}
          </button>
        </div>

        {open && (
          <BottomSheet onClose={() => setOpen(false)} label="Remote" zClass="z-[105]"
            className="w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl bg-neutral-900 border border-neutral-800 p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
            {close => (<div className="space-y-4">
              <div className="flex items-center justify-between">
                <button aria-label="Close" onClick={close} className="p-1.5 rounded-full hover:bg-neutral-800 text-neutral-400">
                  <ChevronDown size={20} />
                </button>
                <p className="text-xs text-red-400 flex items-center gap-1.5">
                  <DeviceIcon kind={remote.kind} size={14} /> Playing on {remote.name}
                </p>
                <span className="w-8" />
              </div>
              {video.thumbnailUrl && <img src={video.thumbnailUrl} alt="" className="w-full aspect-video rounded-xl object-cover" />}
              <div>
                <p className="font-semibold leading-snug line-clamp-2">{video.title}</p>
                {video.uploader && <p className="text-sm text-neutral-400">{video.uploader}</p>}
              </div>
              {playback.blocked && <BlockedNotice deviceName={remote.name} />}
              <QueuedRemoteControls />
              {/* Its videos play on that device, not here */}
              <QueuePanel compact onPick={picked => {
                connectApi.command({ type: 'load', video: picked, play: true }, remote.id).catch(() => {})
              }} />
              <button onClick={() => setPicker(true)}
                className="w-full flex items-center justify-center gap-2 rounded-xl bg-neutral-800 hover:bg-neutral-700 py-2.5 text-sm">
                <MonitorSpeaker size={16} /> Devices
              </button>
            </div>)}
          </BottomSheet>
        )}
      </>
    )
  }
}
