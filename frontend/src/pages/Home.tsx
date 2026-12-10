/**
 * Home.tsx
 *
 * The landing page: new videos from your subscriptions that you haven't
 * watched yet, ranked by the backend's HomeRecommender (newest first, a boost
 * for channels you watch often, and a mix of channels rather than one).
 *
 * Trending content now lives on the Popular page.
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useFeedStatus, useHomeFeed, useSubscriptions } from '../hooks'
import VideoGrid, { useWithoutShorts, VideoGridSkeleton } from '../components/video/VideoGrid'
import { filterByRecency, RECENCY_LABELS, RECENCY_ORDER, type Recency } from './homeRecency'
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
  // The recency chips only filter what is already loaded: no extra requests
  const [recency, setRecency] = useState<Recency>('all')
  const shown = useMemo(() => filterByRecency(visible, recency, Date.now()), [visible, recency])

  // Load the next page automatically when the bottom of the list scrolls into
  // view (the "Load more" button does the same by hand)
  const sentinel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const element = sentinel.current
    // With a recency chip on, more pages load only when asked ('Load more')
    if (!element || !hasNextPage || recency !== 'all') return
    const observer = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting) && !isFetchingNextPage) void fetchNextPage()
    }, { rootMargin: '400px' })
    observer.observe(element)
    return () => observer.disconnect()
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, visible.length, recency])

  // If Hide Shorts filtered out a whole page, fetch more right away
  useEffect(() => {
    if (!isLoading && visible.length === 0 && hasNextPage && !isFetchingNextPage) void fetchNextPage()
  }, [isLoading, visible.length, hasNextPage, isFetchingNextPage, fetchNextPage])

  if (loadingSubs || isLoading) return <div className="p-6"><VideoGridSkeleton label="Loading your videos" /></div>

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

  if (!visible.length && (hasNextPage || isFetchingNextPage)) return <div className="p-6"><VideoGridSkeleton label="Loading your videos" /></div>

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
      <h2 className="text-lg font-semibold mb-3 px-1">New for you</h2>
      <div className="flex gap-2 mb-4 overflow-x-auto overscroll-x-contain" role="group" aria-label="Show videos from">
        {RECENCY_ORDER.map(id => (
          <button
            key={id}
            type="button"
            onClick={() => setRecency(id)}
            aria-pressed={recency === id}
            className={`shrink-0 px-4 py-1.5 rounded-full text-sm font-medium transition-colors
              ${recency === id
                ? 'bg-red-600 text-white'
                : 'bg-neutral-800 text-neutral-400 hover:bg-neutral-700 hover:text-primary'}`}
          >
            {RECENCY_LABELS[id]}
          </button>
        ))}
      </div>
      {shown.length > 0
        ? <VideoGrid videos={shown} />
        : (
          <div role="status">
            <EmptyState icon="🕒" title={recency === 'today' ? 'Nothing from the last 24 hours' : 'Nothing from the last 7 days'}
              subtitle={hasNextPage ? 'Only the videos loaded so far were checked. Load more to look further back.' : 'Try another filter.'} />
          </div>
        )}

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
