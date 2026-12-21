/**
 * The Podcasts chip of Music's Search tab: shows YouTube flags as podcasts,
 * or the show behind a pasted YouTube playlist link. Follow from here; the
 * show page lists the episodes once followed.
 */
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import clsx from 'clsx'
import { apiErrorCode, apiErrorMessage, podcastApi } from '../api/client'
import type { PodcastResolved } from '../types'
import { ErrorMessage, LoadingSpinner } from '../components/common'
import { thumbnailUrl } from '../utils/playback'
import { ShowRow } from './PodcastParts'
import { findSubscription, useFollowPodcast, usePodcastSubscriptions } from './podcastData'
import { podcastQueryKind, podcastShowPath } from './podcast'

export default function PodcastResults({ query }: { query: string }) {
  return podcastQueryKind(query) === 'link' ? <LinkResult url={query} /> : <SearchResults query={query} />
}

function SearchResults({ query }: { query: string }) {
  const list = useInfiniteQuery({
    queryKey: ['podcast-search', query],
    queryFn: ({ pageParam }) => podcastApi.search(query, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: last => last.nextCursor ?? null,
    staleTime: 5 * 60_000,
  })
  const subs = usePodcastSubscriptions()
  const follow = useFollowPodcast()

  if (list.isLoading) return <LoadingSpinner text={`Searching podcasts for "${query}"…`} />
  if (list.isError) return <ErrorMessage message={apiErrorMessage(list.error, 'Podcast search failed.')} onRetry={list.refetch} />
  const shows = list.data?.pages.flatMap(p => p.results) ?? []
  if (shows.length === 0) {
    return <p className="py-10 text-center text-sm text-neutral-400">No podcasts found for "{query}". You can also paste a YouTube podcast playlist link.</p>
  }
  return (
    <div>
      {follow.error && <p role="alert" className="mb-2 text-xs text-amber-400">{apiErrorMessage(follow.error, "Couldn't follow that show.")}</p>}
      <div className="-mx-2">
        {shows.map(show => {
          const followed = findSubscription(subs.data, show.id)
          const busy = follow.isPending && follow.variables && 'showId' in follow.variables && follow.variables.showId === show.id
          return (
            <ShowRow key={show.id} id={show.id} title={show.title} publisher={show.publisher} thumbnail={show.thumbnailUrl}
              trailing={followed === undefined ? null : (
                <FollowChip followed={!!followed} busy={!!busy} onFollow={() => follow.mutate({ showId: show.id })} />
              )} />
          )
        })}
      </div>
      {list.hasNextPage && (
        <div className="mt-4 flex justify-center">
          <button type="button" onClick={() => { void list.fetchNextPage() }} disabled={list.isFetchingNextPage}
            className="flex items-center gap-2 rounded-full bg-neutral-800 px-5 py-2 text-sm hover:bg-neutral-700 disabled:opacity-50">
            {list.isFetchingNextPage && <Loader2 size={16} className="animate-spin" />} More results
          </button>
        </div>
      )}
    </div>
  )
}

/** Follow (or Following, which opens nothing: the row itself opens the show) */
export function FollowChip({ followed, busy, onFollow }: { followed: boolean; busy: boolean; onFollow: () => void }) {
  if (followed) return <span className="shrink-0 rounded-full border border-neutral-600 px-3 py-1 text-xs text-neutral-300">Following</span>
  return (
    <button type="button" onClick={onFollow} disabled={busy}
      className="flex shrink-0 items-center gap-1 rounded-full bg-neutral-800 px-3 py-1 text-xs font-semibold text-primary hover:bg-neutral-700 disabled:opacity-50">
      {busy && <Loader2 size={12} className="animate-spin" />} Follow
    </button>
  )
}

function LinkResult({ url }: { url: string }) {
  const navigate = useNavigate()
  const found = useQuery({ queryKey: ['podcast-resolve', url], queryFn: () => podcastApi.resolve(url), staleTime: 5 * 60_000, retry: false })
  const subs = usePodcastSubscriptions()
  const follow = useFollowPodcast()
  const [askOverride, setAskOverride] = useState(false)

  if (found.isLoading) return <LoadingSpinner text="Looking up that link…" />
  if (found.isError) return <ErrorMessage message={apiErrorMessage(found.error, "Couldn't look up that link.")} onRetry={found.refetch} />
  if (!found.data) return null
  const followed = found.data.catalogId != null ? findSubscription(subs.data, found.data.catalogId) : null
  const doFollow = (override: boolean) => follow.mutate({ url, override }, {
    onSuccess: sub => navigate(podcastShowPath(sub.showId)),
    onError: err => { if (apiErrorCode(err) === 'needs_override') setAskOverride(true) },
  })
  const needsOverride = askOverride || apiErrorCode(follow.error) === 'needs_override'
  return (
    <LinkResultView
      show={found.data}
      followed={!!followed}
      busy={follow.isPending}
      error={follow.error && !needsOverride ? apiErrorMessage(follow.error, "Couldn't follow that show.") : null}
      needsOverride={needsOverride}
      onOpen={found.data.catalogId != null ? () => navigate(podcastShowPath(found.data!.catalogId!)) : null}
      onFollow={() => doFollow(needsOverride)}
    />
  )
}

/** A pasted link's show, without data hooks (render-tested) */
export function LinkResultView({ show, followed, busy, error, needsOverride, onOpen, onFollow }: {
  show: PodcastResolved
  followed: boolean
  busy: boolean
  error: string | null
  /** YouTube doesn't mark it as a podcast: the button asks to follow anyway */
  needsOverride: boolean
  onOpen: (() => void) | null
  onFollow: () => void
}) {
  return (
    <div className="rounded-lg bg-neutral-900 p-4">
      <div className="flex items-center gap-4">
        <img src={thumbnailUrl(show.thumbnailUrl)} alt="" className="h-20 w-20 shrink-0 rounded-md object-cover bg-neutral-800" />
        <div className="min-w-0">
          <p className="text-xs uppercase tracking-widest text-neutral-400">Podcast link</p>
          <p className="truncate font-semibold">{show.title}</p>
          {show.publisher && <p className="truncate text-sm text-neutral-400">{show.publisher}</p>}
        </div>
      </div>
      {needsOverride && <p className="mt-3 text-sm text-amber-400">YouTube doesn't mark this as a podcast. Follow it anyway?</p>}
      {error && <p role="alert" className="mt-3 text-sm text-amber-400">{error}</p>}
      <div className="mt-4 flex gap-3">
        {followed && onOpen ? (
          <button type="button" onClick={onOpen} className="rounded-full bg-red-600 px-5 py-2 text-sm font-semibold text-white hover:bg-red-500">Open show</button>
        ) : (
          <button type="button" onClick={onFollow} disabled={busy}
            className={clsx('flex items-center gap-2 rounded-full px-5 py-2 text-sm font-semibold text-white disabled:opacity-50',
              needsOverride ? 'bg-amber-600 hover:bg-amber-500' : 'bg-red-600 hover:bg-red-500')}>
            {busy && <Loader2 size={16} className="animate-spin" />}
            {needsOverride ? 'Follow anyway' : 'Follow'}
          </button>
        )}
      </div>
    </div>
  )
}
