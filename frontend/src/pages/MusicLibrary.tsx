/**
 * Your Library: Liked songs and On this device first, then your playlists,
 * saved albums and playlists, and followed artists. Filter chips, a sort
 * order, list or grid, and a search box; each profile has its own library,
 * and the chip, order and view are remembered on this device.
 */
import { useState } from 'react'
import { Plus, Search, X } from 'lucide-react'
import clsx from 'clsx'
import CreateSheet from '../music/CreateSheet'
import { DownloadingBar, FilterChips, LibraryRow, LibraryTile, SortButton, ViewToggle } from '../music/LibraryParts'
import { useMusicStore } from '../player/useMusicStore'
import { setLibraryFilter, setLibrarySort, setLibraryView, useYourLibrary } from '../music/useYourLibrary'
import { emptyLibraryHint, LIBRARY_FILTERS } from '../music/yourLibrary'

export default function MusicLibrary() {
  const [searching, setSearching] = useState(false)
  const [text, setText] = useState('')
  const [creating, setCreating] = useState(false)
  const filter = useMusicStore(s => s.libraryFilter)
  const view = useMusicStore(s => s.libraryView)
  const sort = useMusicStore(s => s.librarySort)
  const query = searching ? text.trim() : ''
  const { items, loading, downloading, downloadProgress } = useYourLibrary(query)
  // Liked songs and On this device are always there
  const empty = items.length <= (filter === 'all' && !query ? 2 : 0)

  return (
    <div className="mx-auto max-w-4xl px-4 pb-6 pt-3 md:p-6">
      <div className="flex items-center gap-2">
        <h1 className="flex-1 text-2xl font-bold">Your Library</h1>
        <button type="button" aria-label={searching ? 'Close search' : 'Search your library'}
          onClick={() => { setSearching(!searching); setText('') }}
          className="rounded-full p-2 text-neutral-200 hover:bg-neutral-800 hover:text-primary">
          {searching ? <X size={22} /> : <Search size={22} />}
        </button>
        <button type="button" aria-label="Create" onClick={() => setCreating(true)}
          className="rounded-full p-2 text-neutral-200 hover:bg-neutral-800 hover:text-primary">
          <Plus size={24} />
        </button>
      </div>

      {searching && (
        <div className="mt-2 flex items-center gap-2 rounded-lg bg-neutral-800 px-3">
          <Search size={16} className="shrink-0 text-neutral-400" />
          <input autoFocus value={text} onChange={e => setText(e.target.value)} type="search" enterKeyHint="search"
            placeholder="Search your library" aria-label="Search your library"
            className="min-w-0 flex-1 bg-transparent py-2 text-base outline-none" />
        </div>
      )}

      <FilterChips options={LIBRARY_FILTERS} value={filter} onChange={setLibraryFilter}
        className="-mx-4 mt-3 overflow-x-auto px-4 pb-1 md:mx-0 md:px-0" />

      <div className="mt-3 flex items-center justify-between">
        <SortButton value={sort} onChange={setLibrarySort} />
        <ViewToggle value={view} onChange={setLibraryView} />
      </div>

      {downloading && <div className="mt-3"><DownloadingBar line={downloading} progress={downloadProgress} /></div>}

      <div className={clsx('mt-2', view === 'grid'
        ? 'grid grid-cols-3 gap-x-3 gap-y-4 sm:grid-cols-4 md:grid-cols-5'
        : '-mx-2')} data-testid="library-items">
        {items.map(item => view === 'grid'
          ? <LibraryTile key={item.key} item={item} />
          : <LibraryRow key={item.key} item={item} size="lg" />)}
      </div>
      {!loading && empty && (
        <p className="mt-4 text-sm text-neutral-400">{emptyLibraryHint(filter, query !== '')}</p>
      )}

      {creating && <CreateSheet onClose={() => setCreating(false)} />}
    </div>
  )
}
