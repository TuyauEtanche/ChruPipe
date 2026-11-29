/**
 * Home.tsx
 *
 * The landing page: new videos from your subscriptions that you haven't
 * watched yet, ranked by the backend's HomeRecommender (newest first, a boost
 * for channels you watch often, and a mix of channels rather than one).
 *
 * Trending content now lives on the Popular page.
 */

import { useNavigate } from 'react-router-dom'
import { useFeedStatus, useHomeFeed, useSubscriptions } from '../hooks'
import VideoGrid, { useWithoutShorts } from '../components/video/VideoGrid'
import { LoadingSpinner, EmptyState, ErrorMessage } from '../components/common'

export default function Home() {
  const navigate = useNavigate()
  const { data: subscriptions, isLoading: loadingSubs } = useSubscriptions()
  const { data: videos, isLoading, isError, refetch } = useHomeFeed()
  const { data: status } = useFeedStatus()
  const visible = useWithoutShorts(videos)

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
    </div>
  )
}
