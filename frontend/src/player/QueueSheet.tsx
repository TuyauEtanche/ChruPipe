/**
 * Phones: the queue, pulled up from Now Playing. What's playing, what's next
 * and what came before, with Shuffle, Repeat and Sleep timer fixed at the
 * bottom. Rendered inside the player so it takes its dark colours.
 */
import { useState } from 'react'
import { Loader2, Moon, Plus, Repeat, Repeat1, Shuffle, X } from 'lucide-react'
import clsx from 'clsx'
import BottomSheet from '../components/ui/BottomSheet'
import { addSimilarSongs, clearQueue, cycleRepeat, jumpTo, removeFromQueue, setNowPlayingOpen, toggleShuffle } from './player'
import { addToMusicPlaylist } from '../features/music/library'
import { selectCurrentTrack, useMusicStore } from './useMusicStore'
import { useSleepLabel } from './useSleepLabel'
import SleepSheet from './SleepSheet'
import TrackRow from './TrackRow'

const heading = 'text-xs uppercase tracking-wide text-neutral-500'
const textButton = 'min-h-11 text-xs text-neutral-400 hover:text-primary'

export default function QueueSheet({ onClose }: { onClose: () => void }) {
  const track = useMusicStore(selectCurrentTrack)
  const queue = useMusicStore(s => s.queue)
  const index = useMusicStore(s => s.index)
  const shuffle = useMusicStore(s => s.shuffle)
  const repeat = useMusicStore(s => s.repeat)
  const radioLoading = useMusicStore(s => s.radioLoading)
  const [sleepOpen, setSleepOpen] = useState(false)
  const [noneFound, setNoneFound] = useState(false)
  const episode = track?.kind === 'podcast'
  const sleep = useSleepLabel(episode)

  if (!track) return null
  const upcoming = queue.slice(index + 1)
  const earlier = queue.slice(0, Math.max(0, index)).map((t, at) => ({ t, at })).reverse()
  const RepeatIcon = repeat === 'one' ? Repeat1 : Repeat

  const addSimilar = async () => {
    setNoneFound(false)
    setNoneFound(await addSimilarSongs() === 0)
  }
  const fixed = (on: boolean) => clsx(
    'flex min-h-16 flex-col items-center justify-center gap-1 rounded-lg text-xs hover:bg-neutral-800',
    on ? 'text-red-400' : 'text-neutral-300',
  )

  return (
    <>
      <BottomSheet onClose={onClose} label="Queue" zClass="z-[60]"
        className="h-[80dvh] w-full rounded-t-2xl bg-neutral-900 px-3 pt-3 sm:w-[28rem] sm:rounded-2xl"
        bodyClassName="!mb-0 flex flex-1 flex-col !pb-0">
        {close => (
          <>
            <div className="flex-1 shrink-0 pb-24">
              <div className="flex items-center gap-4 px-2">
                <h2 className="flex-1 text-base font-bold">Queue</h2>
                <button type="button" onClick={() => addToMusicPlaylist(queue.slice(index))} className={textButton}>Save as playlist</button>
                <button type="button" onClick={close} aria-label="Close the queue"
                  className="flex h-11 w-11 items-center justify-center rounded-full text-neutral-300 hover:bg-neutral-800">
                  <X size={20} />
                </button>
              </div>

              <p className={clsx(heading, 'px-2 pb-1 pt-2')}>Now playing</p>
              <TrackRow track={track} onPlay={close} />

              <div className="flex items-center justify-between px-2 pt-2">
                <p className={heading}>Up next{upcoming.length ? ` · ${upcoming.length}` : ''}</p>
                {upcoming.length > 0 && (
                  <button type="button" onClick={() => { clearQueue(); setNowPlayingOpen(false) }} className={textButton}>Clear all</button>
                )}
              </div>
              {upcoming.length === 0 && (
                <p className="px-2 py-3 text-sm text-neutral-400">
                  {episode ? 'Nothing queued.'
                    : radioLoading ? 'Finding similar songs…'
                      : 'Nothing queued. Add similar songs to keep the music going.'}
                </p>
              )}
              {upcoming.map((t, i) => (
                <TrackRow
                  key={`${t.id}-${index + 1 + i}`}
                  track={t}
                  onPlay={() => jumpTo(index + 1 + i)}
                  trailing={
                    <button type="button" onClick={() => removeFromQueue(index + 1 + i)}
                      aria-label={`Remove ${t.title} from the queue`}
                      className="rounded-full p-2 text-neutral-500 hover:bg-neutral-700 hover:text-primary">
                      <X size={16} />
                    </button>
                  }
                />
              ))}

              {!episode && (
                <>
                  <button type="button" onClick={() => { void addSimilar() }} disabled={radioLoading}
                    className="mt-2 flex min-h-11 w-full items-center gap-3 rounded-lg px-2 text-sm hover:bg-neutral-800 disabled:opacity-50">
                    {radioLoading ? <Loader2 size={18} className="animate-spin" /> : <Plus size={18} />}
                    Add similar songs
                  </button>
                  {noneFound && <p role="status" className="px-2 py-1 text-xs text-amber-400">Couldn't find similar songs right now.</p>}
                </>
              )}

              {earlier.length > 0 && (
                <>
                  <p className={clsx(heading, 'px-2 pb-1 pt-4')}>Earlier in the queue</p>
                  {earlier.map(({ t, at }) => <TrackRow key={`${t.id}-${at}`} track={t} onPlay={() => jumpTo(at)} />)}
                </>
              )}
            </div>

            <div data-testid="queue-controls"
              className="sticky bottom-0 z-10 grid shrink-0 grid-cols-3 border-t border-neutral-800 bg-neutral-900 pb-[env(safe-area-inset-bottom)]">
              <button type="button" onClick={toggleShuffle} aria-pressed={shuffle} className={fixed(shuffle)}>
                <Shuffle size={20} />Shuffle
              </button>
              <button type="button" onClick={cycleRepeat} aria-pressed={repeat !== 'off'} className={fixed(repeat !== 'off')}>
                <RepeatIcon size={20} />{repeat === 'off' ? 'Repeat' : repeat === 'all' ? 'Repeat all' : 'Repeat one'}
              </button>
              <button type="button" onClick={() => setSleepOpen(true)} aria-haspopup="dialog" className={fixed(sleep.sleep != null)}>
                <Moon size={20} /><span className="tabular-nums">{sleep.text}</span>
              </button>
            </div>
          </>
        )}
      </BottomSheet>
      {sleepOpen && <SleepSheet episode={episode} onClose={() => setSleepOpen(false)} />}
    </>
  )
}
