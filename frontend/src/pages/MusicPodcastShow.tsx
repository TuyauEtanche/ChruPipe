/**
 * A podcast show in ChruPipe Music (M5.2a): cover, title, publisher,
 * description, Follow, and the episodes, newest first. Episodes are listed
 * only once you follow the show (owner decision O4, enforced by the server).
 * Tapping an episode plays it in the Music player; "Watch video" opens it in
 * the video player instead.
 */
import { useParams } from 'react-router-dom'
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import clsx from 'clsx'
import { apiErrorCode, apiErrorMessage, podcastApi } from '../api/client'
import type { PodcastEpisode, PodcastShow, PodcastSubscription } from '../types'
import { ErrorMessage, LoadingSpinner } from '../components/common'
import { thumbnailUrl } from '../utils/playback'
import { playTracks, toggle } from '../music/player'
import { selectCurrentTrack, useMusicStore } from '../music/useMusicStore'
import { episodeTrack } from '../music/podcast'
import { EpisodeRow, savedEpisodeState, useWatchEpisode } from '../music/PodcastParts'
import {
  REFRESH_POLL_MS, episodesComing, findSubscription, useFollowPodcast, usePodcastSubscriptions, useUnfollowPodcast,
} from '../music/podcastData'

export default function MusicPodcastShow() {
  const id = Number(useParams().id)
  const valid = Number.isInteger(id) && id > 0
  const show = useQuery({ queryKey: ['podcast-show', id], queryFn: () => podcastApi.show(id), enabled: valid, staleTime: 5 * 60_000 })
  const subs = usePodcastSubscriptions()
  const sub = findSubscription(subs.data, id)
  const coming = episodesComing(sub)

  if (!valid) return <ErrorMessage message="Show not found" />
  if (show.isLoading) return <LoadingSpinner text="Loading the show…" />
  if (show.isError || !show.data) return <ErrorMessage message={apiErrorMessage(show.error, "Couldn't load this show.")} onRetry={show.refetch} />

  return (
    <div className="mx-auto max-w-4xl p-4 md:p-6">
      <PodcastShowHeader show={show.data} sub={sub} />
      <div className="mt-6">
        {sub === undefined ? <LoadingSpinner /> : sub === null ? (
          <p data-testid="follow-to-see" className="py-6 text-center text-sm text-neutral-400">Follow this show to see its episodes.</p>
        ) : (
          <Episodes show={show.data} sub={sub} coming={coming} />
        )}
      </div>
    </div>
  )
}

export function PodcastShowHeader({ show, sub }: { show: PodcastShow; sub: PodcastSubscription | null | undefined }) {
  const follow = useFollowPodcast()
  const unfollow = useUnfollowPodcast()
  const busy = follow.isPending || unfollow.isPending
  const error = follow.error ?? unfollow.error
  return (
    <PodcastShowHeaderView
      show={show}
      followed={sub ? true : sub === null ? false : null}
      busy={busy}
      error={error ? apiErrorMessage(error, "Couldn't change the follow. Try again.") : null}
      onFollow={() => follow.mutate({ showId: show.id })}
      onUnfollow={() => unfollow.mutate(show.id)}
    />
  )
}

/** The header without data hooks (render-tested) */
export function PodcastShowHeaderView({ show, followed, busy, error, onFollow, onUnfollow }: {
  show: PodcastShow
  /** null while unknown */
  followed: boolean | null
  busy: boolean
  error: string | null
  onFollow: () => void
  onUnfollow: () => void
}) {
  return (
    <div className="flex flex-col items-center gap-4 text-center sm:flex-row sm:items-end sm:text-left">
      <img src={thumbnailUrl(show.thumbnailUrl)} alt="" className="h-40 w-40 shrink-0 rounded-lg object-cover bg-neutral-800 shadow-xl md:h-48 md:w-48" />
      <div className="min-w-0 max-w-full">
        <p className="text-xs uppercase tracking-widest text-neutral-400">Podcast</p>
        <h1 className="mt-1 break-words text-2xl font-bold md:text-3xl">{show.title}</h1>
        {show.publisher && <p className="mt-1 text-sm text-neutral-400">{show.publisher}</p>}
        <div className="mt-4 flex flex-wrap items-center justify-center gap-3 sm:justify-start">
          {followed !== null && (
            <button type="button" disabled={busy} onClick={followed ? onUnfollow : onFollow} aria-pressed={followed}
              className={clsx('flex items-center gap-2 rounded-full px-6 py-2 text-sm font-semibold disabled:opacity-50',
                followed ? 'border border-neutral-500 text-primary hover:border-white' : 'bg-red-600 text-white hover:bg-red-500')}>
              {busy && <Loader2 size={16} className="animate-spin" />}
              {followed ? 'Following' : 'Follow'}
            </button>
          )}
        </div>
        {error && <p role="alert" className="mt-2 text-xs text-amber-400">{error}</p>}
        {show.description && <p className="mt-4 line-clamp-3 whitespace-pre-line text-sm text-neutral-300">{show.description}</p>}
      </div>
    </div>
  )
}

function Episodes({ show, sub, coming }: { show: PodcastShow; sub: PodcastSubscription; coming: boolean }) {
  const list = useInfiniteQuery({
    queryKey: ['podcast-episodes', show.id],
    queryFn: ({ pageParam }) => podcastApi.episodes(show.id, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: last => last.nextCursor ?? null,
    staleTime: 60_000,
    // A new follow: episodes arrive as the first fetch runs
    refetchInterval: coming ? REFRESH_POLL_MS : false,
  })
  const current = useMusicStore(selectCurrentTrack)
  const playing = useMusicStore(s => s.playing)
  // Re-render as the playing episode moves, so its row's progress stays fresh
  useMusicStore(s => (current?.kind === 'podcast' ? Math.floor(s.position / 15) : 0))
  const watch = useWatchEpisode()
  const qc = useQueryClient()

  if (list.isLoading) return <LoadingSpinner text="Loading episodes…" />
  if (list.isError) {
    // The list changed while paging: start again from the top
    const stale = apiErrorCode(list.error) === 'stale_cursor'
    return <ErrorMessage message={stale ? 'The list changed.' : apiErrorMessage(list.error, "Couldn't load the episodes.")}
      onRetry={() => { if (stale) void qc.resetQueries({ queryKey: ['podcast-episodes', show.id] }); else void list.refetch() }} />
  }
  const episodes = list.data?.pages.flatMap(p => p.episodes) ?? []
  const play = (episode: PodcastEpisode) => {
    if (current?.id === episode.videoId) { void toggle(); return }
    playTracks([episodeTrack(episode, show)], 0)
  }

  return (
    <EpisodeList
      episodes={episodes}
      currentId={current?.id ?? null}
      playing={playing}
      coming={coming}
      failed={sub.refresh.status === 'failed' && episodes.length === 0}
      onPlay={play}
      onWatch={e => watch(e.videoId)}
      more={list.hasNextPage ? { loading: list.isFetchingNextPage, load: () => { void list.fetchNextPage() } } : null}
    />
  )
}

/** The episode list without data hooks (render-tested) */
export function EpisodeList({ episodes, currentId, playing, coming, failed, onPlay, onWatch, more }: {
  episodes: PodcastEpisode[]
  currentId: string | null
  playing: boolean
  coming: boolean
  failed: boolean
  onPlay: (e: PodcastEpisode) => void
  onWatch: (e: PodcastEpisode) => void
  more: { loading: boolean; load: () => void } | null
}) {
  return (
    <div>
      <h2 className="mb-2 text-lg font-bold">Episodes</h2>
      {episodes.length === 0 && (
        <p className="py-6 text-center text-sm text-neutral-400">
          {coming ? 'Getting the episodes…' : failed ? "Couldn't get the episodes from YouTube yet. They'll be tried again later." : 'No episodes yet.'}
        </p>
      )}
      <div className="-mx-2">
        {episodes.map(e => (
          <EpisodeRow key={e.videoId} episode={e} state={savedEpisodeState(e)}
            current={e.videoId === currentId} playing={playing}
            onPlay={() => onPlay(e)} onWatch={() => onWatch(e)} />
        ))}
      </div>
      {more && (
        <div className="mt-4 flex justify-center">
          <button type="button" onClick={more.load} disabled={more.loading}
            className="flex items-center gap-2 rounded-full bg-neutral-800 px-5 py-2 text-sm hover:bg-neutral-700 disabled:opacity-50">
            {more.loading && <Loader2 size={16} className="animate-spin" />} More episodes
          </button>
        </div>
      )}
    </div>
  )
}
