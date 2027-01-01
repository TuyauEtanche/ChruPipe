/** The video's chapters under the player; tap one to jump there */
import { useState } from 'react'
import { ChevronDown, ListVideo } from 'lucide-react'
import clsx from 'clsx'
import type { Chapter } from '../../../types'
import { chapterAt } from '../../../player/video/chapters'

function clock(seconds: number) {
  const h = Math.floor(seconds / 3600), m = Math.floor((seconds % 3600) / 60), s = Math.floor(seconds % 60)
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`
}

export default function ChapterList({ chapters, currentTime, onSeek }: { chapters: Chapter[]; currentTime: number; onSeek: (seconds: number) => void }) {
  const [open, setOpen] = useState(false)
  if (chapters.length === 0) return null
  const current = chapterAt(chapters, currentTime)

  return (
    <div className="mt-3 rounded-xl bg-neutral-900">
      <button onClick={() => setOpen(o => !o)} aria-expanded={open}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm">
        <ListVideo size={16} className="shrink-0 text-neutral-400" />
        <span className="font-medium">Chapters</span>
        {current && <span className="min-w-0 flex-1 truncate text-neutral-400">· {current.title}</span>}
        <ChevronDown size={16} className={clsx('ml-auto shrink-0 transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <ol className="max-h-72 overflow-y-auto overscroll-y-contain px-1 pb-2">
          {chapters.map(chapter => (
            <li key={chapter.start}>
              <button onClick={() => onSeek(chapter.start)}
                className={clsx('flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-neutral-800',
                  chapter === current && 'bg-neutral-800 text-red-400')}>
                <span className="w-14 shrink-0 font-mono text-xs text-neutral-400">{clock(chapter.start)}</span>
                <span className="min-w-0 truncate">{chapter.title}</span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}
