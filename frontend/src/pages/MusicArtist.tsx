/**
 * An artist's page: picture, Follow, Play/Shuffle their top songs, Radio,
 * their albums and singles, and music videos.
 */
import { useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Radio, UserCheck, UserPlus } from 'lucide-react'
import clsx from 'clsx'
import { apiErrorMessage, musicApi } from '../api/client'
import { ErrorMessage, LoadingSpinner } from '../components/common'
import { thumbnailUrl } from '../utils/playback'
import TrackRow from '../music/TrackRow'
import CollectionGrid from '../music/CollectionGrid'
import ListHeader from '../music/ListHeader'
import { playTracks, startRadio } from '../music/player'
import { isChannelId, isFollowing, useFollowed, useToggleFollow } from '../music/library'

function formatFollowers(n: number): string {
  if (n < 0) return ''
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1).replace(/\.0$/, '')}M subscribers`
  if (n >= 1_000) return `${(n / 1_000).toFixed(n >= 10_000 ? 0 : 1).replace(/\.0$/, '')}K subscribers`
  return `${n} subscribers`
}

export default function MusicArtist() {
  const channelId = useParams().id ?? ''
  const valid = isChannelId(channelId)
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['music-artist', channelId],
    queryFn: () => musicApi.artist(channelId),
    enabled: valid,
    staleTime: 30 * 60_000,
  })
  const { data: followed } = useFollowed()
  const toggleFollow = useToggleFollow()

  if (!valid) return <ErrorMessage message="This isn't an artist link." />
  if (isLoading) return <LoadingSpinner text="Loading the artist…" />
  if (isError || !data) return <ErrorMessage message={apiErrorMessage(error, "Couldn't load this artist.")} onRetry={refetch} />

  const following = isFollowing(followed ?? [], data.channelId, data.name)
  const songs = data.topSongs.length > 0 ? data.topSongs : data.videos
  const followButton = (
    <button type="button" disabled={toggleFollow.isPending}
      onClick={() => toggleFollow.mutate({
        artist: { name: data.name, url: data.url, thumbnailUrl: data.thumbnailUrl },
        // Unfollow the saved channel, which may be another of the artist's channels
        channelId: followed?.find(a => isFollowing([a], data.channelId, data.name))?.channelId ?? data.channelId,
        follow: !following,
      })}
      aria-pressed={following}
      className={clsx('flex items-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold disabled:opacity-50',
        following ? 'border border-neutral-600 text-neutral-200 hover:bg-neutral-800' : 'bg-white text-black hover:bg-neutral-200')}>
      {following ? <><UserCheck size={18} /> Following</> : <><UserPlus size={18} /> Follow</>}
    </button>
  )

  return (
    <div className="mx-auto max-w-4xl p-4 md:p-6">
      <ListHeader
        label="Artist"
        title={data.name}
        subtitle={formatFollowers(data.subscriberCount)}
        tracks={songs}
        cover={<img src={thumbnailUrl(data.thumbnailUrl)} alt=""
          className="aspect-square w-40 shrink-0 rounded-full object-cover bg-neutral-800 shadow-xl sm:w-48" />}
        actions={<>
          {followButton}
          {songs[0] && (
            <button type="button" onClick={() => startRadio(songs[0])} aria-label={`${data.name} radio`} title="Radio"
              className="rounded-full bg-neutral-800 p-2.5 text-neutral-200 hover:bg-neutral-700">
              <Radio size={18} />
            </button>
          )}
        </>}
      />

      {data.topSongs.length > 0 && (
        <section className="mt-8">
          <h2 className="mb-2 text-lg font-semibold text-neutral-200">Top songs</h2>
          <div className="-mx-2">
            {data.topSongs.map((track, i) => (
              <TrackRow key={track.id} track={track} onPlay={() => playTracks(data.topSongs, i)} />
            ))}
          </div>
        </section>
      )}

      {data.albums.length > 0 && (
        <section className="mt-8">
          <h2 className="mb-3 text-lg font-semibold text-neutral-200">Albums and singles</h2>
          <CollectionGrid items={data.albums} showKind={false} />
        </section>
      )}

      {data.videos.length > 0 && (
        <section className="mt-8">
          <h2 className="mb-2 text-lg font-semibold text-neutral-200">Videos</h2>
          <div className="-mx-2">
            {data.videos.map((track, i) => (
              <TrackRow key={track.id} track={track} onPlay={() => playTracks(data.videos, i)} />
            ))}
          </div>
        </section>
      )}

      {data.topSongs.length === 0 && data.albums.length === 0 && data.videos.length === 0 && (
        <p className="mt-8 text-center text-sm text-neutral-400">YouTube didn't give any songs for this artist.</p>
      )}
    </div>
  )
}
