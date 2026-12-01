/**
 * "Add to playlist" sheet for the Music tab: pick one of your music playlists
 * or make a new one. Opened with addToMusicPlaylist(tracks).
 */
import { useEffect, useState } from 'react'
import { Check, ListMusic, Loader2, Plus, X } from 'lucide-react'
import { apiErrorMessage, musicApi } from '../api/client'
import { thumbnailUrl } from '../utils/playback'
import { closePlaylistPicker, songCount, useMusicPlaylists, usePlaylistPicker, useRefreshPlaylists } from './library'

export default function PlaylistPicker() {
  const tracks = usePlaylistPicker(s => s.tracks)
  const open = tracks.length > 0
  const { data: playlists, isLoading } = useMusicPlaylists()
  const refresh = useRefreshPlaylists()
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) { setName(''); setMessage(null); setError(null); setBusy(false) }
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') closePlaylistPicker() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  if (!open) return null

  const done = (text: string) => {
    setMessage(text)
    window.setTimeout(closePlaylistPicker, 900)
  }

  const addTo = async (id: number, playlistName: string) => {
    setBusy(true); setError(null)
    try {
      const added = await musicApi.addToPlaylist(id, tracks)
      refresh(id)
      done(added === 0 ? `Already in ${playlistName}` : `Added to ${playlistName}`)
    } catch (e) {
      setError(apiErrorMessage(e, "Couldn't add to the playlist"))
      setBusy(false)
    }
  }

  const create = async () => {
    const trimmed = name.trim()
    if (!trimmed) return
    setBusy(true); setError(null)
    try {
      await musicApi.createPlaylist(trimmed, tracks)
      refresh()
      done(`Added to ${trimmed}`)
    } catch (e) {
      setError(apiErrorMessage(e, "Couldn't make the playlist"))
      setBusy(false)
    }
  }

  const what = tracks.length === 1 ? tracks[0].title : songCount(tracks.length)

  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/60 sm:items-center"
      onClick={closePlaylistPicker}>
      <div
        role="dialog"
        aria-label="Add to playlist"
        onClick={e => e.stopPropagation()}
        className="flex max-h-sheet w-full max-w-md flex-col rounded-t-2xl bg-neutral-900 pb-[env(safe-area-inset-bottom)] shadow-2xl sm:rounded-2xl"
      >
        <div className="flex items-center gap-3 border-b border-neutral-800 px-4 py-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-semibold">Add to playlist</h2>
            <p className="truncate text-xs text-neutral-400">{what}</p>
          </div>
          <button type="button" onClick={closePlaylistPicker} aria-label="Close"
            className="rounded-full p-2 text-neutral-400 hover:bg-neutral-800 hover:text-primary">
            <X size={18} />
          </button>
        </div>

        {message ? (
          <p className="flex items-center justify-center gap-2 px-4 py-10 text-sm" role="status">
            <Check size={18} className="text-green-500" /> {message}
          </p>
        ) : (
          <>
            <form
              onSubmit={e => { e.preventDefault(); void create() }}
              className="flex gap-2 px-4 pt-3"
            >
              <input
                value={name}
                onChange={e => setName(e.target.value)}
                maxLength={100}
                placeholder="New playlist name"
                aria-label="New playlist name"
                enterKeyHint="done"
                className="min-w-0 flex-1 rounded-lg bg-neutral-800 px-3 py-2 text-base outline-none focus:ring-2 focus:ring-red-600"
              />
              <button type="submit" disabled={busy || !name.trim()}
                className="flex shrink-0 items-center gap-1 rounded-lg bg-red-600 px-3 text-sm font-semibold text-white disabled:opacity-50">
                <Plus size={16} /> Create
              </button>
            </form>
            {error && <p className="px-4 pt-2 text-xs text-amber-400">{error}</p>}
            <div className="mt-2 min-h-0 flex-1 overflow-y-auto overscroll-y-contain px-2 pb-3">
              {isLoading && <Loader2 className="mx-auto my-6 animate-spin text-neutral-500" />}
              {playlists?.length === 0 && (
                <p className="px-2 py-6 text-center text-sm text-neutral-400">No playlists yet. Name one above.</p>
              )}
              {playlists?.map(p => (
                <button key={p.id} type="button" disabled={busy} onClick={() => void addTo(p.id, p.name)}
                  className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-neutral-800 disabled:opacity-50">
                  {p.covers[0] ? (
                    <img src={thumbnailUrl(p.covers[0])} alt="" className="h-11 w-11 shrink-0 rounded object-cover bg-neutral-800" />
                  ) : (
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded bg-neutral-800">
                      <ListMusic size={18} className="text-neutral-500" />
                    </span>
                  )}
                  <span className="min-w-0">
                    <span className="block truncate text-sm">{p.name}</span>
                    <span className="block text-xs text-neutral-400">{songCount(p.trackCount)}</span>
                  </span>
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
