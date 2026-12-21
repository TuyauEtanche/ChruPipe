// YoutubePlaylist.tsx: a creator-made YouTube playlist (opened from a channel's Playlists tab)
import { Link, useParams } from 'react-router-dom'
import { useEndlessScroll, useRestartPlaylist, useYoutubePlaylist } from '../hooks/useChannelPaging'
import VideoGrid, { VideoGridSkeleton } from '../components/video/VideoGrid'
import { ErrorMessage, EmptyState } from '../components/common'

export default function YoutubePlaylist() {
  const { id = '' } = useParams<{ id: string }>()
  const { header, videos, isLoading, isError, expired, hasNextPage, isFetchingNextPage, fetchNextPage } = useYoutubePlaylist(id)
  const restart = useRestartPlaylist(id)
  const sentinel = useEndlessScroll(hasNextPage && !isError, isFetchingNextPage, fetchNextPage)

  if (isLoading) return <div className="p-6"><VideoGridSkeleton label="Loading playlist" /></div>
  if (isError && !header) {
    return <ErrorMessage message={expired ? 'This list went out of date.' : 'Could not load this playlist.'} onRetry={() => { void restart() }} />
  }
  if (!header) return null

  return (
    <div className="p-6">
      <h1 className="text-2xl font-bold mb-1">{header.title || 'Playlist'}</h1>
      <p className="text-sm text-neutral-400 mb-6">
        {header.uploader && (header.uploaderUrl
          ? <Link to={`/channel?url=${encodeURIComponent(header.uploaderUrl)}`} className="hover:underline">{header.uploader}</Link>
          : header.uploader)}
        {header.uploader && header.videoCount >= 0 && ' · '}
        {header.videoCount >= 0 && `${header.videoCount} ${header.videoCount === 1 ? 'video' : 'videos'}`}
      </p>

      {videos.length === 0
        ? <EmptyState icon="📋" title="No videos" subtitle="This playlist has no videos you can watch." />
        : <VideoGrid videos={videos} />}
      {isFetchingNextPage && <div className="mt-4"><VideoGridSkeleton count={4} label="Loading more videos" /></div>}
      {isError && (
        <ErrorMessage
          message={expired ? 'This list went out of date.' : 'Could not load more videos.'}
          onRetry={expired ? () => { void restart() } : () => { void fetchNextPage() }}
        />
      )}
      {hasNextPage && !isError && <div ref={sentinel} className="h-8" aria-hidden />}
    </div>
  )
}
