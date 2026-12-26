/** "Up next" over the player when a video ends: plays the next one after 5 seconds */
import { useEffect, useRef, useState } from 'react'
import { Play, X } from 'lucide-react'
import type { UpNext } from '../queue/queue'

const COUNTDOWN = 5

interface Props {
  next: UpNext
  onPlay: () => void
  onCancel: () => void
  /** No countdown while the page is hidden; it starts over on return. An iPhone would open a silent video (#245) */
  waitWhileHidden: () => boolean
}

export default function UpNextOverlay({ next, onPlay, onCancel, waitWhileHidden }: Props) {
  const [left, setLeft] = useState(COUNTDOWN)
  const [hidden, setHidden] = useState(() => document.visibilityState === 'hidden')
  const waiting = hidden && waitWhileHidden()
  // Only once: a busy page can draw this again, with a new onPlay, before it is gone (#284)
  const playedRef = useRef(false)
  const play = () => {
    if (playedRef.current) return
    playedRef.current = true
    onPlay()
  }

  useEffect(() => {
    const onVisibility = () => setHidden(document.visibilityState === 'hidden')
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [])

  useEffect(() => {
    if (waiting) { setLeft(COUNTDOWN); return }
    if (left <= 0) { play(); return }
    const timer = setTimeout(() => setLeft(n => n - 1), 1000)
    return () => clearTimeout(timer)
  }, [left, onPlay, waiting])

  return (
    <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/75 p-4" role="dialog" aria-label="Up next">
      <div className="flex w-full max-w-md flex-col items-center gap-3 text-center text-white">
        <p className="text-xs uppercase tracking-wide text-white/70">
          {next.fromQueue ? 'Next in your queue' : 'Up next'} · in {left}s
        </p>
        {next.video.thumbnailUrl && (
          <img src={next.video.thumbnailUrl} alt="" className="hidden sm:block w-56 aspect-video rounded-lg object-cover" />
        )}
        <p className="font-semibold leading-snug line-clamp-2">{next.video.title}</p>
        {next.video.uploader && <p className="-mt-2 text-sm text-white/70">{next.video.uploader}</p>}
        <div className="flex gap-2">
          <button onClick={onCancel} className="flex items-center gap-1.5 rounded-full bg-white/15 hover:bg-white/25 px-4 py-2 text-sm">
            <X size={16} /> Cancel
          </button>
          <button onClick={play} className="flex items-center gap-1.5 rounded-full bg-white text-black px-4 py-2 text-sm font-semibold">
            <Play size={16} fill="currentColor" /> Play now
          </button>
        </div>
      </div>
    </div>
  )
}
