/**
 * Your Library's data for the screens: what you've saved, how much of it is
 * on this device, in the chosen order. Shared by the phone page and the
 * computer panel, so both show the same thing.
 */
import { useEffect, useMemo } from 'react'
import { useLocation } from 'react-router-dom'
import { useFollowed, useLikes, useMusicPlaylists, useSaved } from './library'
import { useMusicStore } from '../../player/useMusicStore'
import { usePodcastSubscriptions } from '../podcast/podcastData'
import { useOfflineStore } from '../../offline/useOfflineStore'
import { batchProgress, listProgress } from '../../offline/helpers'
import {
  downloadingLine, libraryItems, libraryPageOf, rememberOpened, type LibraryFilter,
} from './yourLibrary'
import { searchLibrary, sortLibrary, type LibrarySort, type ListDownload } from '../../components/library/libraryItems'

/** `fixed` ignores the chip and order picked in Your Library (Home uses everything, Recents) */
export function useYourLibrary(searchText = '', fixed?: { filter: LibraryFilter; sort: LibrarySort }) {
  const pickedFilter = useMusicStore(s => s.libraryFilter)
  const pickedSort = useMusicStore(s => s.librarySort)
  const filter = fixed?.filter ?? pickedFilter
  const sort = fixed?.sort ?? pickedSort
  const opened = useMusicStore(s => s.opened)
  const { data: likes } = useLikes()
  const { data: playlists, isLoading } = useMusicPlaylists()
  const { data: artists } = useFollowed()
  const { data: saved } = useSaved()
  const { data: podcasts } = usePodcastSubscriptions()
  const offlineItems = useOfflineStore(s => s.items)
  const offlineLists = useOfflineStore(s => s.lists)

  return useMemo(() => {
    const downloads: Record<string, ListDownload> = {}
    for (const list of Object.values(offlineLists)) {
      const { saved: n, coming } = listProgress(list, offlineItems)
      downloads[list.id] = { saved: n, coming }
    }
    const songs = Object.values(offlineItems).filter(i => i.kind === 'song')
    const savedSongCount = songs.filter(i => i.status === 'done').length
    const items = libraryItems({
      likedCount: likes?.length ?? 0, savedSongCount,
      playlists: playlists ?? [], artists: artists ?? [], saved: saved ?? [], podcasts: podcasts ?? [], downloads,
    }, filter)
    const batch = batchProgress(songs)
    return {
      items: searchLibrary(sortLibrary(items, sort, opened), searchText),
      loading: isLoading,
      downloading: downloadingLine(batch.finished, batch.active),
      downloadProgress: batch.progress,
    }
  }, [likes, playlists, artists, saved, podcasts, offlineItems, offlineLists, filter, sort, opened, searchText, isLoading])
}

export const setLibraryFilter = (libraryFilter: ReturnType<typeof useMusicStore.getState>['libraryFilter']) =>
  useMusicStore.setState({ libraryFilter })
export const setLibrarySort = (librarySort: ReturnType<typeof useMusicStore.getState>['librarySort']) =>
  useMusicStore.setState({ librarySort })
export const setLibraryView = (libraryView: ReturnType<typeof useMusicStore.getState>['libraryView']) =>
  useMusicStore.setState({ libraryView })

/** Notes when a Your Library page is opened, for the Recents order */
export function LibraryRecents() {
  const { pathname, search } = useLocation()
  useEffect(() => {
    const page = libraryPageOf(pathname, search)
    if (page) useMusicStore.setState(s => ({ opened: rememberOpened(s.opened, page, Date.now()) }))
  }, [pathname, search])
  return null
}
