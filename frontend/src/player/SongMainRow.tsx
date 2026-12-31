/** The song's main buttons: shuffle, previous, play, next, repeat */
import { Loader2, Pause, Play, Repeat, Repeat1, Shuffle, SkipBack, SkipForward } from 'lucide-react'
import clsx from 'clsx'
import { cycleRepeat, next, previous, toggle, toggleShuffle } from './player'
import { useMusicStore } from './useMusicStore'

export default function SongMainRow() {
  const playing = useMusicStore(s => s.playing)
  const loading = useMusicStore(s => s.loading)
  const shuffle = useMusicStore(s => s.shuffle)
  const repeat = useMusicStore(s => s.repeat)
  const RepeatIcon = repeat === 'one' ? Repeat1 : Repeat
  return (
    <div data-testid="song-main-row" className="flex items-center justify-between">
      <button type="button" onClick={toggleShuffle} aria-label="Shuffle" aria-pressed={shuffle}
        className={clsx('rounded-full p-3', shuffle ? 'text-red-400' : 'text-neutral-400 hover:text-primary')}>
        <Shuffle size={20} />
      </button>
      <button type="button" onClick={() => { void previous() }} aria-label="Previous song"
        className="rounded-full p-2 hover:bg-white/10">
        <SkipBack size={28} fill="currentColor" />
      </button>
      <button type="button" onClick={() => { void toggle() }} aria-label={playing ? 'Pause' : 'Play'}
        className="flex h-16 w-16 items-center justify-center rounded-full bg-white text-black hover:scale-105 transition-transform">
        {loading ? <Loader2 size={28} className="animate-spin" />
          : playing ? <Pause size={28} fill="currentColor" /> : <Play size={28} fill="currentColor" className="ml-1" />}
      </button>
      <button type="button" onClick={() => { void next(false) }} aria-label="Next song"
        className="rounded-full p-2 hover:bg-white/10">
        <SkipForward size={28} fill="currentColor" />
      </button>
      <button type="button" onClick={cycleRepeat}
        aria-label={repeat === 'off' ? 'Repeat: off' : repeat === 'all' ? 'Repeat: all' : 'Repeat: this song'}
        className={clsx('rounded-full p-3', repeat !== 'off' ? 'text-red-400' : 'text-neutral-400 hover:text-primary')}>
        <RepeatIcon size={20} />
      </button>
    </div>
  )
}
