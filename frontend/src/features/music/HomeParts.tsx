/**
 * Home's building blocks: the quick tiles at the top, shelves that scroll
 * sideways, and cards. On computers a round play button shows when you
 * point at a tile or card; on phones a tap opens it (songs and radios play).
 */
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Loader, Play } from 'lucide-react'
import clsx from 'clsx'
import { thumbnailUrl } from '../../utils/playback'
import { LibraryCover } from '../../components/library/LibraryParts'
import { playFrom, sourceOf } from './playFrom'
import type { LibraryItem } from '../../components/library/libraryItems'

/** The round red play button; `run` resolves when the music starts */
export function HoverPlay({ label, run, className }: { label: string; run: () => Promise<unknown> | void; className?: string }) {
  const [busy, setBusy] = useState(false)
  return (
    <button type="button" aria-label={label} title={label}
      onClick={async e => {
        e.preventDefault(); e.stopPropagation()
        if (busy) return
        setBusy(true)
        try { await run() } finally { setBusy(false) }
      }}
      className={clsx(
        'hidden h-11 w-11 items-center justify-center rounded-full bg-red-600 text-white shadow-lg shadow-black/40 transition-all md:flex',
        'hover:scale-105 hover:bg-red-500',
        busy ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100',
        className,
      )}>
      {busy ? <Loader size={18} className="animate-spin" /> : <Play size={18} fill="currentColor" className="ml-0.5" />}
    </button>
  )
}

/** Compact tile: cover on the left, name next to it */
export function QuickTile({ item }: { item: LibraryItem }) {
  return (
    <Link to={item.to} data-testid="quick-tile"
      className="group relative flex h-14 items-center gap-2 overflow-hidden rounded-md bg-neutral-800 pr-2 transition-colors hover:bg-neutral-700 md:h-16">
      <LibraryCover item={item} className={clsx('h-14 w-14 shrink-0 md:h-16 md:w-16', item.kind !== 'artist' && '!rounded-none')} />
      <span className="line-clamp-2 min-w-0 flex-1 text-xs font-semibold md:text-sm">{item.title}</span>
      {/* A podcast show has nothing to play from here */}
      {sourceOf(item.to) && <HoverPlay label={`Play ${item.title}`} run={() => playFrom(item.to)} className="!h-9 !w-9 shrink-0" />}
    </Link>
  )
}

export function Shelf({ title, children, testId }: { title: string; children: ReactNode; testId?: string }) {
  return (
    <section data-testid={testId}>
      <h2 className="mb-3 text-xl font-bold">{title}</h2>
      <div className="-mx-4 flex snap-x scroll-px-4 gap-3 overflow-x-auto px-4 pb-2 md:-mx-2 md:scroll-px-0 md:gap-1 md:px-0">
        {children}
      </div>
    </section>
  )
}

interface CardProps {
  title: string
  subtitle: string
  cover: string
  round?: boolean
  /** A page to open, or… */
  to?: string
  /** …something to do (play a song, start a radio) */
  onClick?: () => void
  /** Computers: what the play button does (cards that open a page) */
  play?: { label: string; run: () => Promise<unknown> | void }
  badge?: ReactNode
}

export function Card({ title, subtitle, cover, round, to, onClick, play, badge, label }: CardProps & { label?: string }) {
  const body = (
    <>
      <span className="relative block">
        {cover
          ? <img src={thumbnailUrl(cover)} alt="" loading="lazy"
              className={clsx('aspect-square w-full object-cover bg-neutral-800 shadow-md', round ? 'rounded-full' : 'rounded-md')} />
          : <span className={clsx('block aspect-square w-full bg-neutral-800', round ? 'rounded-full' : 'rounded-md')} />}
        {badge}
        {to && play && <HoverPlay label={play.label} run={play.run}
          className="absolute bottom-2 right-2 translate-y-2 group-hover:translate-y-0" />}
        {/* The whole card plays: the same look, without a button inside a button */}
        {!to && <span aria-hidden className="absolute bottom-2 right-2 hidden h-11 w-11 translate-y-2 items-center justify-center rounded-full bg-red-600 text-white opacity-0 shadow-lg shadow-black/40 transition-all group-hover:translate-y-0 group-hover:opacity-100 md:flex">
          <Play size={18} fill="currentColor" className="ml-0.5" />
        </span>}
      </span>
      <span className={clsx('mt-2 block truncate text-sm font-medium', round && 'text-center')}>{title}</span>
      <span className={clsx('block truncate text-xs text-neutral-400', round && 'text-center')}>{subtitle}</span>
    </>
  )
  const box = 'group w-32 shrink-0 snap-start rounded-lg text-left transition-colors md:w-44 md:p-2 md:hover:bg-neutral-800'
  return to
    ? <Link to={to} className={box} data-testid="home-card">{body}</Link>
    : <button type="button" onClick={onClick} className={box} data-testid="home-card" aria-label={label}>{body}</button>
}
