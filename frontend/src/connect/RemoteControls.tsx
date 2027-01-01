/** Controls for the video playing on another device */
import { Pause, Play, RotateCcw, RotateCw, SkipForward, Subtitles, Volume2, VolumeX } from 'lucide-react'
import clsx from 'clsx'
import { connectApi } from '../api/client'
import { useConnectStore } from './useConnectStore'
import { livePosition, skipTo } from './position'
import SeekBar from './SeekBar'
import { useTicker } from './useTicker'
import type { ConnectCommand } from './types'

function send(command: ConnectCommand) {
  connectApi.command(command).catch(() => { /* the device went away: the bar updates */ })
}

export interface RemoteNext {
  title: string
  play: () => void
}

export default function RemoteControls({ compact = false, next }: { compact?: boolean; next?: RemoteNext | null }) {
  const playback = useConnectStore(s => s.playback)
  const serverOffset = useConnectStore(s => s.serverOffset)
  const now = useTicker(Boolean(playback?.playing))
  if (!playback?.video) return null

  const duration = playback.video.duration ?? 0
  const position = livePosition(playback, now, serverOffset)
  const playing = playback.playing

  return (
    <div className="space-y-3">
      {duration > 0 && <SeekBar position={position} duration={duration} onSeek={to => send({ type: 'seek', position: to })} />}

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
        {next && (
          <button aria-label={`Next: ${next.title}`} title={`Next: ${next.title}`}
            onClick={next.play}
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
