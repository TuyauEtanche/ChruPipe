// Channel.tsx
import { useParams, useSearchParams } from 'react-router-dom'
import { useChannel, useSubscribe, useSubscriptions, useUnsubscribe } from '../hooks'
import { channelTabFor, useChannelPlaylists, useChannelTabVideos, useChannelVideos, useEndlessScroll, useRestartChannel } from '../hooks/useChannelPaging'
import VideoGrid, { VideoGridSkeleton } from '../components/video/VideoGrid'
import ChannelTabs from '../components/video/ChannelTabs'
import ChannelPlaylistGrid from '../components/video/ChannelPlaylistGrid'
import { LoadingSpinner, ErrorMessage, EmptyState } from '../components/common'
import { Bell, BellOff } from 'lucide-react'
import { useAppStore } from '../store/useAppStore'
import { formatSubscribers } from '../utils/format'

/** The Videos tab: the channel's first page, then more as you scroll */
function ChannelVideosTab({ channel }: { channel: Parameters<typeof useChannelVideos>[0] }) {
  const { videos, hasNextPage, isFetchingNextPage, fetchNextPage, isError, expired } = useChannelVideos(channel)
  const restart = useRestartChannel()
  const sentinel = useEndlessScroll(hasNextPage && !isError, isFetchingNextPage, fetchNextPage)
  return (
    <div className="p-6">
      <VideoGrid videos={videos} title="Videos" />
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

/** The Shorts or Live tab: loaded when opened, then more as you scroll */
function ChannelOtherVideosTab({ url, tab }: { url: string; tab: 'shorts' | 'live' }) {
  const { videos, isLoading, isError, expired, hasNextPage, isFetchingNextPage, fetchNextPage } = useChannelTabVideos(url, tab)
  const restart = useRestartChannel()
  const sentinel = useEndlessScroll(hasNextPage && !isError, isFetchingNextPage, fetchNextPage)
  const label = tab === 'live' ? 'live streams' : 'Shorts'
  if (isLoading) return <div className="p-6"><VideoGridSkeleton count={8} label={`Loading ${label}`} /></div>
  if (isError && !videos.length) {
    return <ErrorMessage message={`Could not load ${label}.`} onRetry={expired ? () => { void restart() } : () => { void fetchNextPage() }} />
  }
  if (!videos.length) return <div className="p-6"><EmptyState icon="📭" title={`No ${label}`} subtitle={`This channel has no ${label} yet.`} /></div>
  return (
    <div className="p-6">
      <VideoGrid videos={videos} />
      {isFetchingNextPage && <div className="mt-4"><VideoGridSkeleton count={4} label={`Loading more ${label}`} /></div>}
      {isError && (
        <ErrorMessage message={`Could not load more ${label}.`} onRetry={expired ? () => { void restart() } : () => { void fetchNextPage() }} />
      )}
      {hasNextPage && !isError && <div ref={sentinel} className="h-8" aria-hidden />}
    </div>
  )
}

/** The Playlists tab: the creator's own YouTube playlists */
function ChannelPlaylistsTab({ url }: { url: string }) {
  const { playlists, isLoading, isError, expired, hasNextPage, isFetchingNextPage, fetchNextPage, refetch } =
    useChannelPlaylists(url, true)
  const restart = useRestartChannel()
  const sentinel = useEndlessScroll(hasNextPage && !isError, isFetchingNextPage, fetchNextPage)
  if (isLoading) return <div className="p-6"><VideoGridSkeleton count={8} label="Loading playlists" /></div>
  if (isError && !playlists.length) {
    return <ErrorMessage message="Could not load playlists." onRetry={expired ? () => { void restart() } : () => { void refetch() }} />
  }
  if (!playlists.length) return <div className="p-6"><EmptyState icon="📋" title="No playlists" subtitle="This channel has not made any playlists." /></div>
  return (
    <div className="p-6">
      <ChannelPlaylistGrid playlists={playlists} />
      {isFetchingNextPage && <div className="mt-4"><VideoGridSkeleton count={4} label="Loading more playlists" /></div>}
      {isError && (
        <ErrorMessage
          message={expired ? 'This list went out of date.' : 'Could not load more playlists.'}
          onRetry={expired ? () => { void restart() } : () => { void fetchNextPage() }}
        />
      )}
      {hasNextPage && !isError && <div ref={sentinel} className="h-8" aria-hidden />}
    </div>
  )
}

export default function Channel() {
  const { id } = useParams<{ id: string }>()
  const [searchParams, setSearchParams] = useSearchParams()
  const channelUrl = searchParams.get('url') ?? ''
  const channelKey = channelUrl || id || ''
  const { data: channel, isLoading, isError, refetch } = useChannel(channelKey)
  const { data: subscriptions } = useSubscriptions()
  const subscribe = useSubscribe()
  const unsubscribe = useUnsubscribe()
  const hideShorts = useAppStore(s => s.hideShorts)

  if (isLoading) return <LoadingSpinner text="Loading channel..." />
  if (isError || !channel) return <ErrorMessage message="Could not load channel." onRetry={refetch} />

  // Only YouTube channels have these tabs; a legacy service's channel shows just its videos
  const isYouTube = channel.service === 'youtube'
  const tab = isYouTube ? channelTabFor(searchParams.get('tab'), hideShorts) : 'videos'

  const sub = subscriptions?.find(s =>
    s.channelId === id || s.channelUrl === channel?.url || s.channelUrl === channelUrl
  )

  const handleSubscribeToggle = () => {
    if (sub) {
      unsubscribe.mutate(sub.id)
    } else {
      subscribe.mutate({
        channelId: channel.id,
        channelName: channel.name,
        channelUrl: channel.url,
        avatarUrl: channel.avatarUrl,
      })
    }
  }

  return (
    <div>
      {/* Banner */}
      {channel.bannerUrl && (
        <div className="h-40 bg-neutral-800 overflow-hidden">
          <img src={channel.bannerUrl} alt="" className="w-full h-full object-cover" />
        </div>
      )}

      {/* Channel info */}
      <div className="px-6 py-4 flex items-center gap-4 border-b border-neutral-800">
        <img
          src={channel.avatarUrl}
          alt={channel.name}
          className="w-16 h-16 rounded-full bg-neutral-800"
          onError={(e) => { (e.target as HTMLImageElement).style.display = 'none' }}
        />
        <div className="flex-1">
          <h1 className="text-xl font-bold">{channel.name}</h1>
          {channel.subscriberCount > 0 && (
            <p className="text-sm text-neutral-400">
              {formatSubscribers(channel.subscriberCount)}
            </p>
          )}
        </div>
        <button onClick={handleSubscribeToggle} className={sub ? 'btn-secondary' : 'btn-primary'}>
          {sub ? <><BellOff size={14} className="inline mr-1" />Unsubscribe</> : <><Bell size={14} className="inline mr-1" />Subscribe</>}
        </button>
      </div>

      {isYouTube && <ChannelTabs
        tab={tab}
        hideShorts={hideShorts}
        onChange={next => setSearchParams(prev => {
          const params = new URLSearchParams(prev)
          if (next === 'videos') params.delete('tab'); else params.set('tab', next)
          return params
        }, { replace: true })}
      />}

      {tab === 'playlists' ? <ChannelPlaylistsTab url={channel.url} />
        : tab === 'shorts' || tab === 'live' ? <ChannelOtherVideosTab url={channel.url} tab={tab} />
        : <ChannelVideosTab channel={channel} />}
    </div>
  )
}
