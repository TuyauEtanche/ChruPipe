import { useQuery, useQueries, useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { storageSettingsApi, extractorApi, youtubeApi, historyApi, watchlistApi, playlistApi, subscriptionApi, feedApi, downloadApi, archiveApi } from '../api/client';

/** Server-wide settings; only admins can read or change them */
export function useStorageSettings(enabled = true) {
  return useQuery({
    queryKey: ['storageSettings'],
    queryFn: storageSettingsApi.get,
    staleTime: 1000 * 60 * 5,
    enabled,
  })
}

export function useUpdateStorageSettings() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: storageSettingsApi.update,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['storageSettings'] })
      qc.invalidateQueries({ queryKey: ['trending'] })
    },
  })
}


// ─────────────────────────────────────────────
// YouTube hooks
// ─────────────────────────────────────────────

export function useSearch(query: string) {
  return useQuery({
    queryKey: ['search', query],
    queryFn: () => extractorApi.search(query),
    enabled: query.length > 0,
    staleTime: 1000 * 60 * 5, // cache for 5 minutes
  })
}

export function useVideo(id: string) {
  return useQuery({
    queryKey: ['video', id],
    queryFn: () => youtubeApi.getVideo(id),
    enabled: !!id,
  })
}

export function useStream(id: string) {
  return useQuery({
    queryKey: ['stream', id],
    queryFn: () => id.startsWith('http') ? extractorApi.getStream(id) : extractorApi.getStreamById(id),
    enabled: !!id,
    staleTime: 1000 * 60 * 10, // stream URLs last ~10 mins
  })
}

/**
 * A channel stays fresh for 20 minutes: coming back to it keeps the same first page and next-page token, so the
 * endless Videos list is not reset (page tokens last 30 minutes on the server)
 */
export const CHANNEL_STALE_MS = 20 * 60_000

export function channelQueryOptions(id: string) {
  return {
    queryKey: ['channel', id] as const,
    queryFn: () => id.startsWith('http')
      ? extractorApi.getChannel(id)
      : extractorApi.getChannelById(id),
    enabled: !!id,
    staleTime: CHANNEL_STALE_MS,
    gcTime: CHANNEL_STALE_MS,
  }
}

export function useChannel(id: string) {
  return useQuery(channelQueryOptions(id))
}

export function useComments(videoId: string) {
  return useQuery({
    queryKey: ['comments', videoId],
    queryFn: () => extractorApi.getComments(videoId.startsWith('http') ? videoId : `https://www.youtube.com/watch?v=${videoId}`),
    enabled: !!videoId,
  })
}

// ─────────────────────────────────────────────
// History hooks
// ─────────────────────────────────────────────

export function useHistory() {
  return useQuery({
    queryKey: ['history'],
    queryFn: historyApi.getAll,
  })
}

export function useAddToHistory() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: historyApi.add,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['history'] })
      qc.invalidateQueries({ queryKey: ['home-feed'] })
    },
  })
}

export function useDeleteHistory() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => historyApi.deleteOne(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['history'] })
      qc.invalidateQueries({ queryKey: ['home-feed'] })
    },
  })
}

export function useClearHistory() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: historyApi.clearAll,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['history'] })
      qc.invalidateQueries({ queryKey: ['home-feed'] })
    },
  })
}

// ─────────────────────────────────────────────
// Watchlist hooks
// ─────────────────────────────────────────────

export function useWatchlist() {
  return useQuery({
    queryKey: ['watchlist'],
    queryFn: watchlistApi.getAll,
  })
}

export function useAddToWatchlist() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: watchlistApi.add,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['watchlist'] }),
  })
}

export function useRemoveFromWatchlist() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => watchlistApi.remove(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['watchlist'] }),
  })
}

// ─────────────────────────────────────────────
// Playlist hooks
// ─────────────────────────────────────────────

export function usePlaylists() {
  return useQuery({
    queryKey: ['playlists'],
    queryFn: playlistApi.getAll,
  })
}

export function usePlaylistMembership(playlistIds: number[], videoId: string) {
  const results = useQueries({
    queries: playlistIds.map(playlistId => ({
      queryKey: ['playlist', playlistId],
      queryFn: () => playlistApi.getById(playlistId),
      enabled: !!videoId,
    })),
  })

  return new Set(
    results.flatMap((result, index) =>
      result.data?.videos.some(video => video.videoId === videoId)
        ? [playlistIds[index]]
        : []
    )
  )
}

export function usePlaylist(id: number) {
  return useQuery({
    queryKey: ['playlist', id],
    queryFn: () => playlistApi.getById(id),
    enabled: !!id,
  })
}

export function useCreatePlaylist() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: playlistApi.create,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['playlists'] }),
  })
}

export function useDeletePlaylist() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => playlistApi.delete(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['playlists'] }),
  })
}

export function useAddVideoToPlaylist() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ playlistId, data }: {
      playlistId: number
      data: { videoId: string; title: string; uploader: string; thumbnailUrl: string; duration: number; url?: string }
    }) => playlistApi.addVideo(playlistId, data),
    onSuccess: (_data, variables) =>
      qc.invalidateQueries({ queryKey: ['playlist', variables.playlistId] }),
  })
}

export function useRemoveVideoFromPlaylist() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ playlistId, videoItemId }: { playlistId: number; videoItemId: number }) =>
      playlistApi.removeVideo(playlistId, videoItemId),
    onSuccess: (_data, variables) => {
      qc.invalidateQueries({ queryKey: ['playlist', variables.playlistId] })
      qc.invalidateQueries({ queryKey: ['playlists'] })
    },
  })
}

// ─────────────────────────────────────────────
// Subscription hooks
// ─────────────────────────────────────────────

export function useSubscriptions() {
  return useQuery({
    queryKey: ['subscriptions'],
    queryFn: subscriptionApi.getAll,
  })
}

export function useSubscribe() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: subscriptionApi.subscribe,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['subscriptions'] }),
  })
}

export function useUnsubscribe() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => subscriptionApi.unsubscribe(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['subscriptions'] }),
  })
}

export function useUnsubscribeMany() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: subscriptionApi.unsubscribeMany,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['subscriptions'] })
      qc.invalidateQueries({ queryKey: ['feed'] })
    },
  })
}

// ─────────────────────────────────────────────
// Feed hooks
// ─────────────────────────────────────────────

export function useFeedStatus() {
  return useQuery({
    queryKey: ['feed-status'],
    queryFn: feedApi.getStatus,
    // Poll quickly while the backend is fetching, otherwise check once a minute
    refetchInterval: (query) => (query.state.data?.refreshing ? 3000 : 60_000),
  })
}

export const HOME_PAGE_SIZE = 40

/** Home recommendations, loaded a page at a time (fetchNextPage for more) */
export function useHomeFeed() {
  const { data: status } = useFeedStatus()
  return useInfiniteQuery({
    // One cache entry whatever the background refresh does, so the loaded pages
    // are never thrown away (useHomeRefresh decides when to re-rank them)
    queryKey: ['home-feed'],
    // Kept while a video plays, so coming back finds the same pages
    gcTime: 1000 * 60 * 30,
    // A network blip must not re-rank the list under the reader
    refetchOnReconnect: false,
    queryFn: ({ pageParam }) => feedApi.getHome(pageParam, HOME_PAGE_SIZE),
    initialPageParam: 0,
    getNextPageParam: (lastPage, allPages) =>
      lastPage.length < HOME_PAGE_SIZE ? undefined : allPages.length * HOME_PAGE_SIZE,
    // While new subscriptions are being fetched, fill a first page that is still short
    refetchInterval: (query) =>
      status?.refreshing && (query.state.data?.pages.flat().length ?? 0) < HOME_PAGE_SIZE ? 5000 : false,
  })
}

export function useFeed() {
  const { data: status } = useFeedStatus()
  return useQuery({
    // Re-read the (cheap, database-backed) feed whenever a refresh run finishes
    // or while one is in progress, so new videos show up as they arrive.
    queryKey: ['feed', status?.lastRefreshAt ?? 0],
    queryFn: feedApi.getFeed,
    placeholderData: (previous) => previous,
    refetchInterval: status?.refreshing ? 5000 : false,
  })
}

export function useRefreshFeed() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: feedApi.refresh,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['feed-status'] }),
  })
}

// ─────────────────────────────────────────────
// Download hooks
// ─────────────────────────────────────────────

export function useDownload(id: number) {
  return useQuery({
    queryKey: ['downloads', id],
    queryFn: () => downloadApi.getById(id),
    enabled: Number.isFinite(id),
  })
}

export function useDownloads(enabled = true) {
  return useQuery({
    queryKey: ['downloads'],
    queryFn: downloadApi.getAll,
    enabled,
    refetchInterval: (query) => {
      // Poll every 2 seconds if any downloads are in progress
      const hasActive = query.state.data?.some(
        (d) => d.status === 'DOWNLOADING' || d.status === 'PENDING'
      )
      return hasActive ? 2000 : false
    },
  })
}

export function useStartDownload() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: downloadApi.start,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['downloads'] }),
  })
}

export function useDeleteDownload() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => downloadApi.delete(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['downloads'] }),
  })
}

export function useRetryDownload() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => downloadApi.retry(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['downloads'] }),
  })
}

export function usePauseDownload() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => downloadApi.pause(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['downloads'] }),
  })
}

export function useResumeDownload() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => downloadApi.resume(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['downloads'] }),
  })
}

// ─────────────────────────────────────────────
// Streamer VOD archives
// ─────────────────────────────────────────────

export function useArchiveSources() {
  return useQuery({
    queryKey: ['archive', 'sources'],
    queryFn: archiveApi.sources,
    staleTime: 1000 * 60 * 5,
  })
}

/** All of a streamer's VODs (filtering by year and text happens on the page: one request) */
export function useArchiveVods(source: string) {
  return useQuery({
    queryKey: ['archive', 'vods', source],
    queryFn: () => archiveApi.vods(source),
    staleTime: 1000 * 60 * 5,
  })
}
