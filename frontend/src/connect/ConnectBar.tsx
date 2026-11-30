/**
 * "Playing on Chrome on Windows" bar at the bottom of the app (like
 * Spotify's), shown while another of your devices plays. Tap it for the
 * full remote.
 */
import { useState } from 'react'
import { useLocation } from 'react-router-dom'
import { ChevronDown, MonitorSpeaker, Pause, Play } from 'lucide-react'
import { connectApi } from '../api/client'
import { selectRemoteActive, useConnectStore } from './useConnectStore'
import RemoteControls from './RemoteControls'
import DevicePicker, { DeviceIcon } from './DevicePicker'

export function BlockedNotice({ deviceName }: { deviceName: string }) {
  return (
    <p className="text-xs text-amber-400">
      {deviceName} needs one click on its ChruPipe page before it can play sound. Click anywhere on it, then press play here.
    </p>
  )
}

export default function ConnectBar() {
  const remote = useConnectStore(selectRemoteActive)
  const playback = useConnectStore(s => s.playback)
  const [open, setOpen] = useState(false)
  const [picker, setPicker] = useState(false)
  const location = useLocation()

  const video = playback?.video
  if (!remote || !video) return null
  // The watch page of this same video already shows the remote
  if (location.pathname === `/watch/${video.videoId}` ||
      (video.url && new URLSearchParams(location.search).get('url') === video.url)) return null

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
        className="shrink-0 flex items-center gap-3 border-t border-neutral-800 bg-neutral-900 px-3 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] cursor-pointer"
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
        <div className="fixed inset-0 z-[105] flex items-end sm:items-center justify-center bg-black/60" onClick={() => setOpen(false)}>
          <div
            role="dialog"
            aria-label="Remote"
            className="w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl bg-neutral-900 border border-neutral-800 p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-4"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <button aria-label="Close" onClick={() => setOpen(false)} className="p-1.5 rounded-full hover:bg-neutral-800 text-neutral-400">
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
            <RemoteControls />
            <button onClick={() => setPicker(true)}
              className="w-full flex items-center justify-center gap-2 rounded-xl bg-neutral-800 hover:bg-neutral-700 py-2.5 text-sm">
              <MonitorSpeaker size={16} /> Devices
            </button>
          </div>
        </div>
      )}
      {picker && <DevicePicker onClose={() => setPicker(false)} />}
    </>
  )
}
