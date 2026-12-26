/** A video's ⋮ menu: the shared sheet, mounted once in App. Further pages pick the playlist or the download quality. */
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { ArrowLeft } from 'lucide-react'
import BottomSheet from '../components/ui/BottomSheet'
import PlaylistChoices from '../components/playlist/PlaylistChoices'
import { useAuth } from '../components/auth/AuthGate'
import { useWatchedEntry } from '../components/video/WatchedButton'
import { useQueue, useQueueActions } from '../features/video/queue/queue'
import { useAddToHistory, useAddToWatchlist, useDeleteHistory, useRemoveFromWatchlist, useWatchlist } from '../hooks'
import { saveVideo } from '../offline/downloader'
import { activeLabel, sizeGuess } from '../offline/SaveButtons'
import { isActive, type VideoQuality } from '../offline/types'
import { useSaved } from '../offline/useOfflineStore'
import { showMessage } from '../components/ui/snackbarStore'
import { shareVideo } from '../utils/share'
import { isWatched } from '../utils/watched'
import { oneChoice, playNext, setWatched, startDownload, toggleQueue, toggleWatchLater } from './actions'
import { showInSuggestionsAgain, useHiddenIds, useHideVideo } from './hiddenVideos'
import { menuEntries, type MenuEntryId } from './menuEntries'
import { closeVideoMenu, useVideoMenu, type MenuTarget } from './videoMenuStore'

export default function VideoMenu() {
  const target = useVideoMenu(s => s.target)
  const seq = useVideoMenu(s => s.seq)
  const { pathname } = useLocation()

  // Leaving the page (the back button) closes the menu
  useEffect(() => { closeVideoMenu() }, [pathname])

  return target ? <MenuSheet key={seq} target={target} /> : null
}

const entryClass = 'block min-h-11 w-full rounded-lg px-3 py-2.5 text-left text-sm hover:bg-neutral-800'

function MenuSheet({ target }: { target: MenuTarget }) {
  const { video, onHideChannel, suggestion, noHide, opener } = target
  const [page, setPage] = useState<'main' | 'playlist' | 'quality'>('main')
  const panel = useRef<HTMLDivElement>(null)
  const navigate = useNavigate()
  const client = useQueryClient()
  const { user } = useAuth()
  const [once] = useState(oneChoice)

  const { data: queue } = useQueue()
  const queueActions = useQueueActions()
  const { data: watchlist } = useWatchlist()
  const addLater = useAddToWatchlist()
  const removeLater = useRemoveFromWatchlist()
  const history = useWatchedEntry(video.id)
  const addHistory = useAddToHistory()
  const removeHistory = useDeleteHistory()
  const saved = useSaved('video', video.id)
  const { ids: hiddenIds } = useHiddenIds()
  const hideVideo = useHideVideo()

  const queued = queue?.find(item => item.video.videoId === video.id)
  const later = watchlist?.find(item => item.videoId === video.id)
  const watched = isWatched(history, video.duration)
  const entries = menuEntries(video, {
    canDownload: !!user?.canDownload,
    queued: !!queued,
    inWatchLater: !!later,
    watched,
    saved,
    activeLabel: saved && isActive(saved.status) ? activeLabel(saved) : undefined,
    canHideChannel: !!onHideChannel,
    hidden: hiddenIds.has(video.id),
    suggestion,
    noHide,
  })

  // Focus moves into the menu (and to the new page), and back to the ⋮ afterwards
  // The playlist page focuses its first row itself, once the playlists are in
  useEffect(() => {
    const target = panel.current?.querySelector<HTMLElement>('[data-entry]') ?? panel.current?.querySelector<HTMLElement>('button')
    target?.focus({ preventScroll: true })
  }, [page])
  useEffect(() => () => { if (opener?.isConnected) opener.focus({ preventScroll: true }) }, [opener])

  /** Tab stays inside the menu */
  const trapTab = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Tab') return
    const items = [...event.currentTarget.querySelectorAll<HTMLElement>('button, input')]
    const first = items[0]
    const last = items[items.length - 1]
    if (event.shiftKey ? document.activeElement === first : document.activeElement === last) {
      event.preventDefault()
      ;(event.shiftKey ? last : first)?.focus()
    }
  }

  const goTo = (path: string) => { closeVideoMenu(); navigate(path) }

  const choose = (id: MenuEntryId, close: () => void) => {
    // Going to another page is not a final choice: people add to several playlists
    if (id === 'playlist') { setPage('playlist'); return }
    if (id === 'download' && (!saved || saved.status === 'failed')) { setPage('quality'); return }
    once(() => {
      switch (id) {
        case 'download':
          goTo(saved?.status === 'done' ? `/offline/video/${encodeURIComponent(video.id)}` : '/offline')
          return
        case 'playNext': void playNext(queueActions.add.mutateAsync, video); break
        case 'queue': void toggleQueue({ add: queueActions.add.mutateAsync, remove: queueActions.remove.mutateAsync }, video, queued); break
        case 'watchLater': void toggleWatchLater({ add: addLater.mutateAsync, remove: removeLater.mutateAsync }, video, later); break
        // Not after an await or the closing animation: Safari only shares straight from the tap
        case 'share': void shareVideo(video).then(result => { if (result === 'copied') showMessage('Link copied') }); break
        case 'watched': void setWatched({ client, add: addHistory.mutateAsync, remove: removeHistory.mutateAsync }, video, !watched); break
        case 'hide': void hideVideo(video); break
        case 'unhide': void showInSuggestionsAgain(client, video.id); break
        // Popular says so itself, with its own Undo
        case 'hideChannel': onHideChannel?.(video); break
      }
      close()
    })
  }

  const download = (quality: VideoQuality, close: () => void) => once(() => {
    void startDownload(() => saveVideo(video, quality))
    close()
  })

  return (
    <BottomSheet onClose={closeVideoMenu} label={video.title} zClass="z-[70]" panelRef={panel}
      className="w-full max-w-md rounded-t-2xl bg-neutral-900 px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2 shadow-2xl sm:rounded-2xl">
      {close => (
        <div onKeyDown={trapTab}>
          <div className="mb-1 flex items-center gap-2 border-b border-neutral-800 px-3 pb-2 pt-1">
            {page !== 'main' && (
              <button type="button" onClick={() => setPage('main')} aria-label="Back"
                className="-ml-2 rounded-full p-2 text-neutral-400 hover:bg-neutral-800 hover:text-primary">
                <ArrowLeft size={18} />
              </button>
            )}
            <h2 className="line-clamp-2 min-w-0 text-sm font-semibold [overflow-wrap:anywhere]">{video.title}</h2>
          </div>
          {page === 'playlist' ? (
            <PlaylistChoices focusFirst listClassName="max-h-[45dvh] overflow-y-auto overscroll-y-contain" video={{
              videoId: video.id, title: video.title, uploader: video.uploader, thumbnailUrl: video.thumbnailUrl,
              duration: video.duration, url: video.url, service: video.service,
            }} />
          ) : page === 'main' ? entries.map(entry => (
            <button key={entry.id} data-entry type="button" className={entryClass} onClick={() => choose(entry.id, close)}>
              {entry.label}
            </button>
          )) : (['720p', '480p'] as const).map(quality => (
            <button key={quality} data-entry type="button" className={entryClass} onClick={() => download(quality, close)}>
              {quality === '720p' ? '720p' : '480p, smaller'}
              {/* No length, no size estimate */}
              {video.duration > 0 && <span className="text-neutral-400"> · about {sizeGuess(video.duration, quality)}</span>}
            </button>
          ))}
        </div>
      )}
    </BottomSheet>
  )
}
