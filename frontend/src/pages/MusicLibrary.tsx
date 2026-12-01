/**
 * Your music library: liked songs, your playlists, followed artists, and
 * saved albums and playlists. Each profile has its own.
 */
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ChevronRight, Heart, Library, ListMusic, Plus } from 'lucide-react'
import { apiErrorMessage, musicApi } from '../api/client'
import { thumbnailUrl } from '../utils/playback'
import CollectionGrid from '../music/CollectionGrid'
import { CoverMosaic } from '../music/ListHeader'
import {
  artistPath, musicPlaylistPath, songCount, useFollowed, useLikes, useMusicPlaylists, useRefreshPlaylists, useSaved,
} from '../music/library'

export default function MusicLibrary() {
  const { data: likes } = useLikes()
  const { data: playlists, isLoading: playlistsLoading } = useMusicPlaylists()
  const { data: artists } = useFollowed()
  const { data: saved } = useSaved()

  return (
    <div className="mx-auto max-w-4xl space-y-8 p-4 md:p-6">
      <div className="flex items-center gap-2">
        <Library className="text-red-500" size={24} />
        <h1 className="text-2xl font-bold">Library</h1>
      </div>

      <Link to="/music/liked" className="flex items-center gap-3 rounded-xl bg-neutral-900 p-3 hover:bg-neutral-800">
        <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-red-600 to-fuchsia-700">
          <Heart size={24} fill="currentColor" className="text-white" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-medium">Liked songs</span>
          <span className="block text-xs text-neutral-400">{songCount(likes?.length ?? 0)}</span>
        </span>
        <ChevronRight size={18} className="text-neutral-500" />
      </Link>

      <section>
        <h2 className="mb-2 text-lg font-semibold text-neutral-200">Playlists</h2>
        <NewPlaylist />
        <div className="-mx-2 mt-2">
          {!playlistsLoading && playlists?.length === 0 && (
            <p className="px-2 py-2 text-sm text-neutral-400">
              No playlists yet. Make one here, or use "Add to playlist" in any song's ⋮ menu.
            </p>
          )}
          {playlists?.map(p => (
            <Link key={p.id} to={musicPlaylistPath(p.id)} data-testid="music-playlist"
              className="flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-neutral-800/70">
              {p.covers.length > 0
                ? <CoverMosaic covers={p.covers} className="h-14 w-14 shrink-0 rounded" />
                : <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded bg-neutral-800">
                    <ListMusic size={20} className="text-neutral-500" />
                  </span>}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm">{p.name}</span>
                <span className="block text-xs text-neutral-400">Playlist · {songCount(p.trackCount)}</span>
              </span>
            </Link>
          ))}
        </div>
      </section>

      <section>
        <h2 className="mb-2 text-lg font-semibold text-neutral-200">Artists</h2>
        {artists?.length ? (
          <div className="-mx-4 flex gap-4 overflow-x-auto px-4 pb-2 md:mx-0 md:grid md:grid-cols-5 md:px-0">
            {artists.map(a => (
              <Link key={a.channelId} to={artistPath(a)} className="w-24 shrink-0 text-center md:w-auto" data-testid="followed-artist">
                <img src={thumbnailUrl(a.thumbnailUrl)} alt="" loading="lazy"
                  className="mx-auto aspect-square w-24 rounded-full object-cover bg-neutral-800" />
                <p className="mt-2 truncate text-sm">{a.name}</p>
              </Link>
            ))}
          </div>
        ) : (
          <p className="text-sm text-neutral-400">Artists you follow show up here. Open an artist and tap Follow.</p>
        )}
      </section>

      <section>
        <h2 className="mb-2 text-lg font-semibold text-neutral-200">Saved albums and playlists</h2>
        {saved?.length ? <CollectionGrid items={saved} /> : (
          <p className="text-sm text-neutral-400">Open an album or playlist and tap the bookmark to keep it here.</p>
        )}
      </section>
    </div>
  )
}

function NewPlaylist() {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const refresh = useRefreshPlaylists()
  const navigate = useNavigate()

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)}
        className="flex items-center gap-2 rounded-full bg-neutral-800 px-4 py-2 text-sm font-medium hover:bg-neutral-700">
        <Plus size={16} /> New playlist
      </button>
    )
  }

  const create = async () => {
    const trimmed = name.trim()
    if (!trimmed) return
    setBusy(true); setError(null)
    try {
      const id = await musicApi.createPlaylist(trimmed)
      refresh()
      navigate(musicPlaylistPath(id))
    } catch (e) {
      setError(apiErrorMessage(e, "Couldn't make the playlist"))
      setBusy(false)
    }
  }

  return (
    <form onSubmit={e => { e.preventDefault(); void create() }} className="space-y-2">
      <div className="flex gap-2">
        <input autoFocus value={name} onChange={e => setName(e.target.value)} maxLength={100}
          placeholder="Playlist name" aria-label="Playlist name" enterKeyHint="done"
          className="min-w-0 flex-1 rounded-lg bg-neutral-800 px-3 py-2 text-base outline-none focus:ring-2 focus:ring-red-600" />
        <button type="submit" disabled={busy || !name.trim()}
          className="shrink-0 rounded-lg bg-red-600 px-4 text-sm font-semibold text-white disabled:opacity-50">Create</button>
        <button type="button" onClick={() => { setOpen(false); setName('') }}
          className="shrink-0 rounded-lg px-3 text-sm text-neutral-400 hover:text-primary">Cancel</button>
      </div>
      {error && <p className="text-xs text-amber-400">{error}</p>}
    </form>
  )
}
