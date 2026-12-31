/**
 * An album or playlist from the Music tab: cover, Play and Shuffle, Save to
 * the library, Add to playlist, songs.
 * GET ?url= is the album's or playlist's YouTube link.
 */
import { useLocation, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Bookmark, ListPlus } from 'lucide-react'
import { apiErrorMessage, musicApi } from '../../api/client'
import { ErrorMessage, LoadingSpinner } from '../../components/common'
import { thumbnailUrl } from '../../utils/playback'
import TrackRow from '../../player/TrackRow'
import ListHeader, { HeaderButton } from '../../components/library/ListHeader'
import { playTracks } from '../../player/player'
import { addToMusicPlaylist, isSaved, songCount, useSaved, useToggleSaved } from './library'

export default function MusicCollection() {
  const [params] = useSearchParams()
  // How the player names this page's list and gets back to it
  const location = useLocation()
  const url = params.get('url') ?? ''
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['music-collection', url],
    queryFn: () => musicApi.collection(url),
    enabled: url.length > 0,
    staleTime: 30 * 60_000,
  })
  const { data: saved } = useSaved()
  const toggleSaved = useToggleSaved()

  if (!url) return <ErrorMessage message="No album or playlist given." />
  if (isLoading) return <LoadingSpinner text="Loading…" />
  if (isError || !data) return <ErrorMessage message={apiErrorMessage(error, "Couldn't load this album or playlist.")} onRetry={refetch} />

  const isAlbum = url.includes('OLAK5uy_')
  const isInLibrary = isSaved(saved ?? [], url)
  const collection = {
    kind: isAlbum ? 'album' as const : 'playlist' as const,
    title: data.title, subtitle: data.author, url: data.url || url,
    thumbnailUrl: data.thumbnailUrl, trackCount: data.tracks.length,
  }

  return (
    <div className="mx-auto max-w-4xl p-4 md:p-6">
      <ListHeader
        label={isAlbum ? 'Album' : 'Playlist'}
        title={data.title}
        subtitle={[data.author, songCount(data.tracks.length)].filter(Boolean).join(' · ')}
        tracks={data.tracks}
        cover={<img src={thumbnailUrl(data.thumbnailUrl)} alt=""
          className="aspect-square w-48 shrink-0 rounded-xl object-cover bg-neutral-800 shadow-xl sm:w-56" />}
        actions={<>
          <HeaderButton label={isInLibrary ? 'Remove from your library' : 'Save to your library'} pressed={isInLibrary}
            onClick={() => toggleSaved.mutate({ collection, save: !isInLibrary })}>
            <Bookmark size={18} className={isInLibrary ? 'text-red-500' : ''} fill={isInLibrary ? 'currentColor' : 'none'} />
          </HeaderButton>
          <HeaderButton label="Add all to a playlist" onClick={() => addToMusicPlaylist(data.tracks)} disabled={data.tracks.length === 0}>
            <ListPlus size={18} />
          </HeaderButton>
        </>}
      />

      <div className="-mx-2 mt-6">
        {data.tracks.map((track, i) => (
          <TrackRow
            key={`${track.id}-${i}`}
            track={track}
            number={isAlbum ? i + 1 : undefined}
            onPlay={() => playTracks(data.tracks, i, { title: data.title, to: location.pathname + location.search })}
          />
        ))}
      </div>
    </div>
  )
}
