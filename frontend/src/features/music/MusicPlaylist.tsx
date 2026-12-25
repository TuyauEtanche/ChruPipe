/**
 * One of your music playlists: play, shuffle, rename, delete, and in Edit
 * mode move songs up and down or take them out.
 */
import { useEffect, useMemo, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { ArrowDown, ArrowUp, Check, Pencil, Search, Trash2, X } from 'lucide-react'
import clsx from 'clsx'
import { apiErrorMessage, musicApi } from '../../api/client'
import { ErrorMessage, LoadingSpinner } from '../../components/common'
import TrackRow from '../../player/TrackRow'
import ListHeader, { CoverMosaic, HeaderButton } from '../../components/library/ListHeader'
import { playTracks } from '../../player/player'
import { songCount, useMusicPlaylist, useRefreshPlaylists } from './library'
import { listToPlay, PLAYLIST_SORTS, viewPlaylist, type PlaylistSort } from './playlistView'

export default function MusicPlaylist() {
  const id = Number(useParams().id)
  // How the player names this page's list and gets back to it
  const location = useLocation()
  const { data, isLoading, isError, error, refetch } = useMusicPlaylist(id)
  const refresh = useRefreshPlaylists()
  const navigate = useNavigate()
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  // Search and sort only change what is shown; the saved order is untouched
  const [text, setText] = useState('')
  const [sort, setSort] = useState<PlaylistSort>('order')
  useEffect(() => { setText(''); setSort('order') }, [id])
  const view = useMemo(() => viewPlaylist(data?.entries ?? [], text, sort), [data, text, sort])

  if (isLoading) return <LoadingSpinner text="Loading…" />
  if (isError || !data) return <ErrorMessage message={apiErrorMessage(error, "Couldn't load this playlist.")} onRetry={refetch} />

  const tracks = data.entries.map(e => e.track)
  const shown = view.entries.map(e => e.track)
  const covers = [...new Set(tracks.map(t => t.thumbnailUrl).filter(Boolean))].slice(0, 4)

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true); setProblem(null)
    try { await action(); refresh(id) } catch (e) { setProblem(apiErrorMessage(e, 'That didn’t work. Try again.')) }
    setBusy(false)
  }

  const startEditing = () => { setName(data.name); setEditing(true); setConfirmDelete(false) }
  const finishEditing = async () => {
    const trimmed = name.trim()
    if (trimmed && trimmed !== data.name) await run(() => musicApi.renamePlaylist(id, trimmed))
    setEditing(false); setConfirmDelete(false)
  }
  const deletePlaylist = async () => {
    setBusy(true)
    try {
      await musicApi.deletePlaylist(id)
      refresh()
      navigate('/music/library', { replace: true })
    } catch (e) {
      setProblem(apiErrorMessage(e, "Couldn't delete the playlist"))
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto max-w-4xl p-4 md:p-6">
      <ListHeader
        label="Your playlist"
        title={data.name}
        subtitle={songCount(tracks.length)}
        tracks={tracks}
        playList={listToPlay(data.entries, view)}
        cover={<CoverMosaic covers={covers} className="aspect-square w-48 shrink-0 rounded-xl shadow-xl sm:w-56" />}
        actions={editing ? undefined : (
          <HeaderButton label="Edit playlist" onClick={startEditing}><Pencil size={18} /></HeaderButton>
        )}
      />

      {editing && (
        <div className="mt-6 space-y-3 rounded-xl bg-neutral-900 p-3">
          <div className="flex gap-2">
            <input value={name} onChange={e => setName(e.target.value)} maxLength={100}
              aria-label="Playlist name" enterKeyHint="done"
              onKeyDown={e => { if (e.key === 'Enter') void finishEditing() }}
              className="min-w-0 flex-1 rounded-lg bg-neutral-800 px-3 py-2 text-base outline-none focus:ring-2 focus:ring-red-600" />
            <button type="button" onClick={() => void finishEditing()} disabled={busy}
              className="flex shrink-0 items-center gap-1 rounded-lg bg-red-600 px-4 text-sm font-semibold text-white disabled:opacity-50">
              <Check size={16} /> Done
            </button>
          </div>
          <button type="button" disabled={busy}
            onClick={() => confirmDelete ? void deletePlaylist() : setConfirmDelete(true)}
            className={clsx('flex items-center gap-2 rounded-lg px-3 py-2 text-sm',
              confirmDelete ? 'bg-red-700 text-white' : 'text-red-400 hover:bg-neutral-800')}>
            <Trash2 size={16} /> {confirmDelete ? 'Tap again to delete this playlist' : 'Delete playlist'}
          </button>
        </div>
      )}
      {problem && <p className="mt-3 text-sm text-amber-400">{problem}</p>}

      {tracks.length > 1 && (
        <div className="mt-6 flex flex-wrap items-center gap-2">
          <div className="flex min-w-0 flex-1 basis-48 items-center gap-2 rounded-lg bg-neutral-800 px-3">
            <Search size={16} className="shrink-0 text-neutral-400" />
            <input value={text} onChange={e => setText(e.target.value)} type="search" enterKeyHint="search"
              placeholder="Find in this playlist" aria-label="Find in this playlist"
              className="min-w-0 flex-1 bg-transparent py-2 text-base outline-none" />
            {text && (
              <button type="button" onClick={() => setText('')} aria-label="Clear search"
                className="shrink-0 rounded-full p-1 text-neutral-400 hover:text-primary">
                <X size={16} />
              </button>
            )}
          </div>
          <select value={sort} onChange={e => setSort(e.target.value as PlaylistSort)} aria-label="Sort this playlist"
            className="shrink-0 rounded-lg bg-neutral-800 px-3 py-2 text-sm text-neutral-200 outline-none focus:ring-2 focus:ring-red-600">
            {PLAYLIST_SORTS.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
        </div>
      )}
      {editing && view.changed && (
        <p className="mt-2 text-sm text-amber-400" role="status">
          Moving songs is off while you search or sort. Clear the search and choose "Playlist order" to move songs. Removing still works.
        </p>
      )}

      <div className="-mx-2 mt-4">
        {view.filtered && view.entries.length === 0 && (
          <div className="px-2 py-6 text-center text-sm text-neutral-400" role="status">
            No songs match "{text.trim()}".{' '}
            <button type="button" onClick={() => setText('')} className="text-red-400 underline">Clear search</button>
          </div>
        )}
        {tracks.length === 0 && (
          <p className="px-2 py-6 text-center text-sm text-neutral-400">
            This playlist is empty. Use "Add to playlist" in any song's ⋮ menu or in the player.
          </p>
        )}
        {view.entries.map((entry, i) => (
          <TrackRow
            key={entry.itemId}
            track={entry.track}
            onPlay={() => playTracks(shown, i, { title: data.name, to: location.pathname + location.search })}
            menuExtra={[{
              label: 'Remove from this playlist', icon: X,
              action: () => void run(() => musicApi.removeFromPlaylist(id, entry.itemId)),
            }]}
            trailing={editing ? (
              <div className="flex shrink-0">
                <button type="button" disabled={busy || view.changed || i === 0} aria-label={`Move ${entry.track.title} up`}
                  onClick={() => void run(() => musicApi.moveInPlaylist(id, entry.itemId, i - 1))}
                  className="rounded-full p-2 text-neutral-400 hover:bg-neutral-700 disabled:opacity-30">
                  <ArrowUp size={16} />
                </button>
                <button type="button" disabled={busy || view.changed || i === data.entries.length - 1} aria-label={`Move ${entry.track.title} down`}
                  onClick={() => void run(() => musicApi.moveInPlaylist(id, entry.itemId, i + 1))}
                  className="rounded-full p-2 text-neutral-400 hover:bg-neutral-700 disabled:opacity-30">
                  <ArrowDown size={16} />
                </button>
                <button type="button" disabled={busy} aria-label={`Remove ${entry.track.title}`}
                  onClick={() => void run(() => musicApi.removeFromPlaylist(id, entry.itemId))}
                  className="rounded-full p-2 text-neutral-400 hover:bg-neutral-700">
                  <X size={16} />
                </button>
              </div>
            ) : undefined}
          />
        ))}
      </div>
    </div>
  )
}
