import { useFeed, useFeedStatus, useRefreshFeed, useSubscriptions } from '../../../hooks'
import VideoGrid from '../../../components/video/VideoGrid'
import { useSuggestedVideos } from '../../../videoMenu/hiddenVideos'
import { LoadingSpinner, EmptyState, ErrorMessage } from '../../../components/common'
import { useNavigate } from 'react-router-dom'
import { useState } from 'react'
import { formatRelativeTime, formatFullDate, useNow } from '../../../utils/time'

export default function Feed() {
  const { data: subscriptions } = useSubscriptions()
  const { data: feed, isLoading, isError, refetch } = useFeed()
  const { data: status } = useFeedStatus()
  const refreshFeed = useRefreshFeed()
  const refreshing = status?.refreshing || refreshFeed.isPending
  const navigate = useNavigate()
  const [sortOrder, setSortOrder] = useState<'newest' | 'oldest'>('newest')
  const now = useNow()
  const { videos: suggested, ready } = useSuggestedVideos(feed)

  if (!subscriptions?.length) return (
    <div className="p-6">
      <EmptyState icon="📡" title="No subscriptions yet"
        subtitle="Subscribe to channels to see their latest videos here." />
      <div className="flex justify-center mt-4">
        <button onClick={() => navigate('/popular')} className="btn-primary">Explore Videos</button>
      </div>
    </div>
  )

  if (isLoading || !ready) return <LoadingSpinner text="Loading subscriptions..." />
  if (isError) return <ErrorMessage message="Could not load your subscriptions." onRetry={refetch} />
  if (!feed?.length) {
    // First run, or channels just imported: the backend is still fetching them
    if (refreshing || (status?.neverFetchedChannels ?? 0) > 0) {
      return <LoadingSpinner text={`Fetching your subscriptions${status?.pendingChannels ? ` (${status.pendingChannels} left)` : ''}...`} />
    }
    return <EmptyState icon="📭" title="Nothing new yet" subtitle="No recent videos from your subscriptions." />
  }

  const sortedFeed = [...suggested].sort((left, right) => {
    const leftTimestamp = left.uploadDateTimestamp ?? Number.MIN_SAFE_INTEGER
    const rightTimestamp = right.uploadDateTimestamp ?? Number.MIN_SAFE_INTEGER
    return sortOrder === 'newest'
      ? rightTimestamp - leftTimestamp
      : leftTimestamp - rightTimestamp
  })

  return (
    <div className="p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Subscriptions</h1>
        <div className="flex flex-wrap items-center gap-3">
        <span
          className="text-sm text-neutral-500"
          title={!refreshing && status?.lastRefreshAt ? formatFullDate(new Date(status.lastRefreshAt)) : undefined}
        >
          {refreshing
            ? `Updating${status?.pendingChannels ? ` · ${status.pendingChannels} channels left` : ''}…`
            : status?.lastRefreshAt
              ? `Updated ${formatRelativeTime(new Date(status.lastRefreshAt), now)}`
              : null}
        </span>
        <button
          onClick={() => refreshFeed.mutate()}
          disabled={refreshing}
          className="rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2 text-sm text-neutral-200 disabled:opacity-50"
        >
          ⟳ Refresh
        </button>
        <label className="flex items-center gap-2 text-sm text-neutral-400">
          Sort by
          <select
            value={sortOrder}
            onChange={(event) => setSortOrder(event.target.value as 'newest' | 'oldest')}
            className="rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2 text-neutral-200"
          >
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
          </select>
        </label>
        </div>
      </div>
      <VideoGrid videos={sortedFeed} suggestion />
    </div>
  )
}
