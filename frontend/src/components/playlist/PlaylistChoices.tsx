/**
 * The playlists, each checked when it holds the video (tap to add or remove), and a form for a new one.
 * Used by the Watch page's dialog and by the video cards' menu.
 */
import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import clsx from 'clsx'
import { Check, ListVideo, Plus } from 'lucide-react'
import { usePlaylists, usePlaylistsContaining } from '../../hooks'
import { thumbnailUrl as resolveThumbnailUrl } from '../../utils/playback'
import { createAndAdd, togglePlaylist, type PlaylistResult, type PlaylistVideo } from './playlistActions'

export default function PlaylistChoices({ video, listClassName, focusFirst }: {
  video: PlaylistVideo
  listClassName?: string
  /** Put the focus on the first playlist (not the name field: the phone's keyboard would pop up) */
  focusFirst?: boolean
}) {
  const client = useQueryClient()
  const { data: playlists, isLoading, isError } = usePlaylists()
  const containing = usePlaylistsContaining(video.videoId)
  const [result, setResult] = useState<PlaylistResult | null>(null)
  const [naming, setNaming] = useState(false)
  const [name, setName] = useState('')
  // A ref as well: a second tap can land before the next render
  const running = useRef(new Set<number | 'new'>())
  const [busy, setBusy] = useState<ReadonlySet<number | 'new'>>(new Set())
  const list = useRef<HTMLDivElement>(null)
  const ready = !!playlists

  useEffect(() => {
    if (focusFirst && ready) list.current?.querySelector('button')?.focus({ preventScroll: true })
  }, [focusFirst, ready])

  const run = async (key: number | 'new', work: () => Promise<PlaylistResult>) => {
    if (running.current.has(key)) return
    running.current.add(key)
    setBusy(new Set(running.current))
    const outcome = await work()
    running.current.delete(key)
    setBusy(new Set(running.current))
    setResult(outcome)
    return outcome
  }

  const create = async () => {
    const trimmed = name.trim()
    if (!trimmed) return
    // Once the playlist exists the form closes, or trying again would make a second one: its row is there to tap
    if ((await run('new', () => createAndAdd(client, trimmed, video)))?.created) {
      setName('')
      setNaming(false)
    }
  }

  return (
    <div>
      <div ref={list} className={listClassName}>
        {isLoading && <p className="py-4 text-center text-sm text-neutral-400">Loading playlists...</p>}
        {playlists?.length === 0 && !naming && (
          <p className="py-4 text-center text-sm text-neutral-400">No playlists yet. Create one below.</p>
        )}
        {playlists?.map(playlist => {
          const itemIds = containing.data?.find(m => m.playlistId === playlist.id)?.itemIds ?? []
          const checked = itemIds.length > 0
          // Not `disabled`, which would drop the keyboard focus while the request runs
          const off = !containing.data || busy.has(playlist.id)
          return (
            <button
              key={playlist.id}
              type="button"
              aria-pressed={checked}
              aria-disabled={off}
              onClick={() => { if (!off) void run(playlist.id, () => togglePlaylist(client, playlist, itemIds, video)) }}
              className={clsx('flex min-h-11 w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-neutral-800',
                off && 'opacity-50')}
            >
              <span className="flex h-8 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-neutral-800">
                {playlist.thumbnailUrl
                  ? <img src={resolveThumbnailUrl(playlist.thumbnailUrl)} alt="" className="h-full w-full object-cover" />
                  : <ListVideo size={16} className="text-neutral-600" />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{playlist.name}</span>
                <span className="block text-xs text-neutral-400">{playlist.videoCount} videos</span>
              </span>
              {checked && (
                <span className="flex shrink-0 items-center gap-1 text-xs text-green-500">
                  <Check size={16} /> Added
                </span>
              )}
            </button>
          )
        })}
      </div>

      <p role="status" className={clsx('px-3 text-xs', result?.error || isError || containing.isError ? 'text-red-400' : 'text-green-500',
        (result || isError || containing.isError) && 'py-2')}>
        {isError || containing.isError ? "Couldn't load your playlists" : result?.text}
      </p>

      <div className="border-t border-neutral-800 px-3 pt-2">
        {naming ? (
          <div className="space-y-2 pb-1">
            <input
              autoFocus
              value={name}
              onChange={e => setName(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void create() } }}
              placeholder="Playlist name"
              aria-label="Playlist name"
              maxLength={200}
              className="input text-base"
            />
            <div className="flex gap-2">
              <button type="button" onClick={() => void create()} disabled={busy.has('new')} className="btn-primary flex-1 text-sm">
                Create & add
              </button>
              <button type="button" onClick={() => setNaming(false)} className="btn-secondary text-sm">Cancel</button>
            </div>
          </div>
        ) : (
          <button type="button" onClick={() => setNaming(true)}
            className="flex min-h-11 w-full items-center gap-2 text-sm text-neutral-300 transition-colors hover:text-primary">
            <Plus size={16} className="text-red-500" />
            New playlist
          </button>
        )}
      </div>
    </div>
  )
}
