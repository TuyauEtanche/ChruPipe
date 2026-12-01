/**
 * ChruPipe Music's Home tab: what's playing, your library and recently
 * played songs. Search has its own tab (/music/search).
 */
import { Link, Navigate, useLocation } from 'react-router-dom'
import { ChevronRight, Heart, Library, ListMusic, MonitorSmartphone } from 'lucide-react'
import TrackRow from '../music/TrackRow'
import { songCount, useFollowed, useLikes, useMusicPlaylists, useSaved } from '../music/library'
import { playTracks, setNowPlayingOpen } from '../music/player'
import { selectCurrentTrack, useMusicStore } from '../music/useMusicStore'
import { useOfflineStore } from '../offline/useOfflineStore'
import { legacySearchPath } from '../music/tabs'

export default function Music() {
  const { search } = useLocation()
  const moved = legacySearchPath(search)
  if (moved) return <Navigate to={moved} replace />
  return (
    <div className="mx-auto max-w-4xl p-4 md:p-6">
      <h1 className="mb-4 text-2xl font-bold">Music</h1>
      <MusicHome />
    </div>
  )
}

/** No search yet: what's playing and recently played on this device */
function MusicHome() {
  const recent = useMusicStore(s => s.recent)
  const current = useMusicStore(selectCurrentTrack)
  const upcoming = useMusicStore(s => Math.max(0, s.queue.length - s.index - 1))

  return (
    <div className="space-y-6">
      {current && (
        <button
          type="button"
          onClick={() => setNowPlayingOpen(true)}
          className="flex w-full items-center gap-3 rounded-xl bg-neutral-900 p-3 text-left hover:bg-neutral-800"
        >
          <ListMusic className="shrink-0 text-red-500" size={22} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm">Now playing: {current.title}</span>
            <span className="block text-xs text-neutral-400">
              {upcoming > 0 ? `${upcoming} songs up next` : 'Nothing queued after it'}
            </span>
          </span>
        </button>
      )}

      <LibraryShortcuts />

      <section>
        <h2 className="mb-2 text-lg font-semibold text-neutral-200">Recently played</h2>
        {recent.length === 0 ? (
          <p className="text-sm text-neutral-400">
            Search for a song, album or artist to start listening. Music keeps playing while you browse the rest of ChruPipe,
            and on the lock screen.
          </p>
        ) : (
          <div className="-mx-2">
            {recent.map((track, i) => (
              <TrackRow key={track.id} track={track} onPlay={() => playTracks(recent, i)} />
            ))}
          </div>
        )}
      </section>
    </div>
  )
}

/** Music home: a way into liked songs and the rest of the library */
function LibraryShortcuts() {
  const { data: likes } = useLikes()
  const { data: playlists } = useMusicPlaylists()
  const { data: artists } = useFollowed()
  const { data: saved } = useSaved()
  const savedSongs = useOfflineStore(s => Object.values(s.items).filter(i => i.kind === 'song' && i.status === 'done').length)
  const others = [
    playlists?.length ? `${playlists.length} playlist${playlists.length === 1 ? '' : 's'}` : '',
    artists?.length ? `${artists.length} artist${artists.length === 1 ? '' : 's'}` : '',
    saved?.length ? `${saved.length} saved` : '',
  ].filter(Boolean).join(' · ')

  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <Link to="/music/liked" className="flex items-center gap-3 rounded-xl bg-neutral-900 p-3 hover:bg-neutral-800">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-red-600 to-fuchsia-700">
          <Heart size={22} fill="currentColor" className="text-white" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium">Liked songs</span>
          <span className="block text-xs text-neutral-400">{songCount(likes?.length ?? 0)}</span>
        </span>
        <ChevronRight size={18} className="text-neutral-500" />
      </Link>
      <Link to="/music/library" className="flex items-center gap-3 rounded-xl bg-neutral-900 p-3 hover:bg-neutral-800">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-neutral-800">
          <Library size={22} className="text-neutral-300" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium">Your library</span>
          <span className="block truncate text-xs text-neutral-400">{others || 'Playlists, artists and saved albums'}</span>
        </span>
        <ChevronRight size={18} className="text-neutral-500" />
      </Link>
      <Link to="/offline" className="flex items-center gap-3 rounded-xl bg-neutral-900 p-3 hover:bg-neutral-800">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-neutral-800">
          <MonitorSmartphone size={22} className="text-neutral-300" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium">On this device</span>
          <span className="block truncate text-xs text-neutral-400">{savedSongs > 0 ? songCount(savedSongs) : 'Songs to play with no connection'}</span>
        </span>
        <ChevronRight size={18} className="text-neutral-500" />
      </Link>
    </div>
  )
}
