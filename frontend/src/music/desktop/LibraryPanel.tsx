/**
 * Computers, ChruPipe Music: "Your Library" on the left instead of the menu.
 * Create, filter chips, then Liked songs, On this device, your playlists,
 * saved albums and playlists, and followed artists.
 */
import { useState } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { Heart, ListMusic, MonitorSmartphone, Plus, X } from 'lucide-react'
import clsx from 'clsx'
import { thumbnailUrl } from '../../utils/playback'
import { CoverMosaic } from '../ListHeader'
import CreateSheet from '../CreateSheet'
import { useFollowed, useLikes, useMusicPlaylists, useSaved } from '../library'
import { useOfflineStore } from '../../offline/useOfflineStore'
import { LIBRARY_FILTERS, libraryItems, type LibraryFilter, type LibraryItem } from '../desktop'

export default function LibraryPanel() {
  const [filter, setFilter] = useState<LibraryFilter>('all')
  const [creating, setCreating] = useState(false)
  const { data: likes } = useLikes()
  const { data: playlists } = useMusicPlaylists()
  const { data: artists } = useFollowed()
  const { data: saved } = useSaved()
  const savedSongCount = useOfflineStore(s => Object.values(s.items).filter(i => i.kind === 'song' && i.status === 'done').length)
  const items = libraryItems({
    likedCount: likes?.length ?? 0, savedSongCount,
    playlists: playlists ?? [], artists: artists ?? [], saved: saved ?? [],
  }, filter)

  return (
    <aside aria-label="Your Library"
      className="hidden w-72 shrink-0 flex-col overflow-hidden rounded-lg bg-neutral-900 md:flex lg:w-80">
      <div className="flex items-center justify-between px-4 pb-2 pt-4">
        <Link to="/music/library" className="font-bold hover:underline">Your Library</Link>
        <button type="button" onClick={() => setCreating(true)}
          className="flex items-center gap-1.5 rounded-full bg-neutral-800 px-3 py-1.5 text-sm font-semibold hover:bg-neutral-700">
          <Plus size={16} /> Create
        </button>
      </div>

      <div className="flex flex-wrap gap-2 px-4 pb-3" role="group" aria-label="Show">
        {filter !== 'all' && (
          <button type="button" onClick={() => setFilter('all')} aria-label="Show everything"
            className="rounded-full bg-neutral-800 p-1.5 text-neutral-300 hover:bg-neutral-700">
            <X size={16} />
          </button>
        )}
        {LIBRARY_FILTERS.filter(f => filter === 'all' || f.id === filter).map(f => (
          <button key={f.id} type="button" aria-pressed={filter === f.id}
            onClick={() => setFilter(filter === f.id ? 'all' : f.id)}
            className={clsx('rounded-full px-3 py-1.5 text-sm transition-colors',
              filter === f.id ? 'bg-white text-black' : 'bg-neutral-800 text-neutral-200 hover:bg-neutral-700')}>
            {f.label}
          </button>
        ))}
      </div>

      <nav className="flex-1 overflow-y-auto overscroll-y-contain px-2 pb-2">
        {items.map(item => <Row key={item.key} item={item} />)}
        {items.length === 0 && (
          <p className="px-2 py-4 text-sm text-neutral-400">
            {filter === 'artists' ? 'Open an artist and tap Follow.' : 'Open an album or playlist and tap the bookmark to keep it here.'}
          </p>
        )}
      </nav>
      {creating && <CreateSheet onClose={() => setCreating(false)} />}
    </aside>
  )
}

function Row({ item }: { item: LibraryItem }) {
  const { pathname, search } = useLocation()
  const here = pathname + search === item.to
  return (
    <NavLink to={item.to} data-testid="library-item"
      className={clsx('flex items-center gap-3 rounded-md p-2 hover:bg-neutral-800', here && 'bg-neutral-800')}>
      <Cover item={item} />
      <span className="min-w-0">
        <span className={clsx('block truncate text-sm', here ? 'text-red-400' : 'text-primary')}>{item.title}</span>
        <span className="block truncate text-xs text-neutral-400">{item.subtitle}</span>
      </span>
    </NavLink>
  )
}

function Cover({ item }: { item: LibraryItem }) {
  const box = 'h-12 w-12 shrink-0'
  if (item.kind === 'liked') {
    return <span className={`${box} flex items-center justify-center rounded bg-gradient-to-br from-red-600 to-fuchsia-700`}>
      <Heart size={20} fill="currentColor" className="text-white" />
    </span>
  }
  if (item.kind === 'device') {
    return <span className={`${box} flex items-center justify-center rounded bg-neutral-800`}>
      <MonitorSmartphone size={20} className="text-red-400" />
    </span>
  }
  if (item.kind === 'artist') {
    return <img src={thumbnailUrl(item.covers[0] ?? '')} alt="" loading="lazy" className={`${box} rounded-full object-cover bg-neutral-800`} />
  }
  if (item.covers.length === 0) {
    return <span className={`${box} flex items-center justify-center rounded bg-neutral-800`}>
      <ListMusic size={20} className="text-neutral-500" />
    </span>
  }
  return <CoverMosaic covers={item.covers} className={`${box} rounded`} />
}
