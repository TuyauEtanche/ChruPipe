/**
 * Music's Search tab: search YouTube Music for songs, albums, artists,
 * playlists and music videos, and YouTube for podcasts (or look up a pasted
 * podcast link). Reads ?q= and ?type= from the URL so results
 * survive going back.
 */
import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Search, X } from 'lucide-react'
import clsx from 'clsx'
import { apiErrorMessage, musicApi } from '../api/client'
import type { MusicSearchType } from '../types'
import { LoadingSpinner, ErrorMessage } from '../components/common'
import { thumbnailUrl } from '../utils/playback'
import TrackRow from '../music/TrackRow'
import PodcastResults from '../music/PodcastSearch'
import CollectionGrid from '../music/CollectionGrid'
import OtherSideSearch from '../components/layout/OtherSideSearch'
import { artistPath } from '../music/library'
import { playSong } from '../music/player'

/** Podcasts are searched on their own endpoint, not YouTube Music's */
type SearchTab = MusicSearchType | 'podcasts'

const TYPES: { id: SearchTab; label: string }[] = [
  { id: 'songs', label: 'Songs' },
  { id: 'albums', label: 'Albums' },
  { id: 'artists', label: 'Artists' },
  { id: 'playlists', label: 'Playlists' },
  { id: 'videos', label: 'Videos' },
  { id: 'podcasts', label: 'Podcasts' },
]

export default function MusicSearch() {
  const [params, setParams] = useSearchParams()
  const query = params.get('q')?.trim() ?? ''
  const typeParam = params.get('type') as SearchTab | null
  const type: SearchTab = TYPES.some(t => t.id === typeParam) ? typeParam! : 'songs'
  const [input, setInput] = useState(query)

  useEffect(() => { setInput(query) }, [query])

  const search = (q: string, t: SearchTab = type) => {
    const trimmed = q.trim()
    setParams(trimmed ? { q: trimmed, type: t } : {}, { replace: !!query })
  }

  return (
    <div className="mx-auto max-w-4xl p-4 md:p-6">
      <h1 className="mb-4 text-2xl font-bold">Search</h1>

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
          placeholder="What do you want to listen to?"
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

      <OtherSideSearch current="music" query={query} className="-mt-1 mb-2" />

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

      {query ? (type === 'podcasts' ? <PodcastResults query={query} /> : <Results query={query} type={type} />) : (
        <p className="py-6 text-center text-sm text-neutral-400">Find songs, albums, artists, playlists and podcasts.</p>
      )}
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
            onClick={() => navigate(artistPath(artist))}
            className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-neutral-800/70"
          >
            <img src={thumbnailUrl(artist.thumbnailUrl)} alt="" loading="lazy"
              className="h-14 w-14 shrink-0 rounded-full object-cover bg-neutral-800" />
            <span className="min-w-0">
              <span className="block truncate text-sm text-primary">{artist.name}</span>
              <span className="block text-xs text-neutral-400">Artist</span>
            </span>
          </button>
        ))}
      </div>
    )
  }

  if (data.collections.length === 0) return empty
  return <CollectionGrid items={data.collections} />
}

