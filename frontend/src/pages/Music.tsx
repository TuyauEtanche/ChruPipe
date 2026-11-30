/**
 * Music tab: search YouTube Music for songs, albums, artists, playlists and
 * music videos. Without a search: recently played songs on this device.
 * Reads ?q= and ?type= from the URL so results survive going back.
 */
import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ListMusic, Music as MusicIcon, Search, X } from 'lucide-react'
import clsx from 'clsx'
import { apiErrorMessage, musicApi } from '../api/client'
import type { MusicCollection, MusicSearchType } from '../types'
import { LoadingSpinner, ErrorMessage } from '../components/common'
import { thumbnailUrl } from '../utils/playback'
import TrackRow, { artistPath } from '../music/TrackRow'
import { playSong, playTracks, setNowPlayingOpen } from '../music/player'
import { selectCurrentTrack, useMusicStore } from '../music/useMusicStore'

const TYPES: { id: MusicSearchType; label: string }[] = [
  { id: 'songs', label: 'Songs' },
  { id: 'albums', label: 'Albums' },
  { id: 'artists', label: 'Artists' },
  { id: 'playlists', label: 'Playlists' },
  { id: 'videos', label: 'Videos' },
]

export function collectionPath(c: { url: string }): string {
  return `/music/collection?url=${encodeURIComponent(c.url)}`
}

export default function Music() {
  const [params, setParams] = useSearchParams()
  const query = params.get('q')?.trim() ?? ''
  const typeParam = params.get('type') as MusicSearchType | null
  const type: MusicSearchType = TYPES.some(t => t.id === typeParam) ? typeParam! : 'songs'
  const [input, setInput] = useState(query)

  useEffect(() => { setInput(query) }, [query])

  const search = (q: string, t: MusicSearchType = type) => {
    const trimmed = q.trim()
    setParams(trimmed ? { q: trimmed, type: t } : {}, { replace: !!query })
  }

  return (
    <div className="mx-auto max-w-4xl p-4 md:p-6">
      <div className="mb-4 flex items-center gap-2">
        <MusicIcon className="text-red-500" size={24} />
        <h1 className="text-2xl font-bold">Music</h1>
      </div>

      <form
        role="search"
        onSubmit={e => { e.preventDefault(); search(input) }}
        className="relative mb-3"
      >
        <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-neutral-500" />
        <input
          type="text"
          inputMode="search"
          value={input}
          onChange={e => setInput(e.target.value)}
          placeholder="Songs, albums, artists"
          aria-label="Search music"
          enterKeyHint="search"
          className="w-full rounded-full bg-neutral-800 py-2.5 pl-10 pr-10 text-base text-primary
                     placeholder:text-neutral-500 outline-none focus:ring-2 focus:ring-red-600"
        />
        {input && (
          <button type="button" onClick={() => { setInput(''); search('') }} aria-label="Clear search"
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-1.5 text-neutral-400 hover:text-primary">
            <X size={16} />
          </button>
        )}
      </form>

      {query && (
        <div className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 pb-1 md:mx-0 md:px-0" role="tablist" aria-label="Result type">
          {TYPES.map(t => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={t.id === type}
              onClick={() => search(query, t.id)}
              className={clsx(
                'shrink-0 rounded-full px-4 py-1.5 text-sm font-medium transition-colors',
                t.id === type ? 'bg-white text-black' : 'bg-neutral-800 text-neutral-300 hover:bg-neutral-700',
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
      )}

      {query ? <Results query={query} type={type} /> : <MusicHome />}
    </div>
  )
}

function Results({ query, type }: { query: string; type: MusicSearchType }) {
  const navigate = useNavigate()
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['music-search', query, type],
    queryFn: () => musicApi.search(query, type),
    staleTime: 5 * 60_000,
  })

  if (isLoading) return <LoadingSpinner text={`Searching for "${query}"…`} />
  if (isError) return <ErrorMessage message={apiErrorMessage(error, 'Search failed.')} onRetry={refetch} />
  if (!data) return null

  const empty = <p className="py-10 text-center text-sm text-neutral-400">Nothing found for "{query}".</p>

  if (type === 'songs' || type === 'videos') {
    if (data.tracks.length === 0) return empty
    return (
      <div className="-mx-2">
        {data.tracks.map(track => (
          <TrackRow key={track.id} track={track} onPlay={() => playSong(track)} />
        ))}
      </div>
    )
  }

  if (type === 'artists') {
    if (data.artists.length === 0) return empty
    return (
      <div className="-mx-2">
        {data.artists.map(artist => (
          <button
            key={artist.url || artist.name}
            type="button"
            onClick={() => navigate(artistPath(artist.name))}
            className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-neutral-800/70"
          >
            <img src={thumbnailUrl(artist.thumbnailUrl)} alt="" loading="lazy"
              className="h-14 w-14 shrink-0 rounded-full object-cover bg-neutral-800" />
            <span className="min-w-0">
              <span className="block truncate text-sm text-primary">{artist.name}</span>
              <span className="block text-xs text-neutral-400">Artist · see songs</span>
            </span>
          </button>
        ))}
      </div>
    )
  }

  if (data.collections.length === 0) return empty
  return <CollectionGrid items={data.collections} />
}

function CollectionGrid({ items }: { items: MusicCollection[] }) {
  return (
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4">
      {items.map(c => (
        <Link key={c.url} to={collectionPath(c)} className="group min-w-0" data-testid="music-collection">
          <img src={thumbnailUrl(c.thumbnailUrl)} alt="" loading="lazy"
            className="aspect-square w-full rounded-lg object-cover bg-neutral-800 transition-opacity group-hover:opacity-80" />
          <p className="mt-2 truncate text-sm text-primary">{c.title}</p>
          <p className="truncate text-xs text-neutral-400">
            {[c.kind === 'album' ? 'Album' : 'Playlist', c.subtitle, c.trackCount > 0 ? `${c.trackCount} songs` : '']
              .filter(Boolean).join(' · ')}
          </p>
        </Link>
      ))}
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
