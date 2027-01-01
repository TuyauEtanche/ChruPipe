/** The position slider of something playing on another device: seeks when the drag ends */
import { useState } from 'react'
import { clockTime } from './position'

export default function SeekBar({ position, duration, onSeek }: {
  position: number
  duration: number
  onSeek: (seconds: number) => void
}) {
  const [dragging, setDragging] = useState<number | null>(null)
  const shown = dragging ?? position
  const release = () => { if (dragging != null) { onSeek(dragging); setDragging(null) } }
  return (
    <div>
      <input
        type="range"
        aria-label="Position"
        min={0}
        max={duration}
        step={1}
        value={Math.min(shown, duration)}
        onChange={e => setDragging(Number(e.target.value))}
        onPointerUp={release}
        onKeyUp={release}
        className="w-full accent-red-600"
      />
      <div className="flex justify-between text-[11px] text-neutral-400 font-mono">
        <span>{clockTime(shown)}</span>
        <span>{clockTime(duration)}</span>
      </div>
    </div>
  )
}
