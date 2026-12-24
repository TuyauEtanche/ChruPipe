/**
 * Pieces of Your Library shared by the phone page and the computer panel:
 * filter chips, the sort sheet, list or grid, rows and tiles with their
 * downloaded badge, and the "Downloading 3 of 12" bar.
 */
import { useState } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { ArrowDown, ArrowUpDown, Check, Clock, Heart, History, LayoutGrid, List, ListMusic, Loader, MonitorSmartphone, X } from 'lucide-react'
import clsx from 'clsx'
import { thumbnailUrl } from '../utils/playback'
import { CoverMosaic } from './ListHeader'
import { LIBRARY_SORTS, type LibraryItem, type LibrarySort, type LibraryView } from './yourLibrary'
import ChannelAvatar from '../components/common/ChannelAvatar'
import BottomSheet from '../components/ui/BottomSheet'

export function FilterChips<T extends string>({ className, options, value: filter, onChange }: {
  className?: string
  options: { id: T; label: string }[]
  value: T | 'all'
  onChange: (value: T | 'all') => void
}) {
  return (
    <div className={clsx('flex gap-2', className)} role="group" aria-label="Show">
      {filter !== 'all' && (
        <button type="button" onClick={() => onChange('all')} aria-label="Show everything"
          className="shrink-0 rounded-full bg-neutral-800 p-1.5 text-neutral-300 hover:bg-neutral-700">
          <X size={16} />
        </button>
      )}
      {options.filter(f => filter === 'all' || f.id === filter).map(f => (
        <button key={f.id} type="button" aria-pressed={filter === f.id}
          onClick={() => onChange(filter === f.id ? 'all' : f.id)}
          className={clsx('shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-sm transition-colors',
            filter === f.id ? 'bg-red-600 text-white' : 'bg-neutral-800 text-neutral-200 hover:bg-neutral-700')}>
          {f.label}
        </button>
      ))}
    </div>
  )
}

/** "↕ Recents": opens the Sort by sheet */
export function SortButton({ value: sort, onChange }: { value: LibrarySort; onChange: (value: LibrarySort) => void }) {
  const [open, setOpen] = useState(false)
  const label = LIBRARY_SORTS.find(s => s.id === sort)?.label ?? 'Recents'
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-label={`Sort by: ${label}`}
        className="flex items-center gap-1.5 rounded-full py-1 text-sm font-medium text-neutral-200 hover:text-primary">
        <ArrowUpDown size={16} /> {label}
      </button>
      {open && <SortSheet value={sort} onChange={onChange} onClose={() => setOpen(false)} />}
    </>
  )
}

function SortSheet({ value: sort, onChange, onClose }: {
  value: LibrarySort
  onChange: (value: LibrarySort) => void
  onClose: () => void
}) {
  return (
    <BottomSheet onClose={onClose} label="Sort by" zClass="z-[110]"
      className="w-full rounded-t-2xl bg-neutral-900 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl sm:max-w-sm sm:rounded-2xl">
      {close => (<>
        <h2 className="mb-2 px-2 text-base font-semibold">Sort by</h2>
        {LIBRARY_SORTS.map(s => (
          <button key={s.id} type="button" aria-pressed={sort === s.id}
            onClick={() => { onChange(s.id); close() }}
            className={clsx('flex w-full items-center justify-between rounded-lg px-2 py-3 text-left hover:bg-neutral-800',
              sort === s.id ? 'text-red-400' : 'text-primary')}>
            {s.label}
            {sort === s.id && <Check size={18} />}
          </button>
        ))}
      </>)}
    </BottomSheet>
  )
}

export function ViewToggle({ value: view, onChange }: { value: LibraryView; onChange: (value: LibraryView) => void }) {
  const grid = view === 'grid'
  return (
    <button type="button" onClick={() => onChange(grid ? 'list' : 'grid')}
      aria-label={grid ? 'Show as list' : 'Show as grid'} title={grid ? 'Show as list' : 'Show as grid'}
      className="rounded-full p-1.5 text-neutral-200 hover:bg-neutral-800 hover:text-primary">
      {grid ? <List size={18} /> : <LayoutGrid size={18} />}
    </button>
  )
}

/** "Downloading 3 of 12" with a progress line; opens On this device */
export function DownloadingBar({ line, progress }: { line: string | null; progress: number }) {
  if (!line) return null
  return (
    <Link to="/offline" role="status" data-testid="library-downloading"
      className="block rounded-lg bg-neutral-800/60 px-3 py-2 hover:bg-neutral-800">
      <span className="flex items-center gap-2 text-sm">
        <Loader size={14} className="animate-spin text-red-400" /> {line}
      </span>
      <span className="mt-1.5 block h-1 overflow-hidden rounded-full bg-neutral-700">
        <span className="block h-full rounded-full bg-red-500" style={{ width: `${Math.round(progress * 100)}%` }} />
      </span>
    </Link>
  )
}

/** The small arrow before the subtitle: saved on this device, or coming */
export function DownloadBadge({ state }: { state: LibraryItem['download'] }) {
  if (!state) return null
  return state === 'done'
    ? <span aria-label="Downloaded" title="On this device"
        className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-red-600 text-white">
        <ArrowDown size={11} strokeWidth={3} />
      </span>
    : <Loader aria-label="Downloading" size={14} className="shrink-0 animate-spin text-red-400" />
}

export function LibraryCover({ item, className }: { item: LibraryItem; className: string }) {
  if (item.kind === 'liked') {
    return <span className={clsx(className, 'flex items-center justify-center rounded bg-gradient-to-br from-red-600 to-fuchsia-700')}>
      <Heart className="h-2/5 w-2/5 text-white" fill="currentColor" />
    </span>
  }
  if (item.kind === 'device') {
    return <span className={clsx(className, 'flex items-center justify-center rounded bg-neutral-800')}>
      <MonitorSmartphone className="h-2/5 w-2/5 text-red-400" />
    </span>
  }
  if (item.kind === 'watchlater' || item.kind === 'history') {
    const Icon = item.kind === 'history' ? History : Clock
    return <span className={clsx(className, 'flex items-center justify-center rounded bg-neutral-800')}>
      <Icon className="h-2/5 w-2/5 text-red-400" />
    </span>
  }
  if (item.kind === 'channel') {
    return <ChannelAvatar url={item.covers[0] ?? ''} name={item.title} className={className} />
  }
  if (item.kind === 'artist') {
    return <img src={thumbnailUrl(item.covers[0] ?? '')} alt="" loading="lazy" className={clsx(className, 'rounded-full object-cover bg-neutral-800')} />
  }
  if (item.covers.length === 0) {
    return <span className={clsx(className, 'flex items-center justify-center rounded bg-neutral-800')}>
      <ListMusic className="h-2/5 w-2/5 text-neutral-500" />
    </span>
  }
  return <CoverMosaic covers={item.covers} className={clsx(className, 'rounded')} />
}

function useHere(item: LibraryItem) {
  const { pathname, search } = useLocation()
  return pathname + search === item.to
}

export function LibraryRow({ item, size = 'md' }: { item: LibraryItem; size?: 'md' | 'lg' }) {
  const here = useHere(item)
  return (
    <NavLink to={item.to} data-testid="library-item"
      className={clsx('flex items-center gap-3 rounded-md p-2 hover:bg-neutral-800', here && size === 'md' && 'bg-neutral-800')}>
      <LibraryCover item={item} className={size === 'lg' ? 'h-16 w-16 shrink-0' : 'h-12 w-12 shrink-0'} />
      <span className="min-w-0">
        <span className={clsx('block truncate', size === 'lg' ? 'text-base' : 'text-sm', here ? 'text-red-400' : 'text-primary')}>{item.title}</span>
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-neutral-400">
          <DownloadBadge state={item.download} />
          <span className="truncate">{item.subtitle}</span>
        </span>
      </span>
    </NavLink>
  )
}

export function LibraryTile({ item }: { item: LibraryItem }) {
  const round = item.kind === 'artist' || item.kind === 'channel'
  return (
    <Link to={item.to} data-testid="library-item" className="min-w-0 rounded-md hover:opacity-90">
      <LibraryCover item={item} className="aspect-square w-full" />
      <span className={clsx('mt-2 block truncate text-sm', round && 'text-center')}>{item.title}</span>
      <span className={clsx('flex min-w-0 items-center gap-1 text-xs text-neutral-400', round && 'justify-center')}>
        <DownloadBadge state={item.download} />
        <span className="truncate">{item.subtitle}</span>
      </span>
    </Link>
  )
}
