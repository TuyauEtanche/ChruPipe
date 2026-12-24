/**
 * Popular.tsx
 *
 * Trending/featured content for each service (formerly the Home page).
 * Users can switch between services using the service selector tabs.
 * Only services that support trending are shown.
 *
 * Each visit shows a different mix of popular videos ("Show other videos"
 * picks a new one). More of the same mix loads while scrolling, until the
 * popular videos run out. Each card's ⋮ menu has "Don't show this channel".
 * Hidden channels can be shown again in Settings → Content.
 */

import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { Shuffle } from 'lucide-react'
import { extractorApi, servicesApi } from '../api/client'
import VideoGrid, { VideoGridSkeleton } from '../components/video/VideoGrid'
import { useSuggestedVideos } from '../videoMenu/hiddenVideos'
import { ErrorMessage } from '../components/common'
import { joinPages, useHideChannel, usePopularSeed, useUnhideChannel } from '../popular/hidden'
import HomeChips from '../components/video/HomeChips'
import { useLoadMoreOnScroll } from '../hooks/useLoadMoreOnScroll'
import type { VideoModel } from '../types'

export default function Popular() {
  // Active service tab — defaults to YouTube
  const [activeService, setActiveService] = useState('youtube')
  const navigate = useNavigate()
  const { seed, reshuffle } = usePopularSeed()
  const hide = useHideChannel()
  const unhide = useUnhideChannel()
  const [lastHidden, setLastHidden] = useState<{ url: string; name: string } | null>(null)

  // Fetch supported services to build the tab bar
  const { data: services } = useQuery({
    queryKey: ['services'],
    queryFn: servicesApi.getAll,
    staleTime: Infinity,
  })

  // Popular videos for the active service, a page at a time; the seed picks the mix
  const {
    data, isLoading, isFetching, isError, refetch,
    fetchNextPage, hasNextPage, isFetchingNextPage, isFetchNextPageError,
  } = useInfiniteQuery({
    queryKey: ['trending', activeService, seed],
    queryFn: ({ pageParam }) => extractorApi.getPopular(activeService, seed, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: lastPage => lastPage.nextCursor ?? undefined,
    staleTime: 1000 * 60 * 15, // same mix when coming back within 15 minutes
    gcTime: 1000 * 60 * 30, // keep the loaded pages while a video plays
  })
  const videos = useMemo(() => joinPages(data?.pages ?? []), [data])
  const { videos: visible, ready } = useSuggestedVideos(videos)
  const canLoadMore = !!hasNextPage && !isFetchNextPageError
  const sentinel = useLoadMoreOnScroll(canLoadMore, isFetching, fetchNextPage, visible.length)

  // If Hide Shorts or hiding a channel emptied the list, fetch more right away
  useEffect(() => {
    if (visible.length === 0 && data && canLoadMore && !isFetching) void fetchNextPage()
  }, [visible.length, data, canLoadMore, isFetching, fetchNextPage])

  // Only show services that have a trending/featured feed
  const trendingServices = services?.filter(s => s.supportsTrending) ?? []

  const hideChannel = (video: VideoModel) => {
    hide.mutate({ channelUrl: video.uploaderUrl, channelName: video.uploader })
    setLastHidden({ url: video.uploaderUrl, name: video.uploader })
  }

  return (
    <div className="p-6">

      {/* Phones: Home's chips, with Popular selected */}
      <HomeChips selected="popular" onPick={recency => navigate('/', { state: { recency } })} className="-mt-2 mb-4 md:hidden" />

      {/* Service tab bar */}
      {trendingServices.length > 1 && (
        <div className="flex items-center gap-2 mb-6 flex-wrap">
          {trendingServices.map(service => (
            <button
              key={service.id}
              onClick={() => setActiveService(service.id)}
              className={`px-4 py-1.5 rounded-full text-sm font-medium transition-colors
                ${activeService === service.id
                  ? 'bg-red-600 text-white'
                  : 'bg-neutral-800 text-neutral-400 hover:bg-neutral-700 hover:text-primary'
                }`}
            >
              {service.name}
            </button>
          ))}
        </div>
      )}

      <div className="flex items-center justify-between gap-3 mb-4 px-1">
        <h2 className="text-lg font-semibold">🔥 Trending</h2>
        <button
          type="button"
          onClick={() => { setLastHidden(null); reshuffle() }}
          disabled={isFetching}
          className="btn-secondary text-sm flex items-center gap-1.5 disabled:opacity-50"
        >
          <Shuffle size={14} /> Show other videos
        </button>
      </div>

      {/* Just hid a channel: offer to undo right here */}
      {lastHidden && (
        <div role="status" className="mb-4 flex items-center justify-between gap-3 rounded-xl bg-neutral-900 px-4 py-3 text-sm">
          <span className="min-w-0">
            <span className="font-medium">{lastHidden.name}</span> won't show in Popular.{' '}
            <Link to="/settings/content#hidden-channels" className="text-neutral-400 underline">Manage</Link>
          </span>
          <button
            type="button"
            className="btn-secondary text-sm shrink-0"
            onClick={() => { unhide.mutate(lastHidden.url); setLastHidden(null) }}
          >
            Undo
          </button>
        </div>
      )}

      {/* Content */}
      {(isLoading || (!ready && !isError)) && <VideoGridSkeleton label={`Loading ${activeService} trending`} />}
      {isError && !data && <ErrorMessage message="Could not load trending content." onRetry={refetch} />}
      {data && videos.length === 0 && !hasNextPage && (
        <ErrorMessage message="No trending content available for this service." onRetry={refetch} />
      )}
      {ready && visible.length > 0 && <VideoGrid videos={visible} onHideChannel={hideChannel} suggestion />}

      {data && (videos.length > 0 || hasNextPage) && (
        <div ref={sentinel} className="flex justify-center pt-8 pb-4">
          {isFetchNextPageError ? (
            <ErrorMessage message="Could not load more videos." onRetry={() => void fetchNextPage()} />
          ) : hasNextPage ? (
            <button
              type="button"
              onClick={() => void fetchNextPage()}
              disabled={isFetchingNextPage}
              className="btn-secondary disabled:opacity-60"
            >
              {isFetchingNextPage ? 'Loading…' : 'Load more'}
            </button>
          ) : (
            <p className="text-sm text-neutral-500 text-center">That's all the popular videos for now.</p>
          )}
        </div>
      )}
    </div>
  )
}
