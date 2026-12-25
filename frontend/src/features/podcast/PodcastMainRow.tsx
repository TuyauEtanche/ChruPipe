/** The episode's main buttons: speed, 15 s back, play, 30 s forward, sleep timer */
import { Loader2, Moon, Pause, Play } from 'lucide-react'
import clsx from 'clsx'
import { toggle } from '../../music/player'
import { formatRate } from '../../music/playbackKind'
import { SkipButton } from './PodcastParts'
import { useSleepLabel } from '../../music/useSleepLabel'
import { useMusicStore } from '../../music/useMusicStore'

const side = 'flex h-12 min-w-12 flex-col items-center justify-center rounded-full text-sm font-semibold tabular-nums hover:bg-white/10'

export default function PodcastMainRow({ onSpeed, onSleep }: { onSpeed: () => void; onSleep: () => void }) {
  const playing = useMusicStore(s => s.playing)
  const loading = useMusicStore(s => s.loading)
  const rate = useMusicStore(s => s.rate)
  const sleep = useSleepLabel(true)
  return (
    <div data-testid="podcast-main-row" className="flex items-center justify-between">
      <button type="button" onClick={onSpeed} aria-label={`Speed ${formatRate(rate)}`} aria-haspopup="dialog"
        className={clsx(side, rate !== 1 ? 'text-red-400' : 'text-neutral-200')}>
        {formatRate(rate)}
      </button>
      <SkipButton direction="back" size={34} />
      <button type="button" onClick={() => { void toggle() }} aria-label={playing ? 'Pause' : 'Play'}
        className="flex h-16 w-16 items-center justify-center rounded-full bg-white text-black hover:scale-105 transition-transform">
        {loading ? <Loader2 size={28} className="animate-spin" />
          : playing ? <Pause size={28} fill="currentColor" /> : <Play size={28} fill="currentColor" className="ml-1" />}
      </button>
      <SkipButton direction="forward" size={34} />
      <button type="button" onClick={onSleep} aria-haspopup="dialog"
        aria-label={sleep.short ? `Sleep timer: ${sleep.short}` : 'Sleep timer'}
        className={clsx(side, sleep.sleep ? 'text-red-400' : 'text-neutral-200')}>
        <Moon size={22} />
        {sleep.short && <span className="text-xs">{sleep.short}</span>}
      </button>
    </div>
  )
}
