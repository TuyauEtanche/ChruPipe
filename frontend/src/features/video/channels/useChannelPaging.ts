import { useEffect, useRef, type RefObject } from 'react'
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query'
import { apiStatus, extractorApi } from '../../../api/client'
import { CHANNEL_STALE_MS } from '../../../hooks/index'
import type { YoutubePlaylistPage, ChannelModel, ChannelPlaylistItem, ChannelPlaylistsPage, ChannelVideosPage, VideoModel } from '../../../types'

/** The tabs of a channel page, in YouTube's order. They are always all shown, even for a channel with nothing in one. */
export const CHANNEL_TABS = [
  { id: 'videos', label: 'Videos' },
  { id: 'shorts', label: 'Shorts' },
  { id: 'live', label: 'Live' },
  { id: 'playlists', label: 'Playlists' },
] as const
export type ChannelTab = typeof CHANNEL_TABS[number]['id']

/** Which tab the address (`?tab=`) asks for; anything else is Videos, and so is Shorts while Shorts are turned off */
export function channelTabFor(param: string | null, hideShorts = false): ChannelTab {
  const tab = CHANNEL_TABS.find(t => t.id === param)?.id ?? 'videos'
  return hideShorts && tab === 'shorts' ? 'videos' : tab
}

/** The backend's name for a Shorts / Live tab */
export const apiTabName = (tab: 'shorts' | 'live'): 'shorts' | 'livestreams' => tab === 'live' ? 'livestreams' : 'shorts'

/** The token for the next page, or undefined at the end (stops the paging) */
export function nextPageParam(last: { nextPage?: string | null }): string | undefined {
  return last.nextPage || undefined
}

/** Pages joined into one list, a repeated item (the same video on two pages) kept once */
export function uniqueBy<T>(pages: T[][], key: (item: T) => string): T[] {
  const seen = new Set<string>()
  const out: T[] = []
  for (const item of pages.flat()) {
    const k = key(item)
    if (!seen.has(k)) { seen.add(k); out.push(item) }
  }
  return out
}

/** A page token stays valid about 30 minutes; the server answers 410 after that */
export const isPageExpired = (error: unknown) => apiStatus(error) === 410

/** Query options for the channel's videos: starts from the channel's own first page, then follows nextPage tokens */
export function channelVideosOptions(channel: ChannelModel) {
  const first = channel.nextPage ?? null
  return {
    // The first page's token is part of the key: a reloaded channel (new token) starts a fresh list
    queryKey: ['channel-videos', channel.url, first, channel.videos.length] as const,
    queryFn: ({ pageParam }: { pageParam: string | undefined }) => extractorApi.getChannelVideos(channel.url, pageParam),
    initialPageParam: undefined as string | undefined,
    initialData: {
      pages: [{ videos: channel.videos, nextPage: first } satisfies ChannelVideosPage],
      pageParams: [undefined as string | undefined],
    },
    getNextPageParam: nextPageParam,
    staleTime: Infinity,
    // Kept as long as the channel itself, so coming back after a video keeps the loaded list
    gcTime: CHANNEL_STALE_MS,
    retry: (count: number, error: unknown) => !isPageExpired(error) && count < 2,
  }
}

/** The channel's videos, endlessly */
export function useChannelVideos(channel: ChannelModel) {
  const query = useInfiniteQuery(channelVideosOptions(channel))
  const videos: VideoModel[] = uniqueBy(query.data?.pages.map(p => p.videos) ?? [], v => v.id)
  return { ...query, videos, expired: isPageExpired(query.error) }
}

/** The Shorts or Live tab of a channel, endlessly (the Videos tab starts from the channel's own first page instead) */
export function useChannelTabVideos(url: string, tab: 'shorts' | 'live') {
  const query = useInfiniteQuery({
    queryKey: ['channel-tab-videos', url, tab],
    queryFn: ({ pageParam }) => extractorApi.getChannelVideos(url, pageParam, apiTabName(tab)),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last: ChannelVideosPage) => nextPageParam(last),
    staleTime: CHANNEL_STALE_MS,
    gcTime: CHANNEL_STALE_MS,
    retry: (count, error) => !isPageExpired(error) && count < 2,
  })
  const videos: VideoModel[] = uniqueBy(query.data?.pages.map(p => p.videos) ?? [], v => v.id)
  return { ...query, videos, expired: isPageExpired(query.error) }
}

/** The channel's own YouTube playlists, endlessly; only runs when [enabled] (the tab is open) */
export function useChannelPlaylists(url: string, enabled: boolean) {
  const query = useInfiniteQuery({
    queryKey: ['channel-playlists', url],
    queryFn: ({ pageParam }) => extractorApi.getChannelPlaylists(url, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last: ChannelPlaylistsPage) => nextPageParam(last),
    enabled,
    staleTime: 5 * 60_000,
    retry: (count, error) => !isPageExpired(error) && count < 2,
  })
  const playlists: ChannelPlaylistItem[] = uniqueBy(query.data?.pages.map(p => p.items) ?? [], p => p.id)
  return { ...query, playlists, expired: isPageExpired(query.error) }
}

/** After a 410 (expired token) throw away the cached lists and reload the channel from page 1 */
export function useRestartChannel() {
  const qc = useQueryClient()
  return () => {
    qc.removeQueries({ queryKey: ['channel-videos'] })
    qc.removeQueries({ queryKey: ['channel-playlists'] })
    qc.removeQueries({ queryKey: ['channel-tab-videos'] })
    return qc.invalidateQueries({ queryKey: ['channel'] })
  }
}

/** Calls [loadMore] whenever the returned sentinel element comes near the bottom of the screen */
export function useEndlessScroll(
  hasNext: boolean, busy: boolean, loadMore: () => unknown,
): RefObject<HTMLDivElement> {
  const sentinel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const element = sentinel.current
    if (!element || !hasNext) return
    const observer = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting) && !busy) void loadMore()
    }, { rootMargin: '400px' })
    observer.observe(element)
    return () => observer.disconnect()
  }, [hasNext, busy, loadMore])
  return sentinel
}

export function youtubePlaylistOptions(id: string) {
  return {
    queryKey: ['youtube-playlist', id] as const,
    queryFn: ({ pageParam }: { pageParam: string | undefined }) => extractorApi.getYoutubePlaylist(id, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last: YoutubePlaylistPage) => nextPageParam(last),
    enabled: !!id,
    staleTime: CHANNEL_STALE_MS,
    // As long as page tokens live, so coming back after a video keeps the loaded list
    gcTime: CHANNEL_STALE_MS,
    retry: (count: number, error: unknown) => !isPageExpired(error) && count < 2,
  }
}

/** A YouTube playlist, endlessly: the first page has the header, later pages only videos (kept in YouTube's order, repeats included) */
export function useYoutubePlaylist(id: string) {
  const query = useInfiniteQuery(youtubePlaylistOptions(id))
  const header = query.data?.pages[0]
  const videos: VideoModel[] = query.data?.pages.flatMap(p => p.videos) ?? []
  return { ...query, header, videos, expired: isPageExpired(query.error) }
}

/** After a 410 (expired token) drop the cached playlist and load it again from page 1 */
export function useRestartPlaylist(id: string) {
  const qc = useQueryClient()
  return () => qc.resetQueries({ queryKey: ['youtube-playlist', id] })
}
