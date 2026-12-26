/** Controls for the video playing on another device */
import { useEffect, useState } from 'react'
import { Pause, Play, RotateCcw, RotateCw, SkipForward, Subtitles, Volume2, VolumeX } from 'lucide-react'
import clsx from 'clsx'
import { connectApi, queueApi } from '../api/client'
import { useQueue } from '../features/video/queue/queue'
import { useConnectStore } from './useConnectStore'
import { clockTime, livePosition, skipTo } from './position'
import type { ConnectCommand } from './types'

function send(command: ConnectCommand) {
  connectApi.command(command).catch(() => { /* the device went away: the bar updates */ })
}

/** Re-render twice a second while something plays, for the live progress bar */
function useTicker(active: boolean) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(timer)
  }, [active])
  return active ? Date.now() : now
}

export default function RemoteControls({ compact = false }: { compact?: boolean }) {
  const playback = useConnectStore(s => s.playback)
  const serverOffset = useConnectStore(s => s.serverOffset)
  const activeDeviceId = useConnectStore(s => s.activeDeviceId)
  const { data: queue = [] } = useQueue()
  const now = useTicker(Boolean(playback?.playing))
  const [dragging, setDragging] = useState<number | null>(null)
  if (!playback?.video) return null

  const duration = playback.video.duration ?? 0
  const position = dragging ?? livePosition(playback, now, serverOffset)
  const playing = playback.playing

  return (
    <div className="space-y-3">
      {duration > 0 && (
        <div>
          <input
            type="range"
            aria-label="Position"
            min={0}
            max={duration}
            step={1}
            value={Math.min(position, duration)}
            onChange={e => setDragging(Number(e.target.value))}
            onPointerUp={() => { if (dragging != null) { send({ type: 'seek', position: dragging }); setDragging(null) } }}
            onKeyUp={() => { if (dragging != null) { send({ type: 'seek', position: dragging }); setDragging(null) } }}
            className="w-full accent-red-600"
          />
          <div className="flex justify-between text-[11px] text-neutral-400 font-mono">
            <span>{clockTime(position)}</span>
            <span>{clockTime(duration)}</span>
          </div>
        </div>
      )}

      <div className="flex items-center justify-center gap-6">
        <button aria-label="Back 10 seconds" onClick={() => send({ type: 'seek', position: skipTo(position, -10, duration) })}
          className="p-2 rounded-full hover:bg-neutral-800">
          <RotateCcw size={compact ? 20 : 24} />
        </button>
        <button aria-label={playing ? 'Pause' : 'Play'} onClick={() => send({ type: playing ? 'pause' : 'play' })}
          className="p-3 rounded-full bg-white text-black hover:scale-105 transition-transform">
          {playing ? <Pause size={compact ? 22 : 28} fill="currentColor" /> : <Play size={compact ? 22 : 28} fill="currentColor" />}
        </button>
        <button aria-label="Forward 10 seconds" onClick={() => send({ type: 'seek', position: skipTo(position, 10, duration) })}
          className="p-2 rounded-full hover:bg-neutral-800">
          <RotateCw size={compact ? 20 : 24} />
        </button>
        {queue.length > 0 && activeDeviceId && (
          <button aria-label={`Next: ${queue[0].video.title}`} title={`Next: ${queue[0].video.title}`}
            onClick={() => queueApi.next(activeDeviceId).catch(() => {})}
            className="p-2 rounded-full hover:bg-neutral-800">
            <SkipForward size={compact ? 20 : 24} />
          </button>
        )}
      </div>

      <div className="flex items-center gap-3">
        <button aria-label={playback.muted || playback.volume === 0 ? 'Unmute' : 'Mute'}
          onClick={() => send({ type: 'volume', volume: playback.muted || playback.volume === 0 ? 1 : 0 })}
          className="p-1.5 rounded-full hover:bg-neutral-800 text-neutral-300">
          {playback.muted || playback.volume === 0 ? <VolumeX size={18} /> : <Volume2 size={18} />}
        </button>
        <input
          type="range"
          aria-label="Volume"
          min={0}
          max={1}
          step={0.05}
          defaultValue={playback.muted ? 0 : playback.volume}
          key={`${playback.volume}-${playback.muted}`}
          onPointerUp={e => send({ type: 'volume', volume: Number((e.target as HTMLInputElement).value) })}
          onKeyUp={e => send({ type: 'volume', volume: Number((e.target as HTMLInputElement).value) })}
          className="flex-1 accent-red-600"
        />
        <button aria-label={playback.captions ? 'Turn captions off' : 'Turn captions on'} aria-pressed={playback.captions}
          onClick={() => send({ type: 'captions', captions: !playback.captions })}
          className={clsx('p-1.5 rounded-full hover:bg-neutral-800', playback.captions ? 'text-red-400' : 'text-neutral-300')}>
          <Subtitles size={18} />
        </button>
      </div>
    </div>
  )
}
