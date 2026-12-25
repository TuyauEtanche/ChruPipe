/** Your liked songs, newest first */
import { Heart } from 'lucide-react'
import { apiErrorMessage } from '../../api/client'
import { ErrorMessage, LoadingSpinner } from '../../components/common'
import TrackRow from '../../player/TrackRow'
import ListHeader from '../../components/library/ListHeader'
import { playTracks } from '../../player/player'
import { songCount, useLikes } from './library'

export default function MusicLiked() {
  const { data, isLoading, isError, error, refetch } = useLikes()

  if (isLoading) return <LoadingSpinner text="Loading…" />
  if (isError || !data) return <ErrorMessage message={apiErrorMessage(error, "Couldn't load your liked songs.")} onRetry={refetch} />

  return (
    <div className="mx-auto max-w-4xl p-4 md:p-6">
      <ListHeader
        label="Playlist"
        title="Liked songs"
        subtitle={songCount(data.length)}
        tracks={data}
        cover={
          <div className="flex aspect-square w-48 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-red-600 to-fuchsia-700 shadow-xl sm:w-56">
            <Heart size={72} fill="currentColor" className="text-white" />
          </div>
        }
      />
      <div className="-mx-2 mt-6">
        {data.length === 0 && (
          <p className="px-2 py-6 text-center text-sm text-neutral-400">
            Songs you like show up here. Tap the heart in the player, or Like in a song's ⋮ menu.
          </p>
        )}
        {data.map((track, i) => (
          <TrackRow key={track.id} track={track} onPlay={() => playTracks(data, i, { title: 'Liked songs', to: '/music/liked' })} />
        ))}
      </div>
    </div>
  )
}
