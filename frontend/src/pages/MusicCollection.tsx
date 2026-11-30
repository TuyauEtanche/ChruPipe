/**
 * An album or playlist from the Music tab: cover, Play and Shuffle, songs.
 * GET ?url= is the album's or playlist's YouTube link.
 */
import { useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Play, Shuffle } from 'lucide-react'
import { apiErrorMessage, musicApi } from '../api/client'
import { ErrorMessage, LoadingSpinner } from '../components/common'
import { thumbnailUrl } from '../utils/playback'
import TrackRow from '../music/TrackRow'
import { playTracks } from '../music/player'
import { shuffleUpcoming } from '../music/queue'
import { useMusicStore } from '../music/useMusicStore'

export default function MusicCollection() {
  const [params] = useSearchParams()
  const url = params.get('url') ?? ''
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['music-collection', url],
    queryFn: () => musicApi.collection(url),
    enabled: url.length > 0,
    staleTime: 30 * 60_000,
  })

  if (!url) return <ErrorMessage message="No album or playlist given." />
  if (isLoading) return <LoadingSpinner text="Loading…" />
  if (isError || !data) return <ErrorMessage message={apiErrorMessage(error, "Couldn't load this album or playlist.")} onRetry={refetch} />

  const isAlbum = url.includes('OLAK5uy_')
  const playShuffled = () => {
    if (data.tracks.length === 0) return
    // Shuffle the whole list (start from a random song), without turning shuffle on for later
    const start = Math.floor(Math.random() * data.tracks.length)
    const reordered = [data.tracks[start], ...data.tracks.filter((_, i) => i !== start)]
    const wasOn = useMusicStore.getState().shuffle
    playTracks(wasOn ? reordered : shuffleUpcoming(reordered, 0), 0)
  }

  return (
    <div className="mx-auto max-w-4xl p-4 md:p-6">
      <div className="flex flex-col items-center gap-4 text-center sm:flex-row sm:items-end sm:text-left">
        <img src={thumbnailUrl(data.thumbnailUrl)} alt=""
          className="aspect-square w-48 shrink-0 rounded-xl object-cover bg-neutral-800 shadow-xl sm:w-56" />
        <div className="min-w-0">
          <p className="text-xs uppercase tracking-widest text-neutral-400">{isAlbum ? 'Album' : 'Playlist'}</p>
          <h1 className="mt-1 text-2xl font-bold md:text-3xl">{data.title}</h1>
          <p className="mt-1 text-sm text-neutral-400">
            {[data.author, `${data.tracks.length} songs`].filter(Boolean).join(' · ')}
          </p>
          <div className="mt-4 flex justify-center gap-3 sm:justify-start">
            <button type="button" onClick={() => playTracks(data.tracks, 0)} disabled={data.tracks.length === 0}
              className="flex items-center gap-2 rounded-full bg-red-600 px-6 py-2.5 text-sm font-semibold text-white hover:bg-red-500 disabled:opacity-50">
              <Play size={18} fill="currentColor" /> Play
            </button>
            <button type="button" onClick={playShuffled} disabled={data.tracks.length === 0}
              className="flex items-center gap-2 rounded-full bg-neutral-800 px-6 py-2.5 text-sm font-semibold hover:bg-neutral-700 disabled:opacity-50">
              <Shuffle size={18} /> Shuffle
            </button>
          </div>
        </div>
      </div>

      <div className="-mx-2 mt-6">
        {data.tracks.map((track, i) => (
          <TrackRow
            key={`${track.id}-${i}`}
            track={track}
            number={isAlbum ? i + 1 : undefined}
            onPlay={() => playTracks(data.tracks, i)}
          />
        ))}
      </div>
    </div>
  )
}
