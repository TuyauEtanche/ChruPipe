/**
 * The Create tab's sheet. For now it makes a playlist: pick "Playlist",
 * name it, and its page opens.
 */
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ListMusic, X } from 'lucide-react'
import { apiErrorMessage, musicApi } from '../api/client'
import { musicPlaylistPath, useRefreshPlaylists } from './library'

export default function CreateSheet({ onClose }: { onClose: () => void }) {
  const [naming, setNaming] = useState(false)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const refresh = useRefreshPlaylists()
  const navigate = useNavigate()

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const create = async () => {
    const trimmed = name.trim()
    if (!trimmed) return
    setBusy(true); setError(null)
    try {
      const id = await musicApi.createPlaylist(trimmed)
      refresh()
      onClose()
      navigate(musicPlaylistPath(id))
    } catch (e) {
      setError(apiErrorMessage(e, "Couldn't make the playlist"))
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-[110] flex items-end justify-center bg-black/60 sm:items-center" onClick={onClose}>
      <div role="dialog" aria-label="Create"
        className="w-full rounded-t-2xl bg-neutral-900 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl sm:max-w-md sm:rounded-2xl"
        onClick={e => e.stopPropagation()}>
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-base font-semibold">Create</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-full p-1.5 text-neutral-400 hover:bg-neutral-800">
            <X size={18} />
          </button>
        </div>

        {!naming ? (
          <button type="button" onClick={() => setNaming(true)}
            className="flex w-full items-center gap-4 rounded-xl p-2 text-left hover:bg-neutral-800">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-neutral-800">
              <ListMusic size={22} className="text-neutral-200" />
            </span>
            <span className="min-w-0">
              <span className="block font-semibold">Playlist</span>
              <span className="block text-sm text-neutral-400">Build a playlist of songs</span>
            </span>
          </button>
        ) : (
          <form onSubmit={e => { e.preventDefault(); void create() }} className="space-y-3 pt-1">
            <input autoFocus value={name} onChange={e => setName(e.target.value)} maxLength={100}
              placeholder="Playlist name" aria-label="Playlist name" enterKeyHint="done"
              className="w-full rounded-lg bg-neutral-800 px-3 py-2.5 text-base outline-none focus:ring-2 focus:ring-red-600" />
            {error && <p className="text-xs text-amber-400">{error}</p>}
            <button type="submit" disabled={busy || !name.trim()}
              className="w-full rounded-full bg-red-600 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
              Create playlist
            </button>
          </form>
        )}
      </div>
    </div>
  )
}
