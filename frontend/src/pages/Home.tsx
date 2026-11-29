/**
 * Home.tsx
 *
 * The landing page: new videos from your subscriptions that you haven't
 * watched yet, ranked by the backend's HomeRecommender (newest first, a boost
 * for channels you watch often, and a mix of channels rather than one).
 *
 * Trending content now lives on the Popular page.
 */

import { useEffect, useMemo, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { useFeedStatus, useHomeFeed, useSubscriptions } from '../hooks'
import VideoGrid, { useWithoutShorts } from '../components/video/VideoGrid'
import { LoadingSpinner, EmptyState, ErrorMessage } from '../components/common'

export default function Home() {
  const navigate = useNavigate()
  const { data: subscriptions, isLoading: loadingSubs } = useSubscriptions()
  const {
    data, isLoading, isError, refetch, fetchNextPage, hasNextPage, isFetchingNextPage,
  } = useHomeFeed()
  const { data: status } = useFeedStatus()
  // Pages joined into one list (deduplicated: the ranking can shift a little
  // between pages if something was watched in the meantime)
  const videos = useMemo(() => {
    const seen = new Set<string>()
    return (data?.pages ?? []).flat().filter(v => !seen.has(v.id) && seen.add(v.id))
  }, [data])
  const visible = useWithoutShorts(videos)

  // Load the next page automatically when the bottom of the list scrolls into
  // view (the "Load more" button does the same by hand)
  const sentinel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const element = sentinel.current
    if (!element || !hasNextPage) return
    const observer = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting) && !isFetchingNextPage) void fetchNextPage()
    }, { rootMargin: '400px' })
    observer.observe(element)
    return () => observer.disconnect()
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, visible.length])

  // If Hide Shorts filtered out a whole page, fetch more right away
  useEffect(() => {
    if (!isLoading && visible.length === 0 && hasNextPage && !isFetchingNextPage) void fetchNextPage()
  }, [isLoading, visible.length, hasNextPage, isFetchingNextPage, fetchNextPage])

  if (loadingSubs || isLoading) return <LoadingSpinner />

  if (!subscriptions?.length) return (
    <div className="p-6">
      <EmptyState icon="🏠" title="Nothing here yet"
        subtitle="Subscribe to some channels and their new videos will show up here." />
      <div className="flex justify-center mt-4">
        <button onClick={() => navigate('/popular')} className="btn-primary">Browse popular videos</button>
      </div>
    </div>
  )

  if (isError) return <ErrorMessage message="Could not load your recommendations." onRetry={refetch} />

  if (!visible.length && (hasNextPage || isFetchingNextPage)) return <LoadingSpinner />

  if (!visible.length) {
    // Subscriptions were just added/imported and haven't been fetched yet
    if (status?.refreshing || (status?.neverFetchedChannels ?? 0) > 0) {
      return <LoadingSpinner text={`Fetching your subscriptions${status?.pendingChannels ? ` (${status.pendingChannels} left)` : ''}...`} />
    }
    return (
      <div className="p-6">
        <EmptyState icon="✅" title="You're all caught up"
          subtitle="You've watched everything new from your subscriptions in the last 30 days." />
        <div className="flex justify-center gap-3 mt-4">
          <button onClick={() => navigate('/feed')} className="btn-primary">Open Subscriptions</button>
          <button onClick={() => navigate('/popular')} className="btn-secondary">Browse popular</button>
        </div>
      </div>
    )
  }

  return (
    <div className="p-6">
      <VideoGrid videos={visible} title="New for you" />

      <div ref={sentinel} className="flex justify-center pt-8 pb-4">
        {hasNextPage ? (
          <button
            onClick={() => void fetchNextPage()}
            disabled={isFetchingNextPage}
            className="btn-secondary disabled:opacity-60"
          >
            {isFetchingNextPage ? 'Loading…' : 'Load more'}
          </button>
        ) : (
          <p className="text-sm text-neutral-500 text-center">
            That's everything new from the last 30 days.{' '}
            <button onClick={() => navigate('/feed')} className="text-red-400 hover:underline">Open Subscriptions</button>
            {' '}for older videos.
          </p>
        )}
      </div>
    </div>
  )
}
