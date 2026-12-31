// YoutubePlaylist.tsx: a creator-made YouTube playlist (opened from a channel's Playlists tab)
import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Play, Shuffle } from 'lucide-react'
import { useEndlessScroll, useRestartPlaylist, useYoutubePlaylist } from './useChannelPaging'
import VideoGrid, { VideoGridSkeleton } from '../../../components/video/VideoGrid'
import { ErrorMessage, EmptyState } from '../../../components/common'
import { MAX_PLAYLIST_VIDEOS, buildContext, playlistWatchPath, saveContext, shareContext } from '../playlist/playlistContext'
import { useAppStore } from '../../../store/useAppStore'
import { isVisible } from '../../../utils/visibleVideos'

export default function YoutubePlaylist() {
  const { id = '' } = useParams<{ id: string }>()
  const { header, videos, isLoading, isError, expired, hasNextPage, isFetchingNextPage, fetchNextPage } = useYoutubePlaylist(id)
  const restart = useRestartPlaylist(id)
  const navigate = useNavigate()
  const [starting, setStarting] = useState(false)
  const [startFailed, setStartFailed] = useState(false)

  // Play all / Shuffle: load the rest of the list (up to the cap), remember the order for this session, open the first video
  const start = async (shuffle: boolean) => {
    if (!header || starting) return
    setStarting(true)
    setStartFailed(false)
    try {
      let all = videos
      let more = hasNextPage
      while (more && all.length < MAX_PLAYLIST_VIDEOS) {
        const result = await fetchNextPage()
        if (result.isError || !result.data) throw new Error('page failed')
        all = result.data.pages.flatMap(p => p.videos)
        more = result.hasNextPage
      }
      const context = buildContext(id, header.title, header.uploader, all.filter(v => isVisible(v, useAppStore.getState())), shuffle)
      if (!context.videos.length) { setStartFailed(true); return }
      saveContext(context)
      shareContext(context)
      navigate(playlistWatchPath(context.videos[0], id, 0))
    } catch {
      setStartFailed(true)
    } finally {
      setStarting(false)
    }
  }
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

      {videos.length > 0 && (
        <div className="flex gap-2 mb-6">
          <button className="btn-primary min-h-[44px]" disabled={starting} onClick={() => { void start(false) }}>
            <Play size={14} className="inline mr-1" />{starting ? 'Loading…' : 'Play all'}
          </button>
          <button className="btn-secondary min-h-[44px]" disabled={starting} onClick={() => { void start(true) }}>
            <Shuffle size={14} className="inline mr-1" />Shuffle
          </button>
        </div>
      )}
      {startFailed && <p className="text-sm text-red-400 mb-4" role="alert">Could not start the playlist. Try again.</p>}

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
