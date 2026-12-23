/**
 * Popular.tsx
 *
 * Trending/featured content for each service (formerly the Home page).
 * Users can switch between services using the service selector tabs.
 * Only services that support trending are shown.
 *
 * Each visit shows a different mix of popular videos ("Show other videos"
 * picks a new one), and each card has a "Don't show this channel" button.
 * Hidden channels can be shown again in Settings → Content.
 */

import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Shuffle } from 'lucide-react'
import { extractorApi, servicesApi } from '../api/client'
import VideoGrid, { VideoGridSkeleton } from '../components/video/VideoGrid'
import { ErrorMessage } from '../components/common'
import { useHideChannel, usePopularSeed, useUnhideChannel } from '../popular/hidden'
import type { VideoModel } from '../types'

export default function Popular() {
  // Active service tab — defaults to YouTube
  const [activeService, setActiveService] = useState('youtube')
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

  // Fetch trending for the active service; the seed picks which popular videos
  const { data, isLoading, isFetching, isError, refetch } = useQuery({
    queryKey: ['trending', activeService, seed],
    queryFn: () => extractorApi.getTrending(activeService, seed),
    staleTime: 1000 * 60 * 15, // same mix when coming back within 15 minutes
  })

  // Only show services that have a trending/featured feed
  const trendingServices = services?.filter(s => s.supportsTrending) ?? []

  const hideChannel = (video: VideoModel) => {
    hide.mutate({ channelUrl: video.uploaderUrl, channelName: video.uploader })
    setLastHidden({ url: video.uploaderUrl, name: video.uploader })
  }

  return (
    <div className="p-6">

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
      {isLoading && <VideoGridSkeleton label={`Loading ${activeService} trending`} />}
      {isError   && <ErrorMessage message="Could not load trending content." onRetry={refetch} />}
      {!isLoading && !isError && data && data.length === 0 && (
        <ErrorMessage message="No trending content available for this service." onRetry={refetch} />
      )}
      {data && data.length > 0 && <VideoGrid videos={data} onHideChannel={hideChannel} />}
    </div>
  )
}
