/**
 * A podcast show in ChruPipe Music (M5.2a): cover, title, publisher,
 * description, Follow, and the episodes, newest first. Episodes are listed
 * only once you follow the show (owner decision O4, enforced by the server).
 * Tapping an episode plays it in the Music player; "Watch video" opens it in
 * the video player instead.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useParams } from 'react-router-dom'
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { Loader2, WifiOff } from 'lucide-react'
import clsx from 'clsx'
import { CANT_REACH_MESSAGE, apiErrorCode, apiErrorMessage, isUnreachable, podcastApi } from '../api/client'
import type { PodcastEpisode, PodcastShow, PodcastSubscription } from '../types'
import { ErrorMessage, LoadingSpinner } from '../components/common'
import { thumbnailUrl } from '../utils/playback'
import { playTracks, toggle } from '../music/player'
import { selectCurrentTrack, useMusicStore } from '../music/useMusicStore'
import { episodeTrack } from '../music/podcast'
import { EpisodeRow, savedEpisodeState, useWatchEpisode, type EpisodeRowProps } from '../music/PodcastParts'
import {
  REFRESH_POLL_MS, episodesComing, episodesJustArrived, findSubscription, stillGettingEpisodes, useFollowPodcast,
  usePodcastSubscriptions, useUnfollowPodcast,
} from '../music/podcastData'
import {
  EPISODE_FILTERS, EPISODE_SORTS, episodeDownloadState, isNewEpisode, publishedLabel, shouldLoadMore, viewEpisodes,
  type EpisodeDownload, type EpisodeView,
} from '../music/podcastEpisodes'
import { setAutoDownload, useAutoDownload, useEpisodeView } from '../music/podcastPrefs'
import { runAutoDownloadPass } from '../music/autoDownload'
import { episodeProgress } from '../music/episodeProgress'
import { ShowSettingsButton, ShowSettingsSheet } from '../music/ShowSettingsSheet'
import { removeSaved, saveSongs } from '../offline/downloader'
import { isAppleMobile, isHomeScreenApp } from '../offline/helpers'
import { offlineKey, type OfflineItem } from '../offline/types'
import { useOfflineStore } from '../offline/useOfflineStore'

export default function MusicPodcastShow() {
  const id = Number(useParams().id)
  const valid = Number.isInteger(id) && id > 0
  const show = useQuery({ queryKey: ['podcast-show', id], queryFn: () => podcastApi.show(id), enabled: valid, staleTime: 5 * 60_000 })
  const subs = usePodcastSubscriptions()
  const sub = findSubscription(subs.data, id)
  const coming = episodesComing(sub)

  if (!valid) return <ErrorMessage message="Show not found" />
  if (show.isLoading) return <LoadingSpinner text="Loading the show…" />
  if (show.isError && isUnreachable(show.error)) return <OfflineShow showId={id} onRetry={() => { void show.refetch() }} />
  if (show.isError || !show.data) return <ErrorMessage message={apiErrorMessage(show.error, "Couldn't load this show.")} onRetry={show.refetch} />

  return (
    <div className="mx-auto max-w-4xl p-4 md:p-6">
      <PodcastShowHeader show={show.data} sub={sub} settings={sub ? <ShowSettings show={show.data} sub={sub} /> : null} />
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

export function PodcastShowHeader({ show, sub, settings }: { show: PodcastShow; sub: PodcastSubscription | null | undefined; settings?: ReactNode }) {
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
      settings={settings}
    />
  )
}

/** The header without data hooks (render-tested) */
export function PodcastShowHeaderView({ show, followed, busy, error, onFollow, onUnfollow, settings }: {
  show: PodcastShow
  /** null while unknown */
  followed: boolean | null
  busy: boolean
  error: string | null
  onFollow: () => void
  onUnfollow: () => void
  /** The settings button, shown next to Following (followed shows only) */
  settings?: ReactNode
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
          {followed === true && settings}
        </div>
        {error && <p role="alert" className="mt-2 text-xs text-amber-400">{error}</p>}
        {show.description && <p className="mt-4 line-clamp-3 whitespace-pre-line text-sm text-neutral-300">{show.description}</p>}
      </div>
    </div>
  )
}

/** The settings button and pop-up of a followed show (auto-download, mark all as played) */
function ShowSettings({ show, sub }: { show: PodcastShow; sub: PodcastSubscription }) {
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLSpanElement>(null)
  // Stable: the sheet's effect depends on it, and a new object each render would move the focus back to Close
  const returnTo = useMemo(() => returnToButton(button), [])
  const auto = useAutoDownload(show.id)
  const qc = useQueryClient()
  const close = useCallback(() => setOpen(false), [])
  const loaded = () => qc.getQueriesData<{ pages: { episodes: PodcastEpisode[] }[] }>({ queryKey: ['podcast-episodes', show.id] })
    .flatMap(([, data]) => data?.pages.flatMap(p => p.episodes) ?? [])
  const markAll = () => {
    const seen = new Set<string>()
    for (const e of loaded()) {
      if (seen.has(e.videoId)) continue
      seen.add(e.videoId)
      markEpisodePlayed(e)
    }
    setOpen(false)
  }
  return (
    <span ref={button} className="contents">
      <ShowSettingsButton onClick={() => setOpen(true)} />
      <ShowSettingsSheet open={open} returnTo={returnTo} onClose={close}
        autoOn={auto} showHint={isAppleMobile() && !isHomeScreenApp()}
        onAutoChange={on => {
          setAutoDownload(show.id, on)
          if (on) void runAutoDownloadPass(sub, { force: true })
        }}
        onMarkAllPlayed={loaded().length > 0 ? markAll : undefined} />
    </span>
  )
}

/** The element focus returns to: the settings button inside the wrapper */
function returnToButton(wrapper: React.RefObject<HTMLSpanElement | null>): React.RefObject<HTMLElement | null> {
  return { get current() { return wrapper.current?.querySelector<HTMLElement>('button[aria-label="Show settings"]') ?? null } }
}

/** Marks an episode played (the "…" menu and "Mark all as played" share this) */
function markEpisodePlayed(e: PodcastEpisode) {
  const known = episodeProgress.get(e.videoId)
  const duration = known?.duration || e.durationSeconds || 0
  if (!known) episodeProgress.record(e.videoId, duration, duration)
  episodeProgress.markDone(e.videoId)
}

/** Re-renders when saved progress changes (a played episode, a mark as played) */
function useProgressVersion(): number {
  const version = useRef(0)
  return useSyncExternalStore(
    listener => episodeProgress.onChange(() => { version.current++; listener() }),
    () => version.current,
  )
}

function Episodes({ show, sub, coming }: { show: PodcastShow; sub: PodcastSubscription; coming: boolean }) {
  const [view, setView] = useEpisodeView(show.id)
  const list = useInfiniteQuery({
    // The server sorts: a different order is a different list
    queryKey: ['podcast-episodes', show.id, view.sort],
    queryFn: ({ pageParam }) => podcastApi.episodes(show.id, pageParam, view.sort),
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
  useProgressVersion()
  const watch = useWatchEpisode()
  const qc = useQueryClient()
  const owner = useOfflineStore(s => s.owner)
  const items = useOfflineStore(s => s.items)
  const auto = useAutoDownload(show.id)

  // The first fetch just finished: the list may have been asked for mid-refresh and be empty (#88)
  const wasComing = useRef(coming)
  useEffect(() => {
    if (episodesJustArrived(wasComing.current, coming)) void list.refetch()
    wasComing.current = coming
  }, [coming]) // eslint-disable-line react-hooks/exhaustive-deps

  const episodes = list.data?.pages.flatMap(p => p.episodes) ?? []
  // "Newest 5" for the auto-download rule always means newest first, whatever sort is showing
  const first = view.sort === 'newest' ? list.data?.pages[0]?.episodes : undefined

  // The rule runs when the show page has loaded (the app-wide runner covers the other times)
  useEffect(() => {
    if (auto && first) void runAutoDownloadPass({ showId: show.id, show }, { episodes: first })
  }, [auto, first, show.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const downloadOf = (e: PodcastEpisode): EpisodeDownload =>
    episodeDownloadState(owner == null ? undefined : items[offlineKey(owner, 'song', e.videoId)])
  const shown = viewEpisodes(episodes, view, id => episodeProgress.get(id))

  // A filter that leaves little on screen loads the next page by itself, a few pages at most per action
  const autoPages = useRef(0)
  useEffect(() => { autoPages.current = 0 }, [view.filter])
  useEffect(() => {
    if (list.isFetching || !list.hasNextPage) return
    if (shouldLoadMore(shown.length, true, autoPages.current) && view.filter !== 'all') {
      autoPages.current++
      void list.fetchNextPage()
    }
  }, [shown.length, list.isFetching, list.hasNextPage, view.filter]) // eslint-disable-line react-hooks/exhaustive-deps

  if (list.isLoading) return <LoadingSpinner text="Loading episodes…" />
  if (list.isError) {
    // The list changed while paging: start again from the top
    const stale = apiErrorCode(list.error) === 'stale_cursor'
    if (isUnreachable(list.error)) return <OfflineShow showId={show.id} title={show.title} onRetry={() => { void list.refetch() }} />
    return <ErrorMessage message={stale ? 'The list changed.' : apiErrorMessage(list.error, "Couldn't load the episodes.")}
      onRetry={() => { if (stale) void qc.resetQueries({ queryKey: ['podcast-episodes', show.id] }); else void list.refetch() }} />
  }
  const play = (episode: PodcastEpisode) => {
    if (current?.id === episode.videoId) { void toggle(); return }
    playTracks([episodeTrack(episode, show)], 0)
  }
  const keyOf = (e: PodcastEpisode) => (owner == null ? '' : offlineKey(owner, 'song', e.videoId))

  return (
    <EpisodeList
      episodes={shown}
      showTitle={show.title}
      currentId={current?.id ?? null}
      playing={playing}
      coming={coming}
      gettingEpisodes={stillGettingEpisodes(sub, episodes.length)}
      failed={sub.refresh.status === 'failed' && episodes.length === 0}
      onPlay={play}
      onWatch={e => watch(e.videoId)}
      view={view}
      onView={setView}
      filteredOut={episodes.length > 0 && shown.length === 0}
      rowInfo={e => ({
        isNew: isNewEpisode(e, sub.subscribedAt, episodeProgress.get(e.videoId), Date.now()),
        dateText: publishedLabel(e.publishedAt, e.publishedPrecision, new Date()),
        download: downloadOf(e),
        canDownload: owner != null,
        // A failed copy is replaced by a fresh save
        onDownload: () => { void saveSongs([episodeTrack(e, show)], { alone: true }) },
        onRemoveDownload: () => { if (owner != null) void removeSaved(keyOf(e)) },
        onMarkPlayed: () => markEpisodePlayed(e),
        onMarkUnplayed: () => episodeProgress.reset(e.videoId),
      })}
      more={list.hasNextPage ? { loading: list.isFetchingNextPage, load: () => { void list.fetchNextPage() } } : null}
    />
  )
}

type RowInfo = Partial<Pick<EpisodeRowProps, 'isNew' | 'dateText' | 'download' | 'canDownload' | 'onDownload' | 'onRemoveDownload' | 'onMarkPlayed' | 'onMarkUnplayed'>>

/** The episode list without data hooks (render-tested) */
export function EpisodeList({
  episodes, showTitle = '', currentId, playing, coming, gettingEpisodes = coming, failed, onPlay, onWatch, more,
  view, onView, filteredOut = false, rowInfo,
}: {
  episodes: PodcastEpisode[]
  showTitle?: string
  currentId: string | null
  playing: boolean
  coming: boolean
  /** Followed, never completely refreshed, nothing yet: say we're getting them, not that there are none */
  gettingEpisodes?: boolean
  failed: boolean
  onPlay: (e: PodcastEpisode) => void
  onWatch: (e: PodcastEpisode) => void
  more: { loading: boolean; load: () => void } | null
  view?: EpisodeView
  onView?: (v: EpisodeView) => void
  /** Episodes are loaded but the filter hides them all */
  filteredOut?: boolean
  rowInfo?: (e: PodcastEpisode) => RowInfo
}) {
  return (
    <div>
      <h2 className="mb-2 text-lg font-bold">Episodes</h2>
      {view && onView && (
        <div className="mb-3 flex flex-wrap items-center gap-2" data-testid="episode-controls">
          <select aria-label="Show episodes" value={view.filter} onChange={e => onView({ ...view, filter: e.target.value as EpisodeView['filter'] })}
            className="rounded-full bg-neutral-800 px-3 py-1.5 text-sm">
            {EPISODE_FILTERS.map(f => <option key={f.id} value={f.id}>{f.label}</option>)}
          </select>
          <select aria-label="Sort episodes" value={view.sort} onChange={e => onView({ ...view, sort: e.target.value as EpisodeView['sort'] })}
            className="rounded-full bg-neutral-800 px-3 py-1.5 text-sm">
            {EPISODE_SORTS.map(f => <option key={f.id} value={f.id}>{f.label}</option>)}
          </select>
        </div>
      )}
      {episodes.length === 0 && (
        <p className="py-6 text-center text-sm text-neutral-400">
          {filteredOut ? 'No episodes match. Try another filter.'
            : gettingEpisodes ? 'Getting the episodes…'
            : failed ? "Couldn't get the episodes from YouTube yet. They'll be tried again later." : 'No episodes yet.'}
        </p>
      )}
      <div className="space-y-2">
        {episodes.map(e => (
          <EpisodeRow key={e.videoId} episode={e} showTitle={showTitle} state={savedEpisodeState(e)}
            current={e.videoId === currentId} playing={playing}
            onPlay={() => onPlay(e)} onWatch={() => onWatch(e)} {...rowInfo?.(e)} />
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


/** The saved episodes of one show on this phone, in the order they were saved (newest save first) */
export function savedEpisodesOf(items: Record<string, OfflineItem>, showId: number): OfflineItem[] {
  return Object.values(items)
    .filter(i => i.kind === 'song' && i.source === 'podcast' && i.status === 'done' && i.track?.showId === showId)
    .sort((a, b) => b.addedAt - a.addedAt)
}

/** ChruPipe can't be reached: one friendly line (the banner at the top gives the reason) and what is saved on the phone */
export function OfflineShowView({ title, saved, currentId, playing, onRetry, onPlay, onWatch }: {
  title?: string
  saved: OfflineItem[]
  currentId: string | null
  playing: boolean
  onRetry: () => void
  onPlay: (item: OfflineItem) => void
  onWatch?: () => void
}) {
  const showTitle = title ?? saved[0]?.artist ?? 'Podcast'
  return (
    <div className="mx-auto max-w-4xl p-4 md:p-6" data-testid="offline-show">
      {title !== undefined || saved.length > 0 ? <h1 className="mb-4 break-words text-2xl font-bold">{showTitle}</h1> : null}
      <div className="flex flex-col items-center gap-3 rounded-xl bg-neutral-900 px-4 py-8 text-center">
        <WifiOff size={32} className="text-neutral-400" aria-hidden />
        <p className="text-sm text-neutral-200">{CANT_REACH_MESSAGE}</p>
        <button type="button" onClick={onRetry} className="rounded-full bg-neutral-800 px-5 py-2 text-sm font-semibold hover:bg-neutral-700">Try again</button>
      </div>
      {saved.length > 0 && (
        <div className="mt-6">
          <h2 className="mb-2 text-lg font-bold">On this device</h2>
          <div className="space-y-2">
            {saved.map(item => (
              <EpisodeRow key={item.key} episode={{ videoId: item.id, title: item.title, durationSeconds: item.duration, thumbnailUrl: item.thumbnailUrl }}
                showTitle={showTitle} state={savedEpisodeState({ videoId: item.id, title: item.title, durationSeconds: item.duration, thumbnailUrl: '' })}
                current={item.id === currentId} playing={playing} download={{ state: 'saved' }} canDownload={false}
                onPlay={() => onPlay(item)} onWatch={onWatch ?? (() => {})} />
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

function OfflineShow({ showId, title, onRetry }: { showId: number; title?: string; onRetry: () => void }) {
  const items = useOfflineStore(s => s.items)
  const current = useMusicStore(selectCurrentTrack)
  const playing = useMusicStore(s => s.playing)
  useProgressVersion()
  const saved = savedEpisodesOf(items, showId)
  const tracks = saved.map(i => i.track!)
  return (
    <OfflineShowView title={title} saved={saved} currentId={current?.id ?? null} playing={playing} onRetry={onRetry}
      onPlay={item => {
        if (current?.id === item.id) { void toggle(); return }
        playTracks(tracks, saved.indexOf(item))
      }} />
  )
}
