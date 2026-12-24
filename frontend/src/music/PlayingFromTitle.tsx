/** The middle of the player's header: "Playing from <list>" for a song from a list, else "Now playing" */
import type { PlayingFrom } from './playingFrom'

export default function PlayingFromTitle({ from, onOpen }: { from: PlayingFrom | null; onOpen: (to: string) => void }) {
  if (!from) {
    return <span className="text-xs font-semibold uppercase tracking-widest text-neutral-300">Now playing</span>
  }
  const { title, to } = from
  const box = 'flex h-11 min-w-0 flex-1 flex-col items-center justify-center px-2 text-center'
  const lines = (
    <>
      <span className="block text-[11px] leading-4 text-neutral-300">Playing from</span>
      <span className="block max-w-full truncate text-sm font-bold leading-5">{title}</span>
    </>
  )
  return to
    ? <button type="button" onClick={() => onOpen(to)} aria-label={`Playing from ${title}, open it`}
        className={`${box} rounded-lg hover:bg-white/10`}>{lines}</button>
    : <div className={box}>{lines}</div>
}
