/** The bar for a song or episode on another device: a tap opens the Devices sheet */
import { Loader2, Music2, Pause, Play } from 'lucide-react'
import { useConnectStore, selectRemoteAudio } from '../../connect/useConnectStore'
import { useAudioCommand } from '../../connect/useAudioCommand'
import { DeviceIcon } from '../../connect/DevicePicker'
import { setConnectOpen } from '../../player/player'
import { thumbnailUrl } from '../../utils/playback'

export default function SoundBar({ clear }: { clear: string }) {
  const device = useConnectStore(s => selectRemoteAudio(s))
  const { send, busy, error } = useAudioCommand(device)
  const audio = device?.audio
  if (!device || !audio) return null
  const { item, playing } = audio
  const where = `${playing ? 'Playing' : 'Paused'} on ${device.name}`
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`${where}. Open Devices`}
      onClick={() => setConnectOpen(true)}
      onKeyDown={e => { if (e.key === 'Enter') setConnectOpen(true) }}
      className={`shrink-0 flex items-center gap-3 border-t border-neutral-800 bg-neutral-900 px-3 py-2 cursor-pointer ${clear}`}
    >
      {item.thumbnailUrl
        ? <img src={thumbnailUrl(item.thumbnailUrl)} alt="" className="h-10 w-10 rounded object-cover shrink-0" />
        : <div className="h-10 w-10 rounded bg-neutral-800 shrink-0 flex items-center justify-center"><Music2 size={18} /></div>}
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium truncate">{item.title || (item.kind === 'episode' ? 'Episode' : 'Song')}</p>
        <p className="text-xs text-red-400 truncate flex items-center gap-1">
          <DeviceIcon kind={device.kind} size={12} /> <span className="truncate">{error ?? where}</span>
        </p>
      </div>
      <button type="button" aria-label={playing ? 'Pause' : 'Play'} aria-busy={busy} disabled={busy}
        onClick={e => { e.stopPropagation(); send(playing ? 'pause' : 'play') }}
        onKeyDown={e => e.stopPropagation()}
        className="p-2 rounded-full hover:bg-neutral-800">
        {busy ? <Loader2 size={20} className="animate-spin" />
          : playing ? <Pause size={20} fill="currentColor" /> : <Play size={20} fill="currentColor" />}
      </button>
    </div>
  )
}
