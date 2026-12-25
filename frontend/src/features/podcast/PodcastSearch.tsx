/**
 * The Podcasts chip of Music's Search tab: shows YouTube flags as podcasts,
 * or the show behind a pasted YouTube playlist link. Follow from here; the
 * show page lists the episodes once followed.
 */
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { ChevronRight, Loader2 } from 'lucide-react'
import clsx from 'clsx'
import { apiErrorCode, apiErrorMessage } from '../../api/client'
import { podcastApi } from './api'
import type { PodcastDirectoryShow, PodcastResolved, PodcastSubscription } from './types'
import { ErrorMessage, LoadingSpinner } from '../../components/common'
import { thumbnailUrl } from '../../utils/playback'
import { ShowRow } from './PodcastParts'
import { findSubscription, useFollowPodcast, usePodcastSubscriptions } from './podcastData'
import { podcastQueryKind, podcastShowPath } from './podcast'

export default function PodcastResults({ query }: { query: string }) {
  return podcastQueryKind(query) === 'link' ? <LinkResult url={query} /> : <SearchResults query={query} />
}

/** The public list first; YouTube's own results folded below. Without the list: YouTube's results, as before */
function SearchResults({ query }: { query: string }) {
  const found = useQuery({
    queryKey: ['podcast-directory', query], queryFn: () => podcastApi.directory(query), staleTime: 5 * 60_000, retry: false,
  })
  const subs = usePodcastSubscriptions()
  const follow = useFollowPodcast()
  const navigate = useNavigate()

  if (found.isLoading) return <LoadingSpinner text={`Searching podcasts for "${query}"…`} />
  if (!found.data?.available) return <YouTubeResults query={query} />
  const listed = found.data.results
  const linked = new Set(listed.flatMap(s => (s.youtubePlaylistId ? [s.youtubePlaylistId] : [])))
  const followIndex = (indexId: number) => follow.mutate({ indexId }, { onSuccess: sub => navigate(podcastShowPath(sub.showId)) })
  const busyIndex = follow.isPending && follow.variables && 'indexId' in follow.variables ? follow.variables.indexId : null
  return (
    <DirectoryResultsView
      shows={listed}
      followedId={show => followedShowId(subs.data, show)}
      known={!!subs.data}
      busyIndex={busyIndex}
      error={follow.error ? apiErrorMessage(follow.error, "Couldn't follow that show.") : null}
      onFollow={followIndex}
      // Nothing in the list: don't hide the only results there are
      youtube={open => <YouTubeResults query={query} hidden={linked} enabled={open} />}
    />
  )
}

/** The followed show behind a listed one (by its list id, or the playlist it was followed as) */
export function followedShowId(subs: PodcastSubscription[] | undefined, show: PodcastDirectoryShow): number | null {
  const sub = subs?.find(s => s.show.sourceType === 'podcast_feed'
    ? s.show.sourceId === String(show.indexId)
    : !!show.youtubePlaylistId && s.show.sourceId === show.youtubePlaylistId)
  return sub?.showId ?? null
}

/** The list's shows and the fold, without data hooks (render-tested) */
export function DirectoryResultsView({ shows, followedId, known, busyIndex, error, onFollow, youtube }: {
  shows: PodcastDirectoryShow[]
  followedId: (show: PodcastDirectoryShow) => number | null
  /** The follows have loaded */
  known: boolean
  busyIndex: number | null
  error: string | null
  onFollow: (indexId: number) => void
  youtube: (open: boolean) => React.ReactNode
}) {
  const [open, setOpen] = useState(false)
  const shown = open || shows.length === 0
  return (
    <div>
      {error && <p role="alert" className="mb-2 text-xs text-amber-400">{error}</p>}
      <div className="-mx-2">
        {shows.map(show => {
          const id = followedId(show)
          return (
            <ShowRow key={show.indexId} id={id} title={show.title} publisher={show.publisher} thumbnail={show.artworkUrl ?? ''}
              trailing={known ? <FollowChip followed={id != null} busy={busyIndex === show.indexId} onFollow={() => onFollow(show.indexId)} /> : null} />
          )
        })}
      </div>
      {shows.length > 0 && (
        <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={shown}
          className="mt-4 flex min-h-11 w-full items-center gap-2 text-sm font-semibold text-neutral-300 hover:text-primary">
          <ChevronRight size={16} className={clsx('transition-transform', shown && 'rotate-90')} aria-hidden />
          Other results from YouTube
        </button>
      )}
      {shown && youtube(shown)}
    </div>
  )
}

function YouTubeResults({ query, hidden, enabled = true }: {
  query: string
  /** Playlists already shown above as part of a listed show */
  hidden?: Set<string>
  enabled?: boolean
}) {
  const list = useInfiniteQuery({
    queryKey: ['podcast-search', query],
    queryFn: ({ pageParam }) => podcastApi.search(query, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: last => last.nextCursor ?? null,
    staleTime: 5 * 60_000,
    enabled,
  })
  const subs = usePodcastSubscriptions()
  const follow = useFollowPodcast()

  if (list.isLoading) return <LoadingSpinner text={`Searching podcasts for "${query}"…`} />
  if (list.isError) return <ErrorMessage message={apiErrorMessage(list.error, 'Podcast search failed.')} onRetry={list.refetch} />
  const shows = (list.data?.pages.flatMap(p => p.results) ?? []).filter(s => !hidden?.has(s.sourceId))
  if (shows.length === 0 && !list.hasNextPage) {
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
