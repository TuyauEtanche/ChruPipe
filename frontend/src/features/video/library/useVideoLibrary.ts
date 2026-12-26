/** The Videos Library's data, shared by the page and the computer panel so the two can't differ */
import { useMemo } from 'react'
import { usePlaylists, useSubscriptions, useWatchlist } from '../../../hooks'
import { useMusicStore } from '../../../player/useMusicStore'
import { searchLibrary, sortLibrary } from '../../../components/library/libraryItems'
import { useAppStore } from '../../../store/useAppStore'
import { videoLibraryItems } from './videoLibrary'

export function useVideoLibrary(query = '') {
  const playlists = usePlaylists()
  const channels = useSubscriptions()
  const watchlist = useWatchlist()
  const filter = useAppStore(s => s.videoLibraryFilter)
  const sort = useAppStore(s => s.videoLibrarySort)
  // When each page was last opened, for Recents (LibraryRecents notes both sides')
  const opened = useMusicStore(s => s.opened)

  const items = useMemo(() => {
    const all = videoLibraryItems(
      { playlists: playlists.data ?? [], channels: channels.data ?? [], watchLaterCount: watchlist.data?.length }, filter)
    return searchLibrary(sortLibrary(all, sort, opened), query)
  }, [playlists.data, channels.data, watchlist.data, filter, sort, opened, query])

  return {
    items, filter, sort,
    // With no connection a request waits instead of failing: nothing is known until both lists are here
    arrived: !!playlists.data && !!channels.data,
    loading: playlists.isLoading || channels.isLoading,
    failed: playlists.isError || channels.isError,
    retry: () => { playlists.refetch(); channels.refetch() },
  }
}
