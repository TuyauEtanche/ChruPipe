/**
 * The Videos Library: Watch later, History and On this device first, then your
 * playlists and channels in one list, with chips, an order, list or grid and a
 * search box. The same parts as Music's Your Library.
 */
import { useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Download, Plus, Search, Upload, UsersRound, X } from 'lucide-react'
import clsx from 'clsx'
import { playlistApi } from '../api/client'
import { useCreatePlaylist, usePlaylists, useSubscriptions, useWatchlist } from '../hooks'
import { FilterChips, LibraryRow, LibraryTile, SortButton, ViewToggle } from '../music/LibraryParts'
import { useMusicStore } from '../music/useMusicStore'
import { searchLibrary, sortLibrary } from '../music/yourLibrary'
import { useAppStore } from '../store/useAppStore'
import { VIDEO_LIBRARY_FILTERS, videoLibraryItems } from '../components/library/videoLibrary'
import BottomSheet from '../components/ui/BottomSheet'
import PageMenu from '../components/ui/PageMenu'
import { showMessage } from '../components/ui/snackbarStore'
import { downloadJson } from '../utils/download'

const iconButton = 'flex h-11 w-11 items-center justify-center rounded-full text-neutral-200 hover:bg-neutral-800 hover:text-primary'

export default function Library() {
  const [searching, setSearching] = useState(false)
  const [text, setText] = useState('')
  const [creating, setCreating] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const navigate = useNavigate()
  const qc = useQueryClient()

  const playlists = usePlaylists()
  const channels = useSubscriptions()
  const watchlist = useWatchlist()
  const filter = useAppStore(s => s.videoLibraryFilter)
  const sort = useAppStore(s => s.videoLibrarySort)
  const view = useAppStore(s => s.videoLibraryView)
  // When each page was last opened, for Recents (LibraryRecents notes both sides')
  const opened = useMusicStore(s => s.opened)
  const query = searching ? text.trim() : ''

  const items = useMemo(() => {
    const all = videoLibraryItems(
      { playlists: playlists.data ?? [], channels: channels.data ?? [], watchLaterCount: watchlist.data?.length }, filter)
    return searchLibrary(sortLibrary(all, sort, opened), query)
  }, [playlists.data, channels.data, watchlist.data, filter, sort, opened, query])

  // With no connection a request waits instead of failing: nothing is known until both lists are here
  const arrived = !!playlists.data && !!channels.data
  const loading = playlists.isLoading || channels.isLoading
  const failed = playlists.isError || channels.isError
  const nothingOfYourOwn = !items.some(item => !item.pinned)

  const exportPlaylists = async () => {
    try {
      downloadJson('playlists-export.json', { schemaVersion: 1, type: 'playlists', data: await playlistApi.export() })
      showMessage('Playlists exported')
    } catch {
      showMessage('Export failed')
    }
  }

  const importPlaylists = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.target
    const file = input.files?.[0]
    if (!file) return
    try {
      const summary = await playlistApi.import(JSON.parse(await file.text()))
      qc.invalidateQueries({ queryKey: ['playlists'] })
      showMessage(`${summary.added} added · ${summary.alreadyExisted} already existed`)
    } catch {
      showMessage('Import failed')
    } finally {
      input.value = ''
    }
  }

  return (
    <div className="mx-auto max-w-4xl px-4 pb-6 pt-3 md:p-6">
      <div className="flex items-center gap-1">
        <h1 className="flex-1 text-2xl font-bold">Library</h1>
        <button type="button" aria-label={searching ? 'Close search' : 'Search your library'}
          onClick={() => { setSearching(!searching); setText('') }} className={iconButton}>
          {searching ? <X size={22} /> : <Search size={22} />}
        </button>
        <button type="button" aria-label="New playlist" onClick={() => setCreating(true)} className={iconButton}>
          <Plus size={24} />
        </button>
        <PageMenu actions={[
          { label: 'Manage channels', icon: UsersRound, run: () => navigate('/subscriptions') },
          { label: 'Export playlists', icon: Download, run: exportPlaylists },
          { label: 'Import playlists', icon: Upload, run: () => fileInput.current?.click() },
        ]} />
      </div>
      {/* Outside the sheet, so the chosen file still arrives after it closes */}
      <input ref={fileInput} type="file" accept="application/json" className="hidden" onChange={importPlaylists} />

      {searching && (
        <div className="mt-2 flex items-center gap-2 rounded-lg bg-neutral-800 px-3">
          <Search size={16} className="shrink-0 text-neutral-400" />
          <input autoFocus value={text} onChange={e => setText(e.target.value)} type="search" enterKeyHint="search"
            placeholder="Search your library" aria-label="Search your library"
            className="min-w-0 flex-1 bg-transparent py-2.5 text-base outline-none" />
        </div>
      )}

      <FilterChips options={VIDEO_LIBRARY_FILTERS} value={filter}
        onChange={videoLibraryFilter => useAppStore.setState({ videoLibraryFilter })}
        className="-mx-4 mt-3 overflow-x-auto px-4 pb-1 md:mx-0 md:px-0 [&>button]:min-h-11 md:[&>button]:min-h-0" />

      <div className="mt-1 flex items-center justify-between [&>button]:min-h-11 [&>button]:min-w-11">
        <SortButton value={sort} onChange={videoLibrarySort => useAppStore.setState({ videoLibrarySort })} />
        <ViewToggle value={view} onChange={videoLibraryView => useAppStore.setState({ videoLibraryView })} />
      </div>

      {filter === 'channels' && (
        <Link to="/subscriptions" className="inline-flex min-h-11 items-center text-sm text-neutral-400 underline hover:text-primary">
          Manage channels
        </Link>
      )}

      {failed && (
        <div className="mt-2 flex items-center gap-3 text-sm text-red-400">
          <span>Couldn't load all of your library.</span>
          <button type="button" onClick={() => { playlists.refetch(); channels.refetch() }}
            className="min-h-11 rounded-lg bg-neutral-800 px-4 text-primary">Retry</button>
        </div>
      )}
      <div className={clsx('mt-2', view === 'grid'
        ? 'grid grid-cols-3 gap-x-3 gap-y-4 sm:grid-cols-4 md:grid-cols-5'
        : '-mx-2')} data-testid="library-items">
        {items.map(item => view === 'grid'
          ? <LibraryTile key={item.key} item={item} />
          : <LibraryRow key={item.key} item={item} size="lg" />)}
      </div>

      {!arrived && !loading && !failed && (
        <p className="mt-2 text-sm text-neutral-400">Your playlists and channels need a connection.</p>
      )}
      {arrived && !failed && nothingOfYourOwn && (
        <p className="mt-4 text-sm text-neutral-400">
          {query ? (items.length ? '' : 'Nothing in your library matches that.') : 'Tap + to make a playlist, or subscribe to a channel.'}
        </p>
      )}

      {creating && <NewPlaylistSheet onClose={() => setCreating(false)} />}
    </div>
  )
}

export function NewPlaylistSheet({ onClose }: { onClose: () => void }) {
  const create = useCreatePlaylist()
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  return (
    <BottomSheet onClose={onClose} label="New playlist" zClass="z-[110]"
      className="w-full rounded-t-2xl bg-neutral-900 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl sm:max-w-sm sm:rounded-2xl">
      {close => (
        <form className="space-y-3" onSubmit={async e => {
          e.preventDefault()
          if (!name.trim() || create.isPending) return
          try {
            await create.mutateAsync({ name: name.trim(), description: description.trim() })
            close()
          } catch {
            showMessage('Could not make the playlist')
          }
        }}>
          <h2 className="px-1 text-base font-semibold">New playlist</h2>
          <input value={name} onChange={e => setName(e.target.value)} placeholder="Playlist name" aria-label="Playlist name" className="input text-base" />
          <input value={description} onChange={e => setDescription(e.target.value)}
            placeholder="Description (optional)" aria-label="Description" className="input text-base" />
          <button type="submit" disabled={!name.trim() || create.isPending} className="btn-primary min-h-11 w-full disabled:opacity-40">Create</button>
        </form>
      )}
    </BottomSheet>
  )
}
