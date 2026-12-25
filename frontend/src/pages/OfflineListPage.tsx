/**
 * An album or playlist saved on this device: its saved songs, in order.
 * Works with no connection.
 */
import { useMemo } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Play, Shuffle, Trash2 } from 'lucide-react'
import TrackRow from '../player/TrackRow'
import { playTracks } from '../player/player'
import { playShuffled } from '../components/library/ListHeader'
import { useOfflineStore } from '../offline/useOfflineStore'
import { removeList } from '../offline/downloader'
import { listKey } from '../offline/types'
import { SavedCovers, trackOf, useCoverUrl } from './OnThisPhone'
import { savedSongsOf } from '../offline/helpers'
import type { OfflineItem } from '../offline/types'

export default function OfflineListPage() {
  const id = useSearchParams()[0].get('id') ?? ''
  const navigate = useNavigate()
  const list = useOfflineStore(s => (s.owner == null ? undefined : s.lists[listKey(s.owner, id)]))
  const items = useOfflineStore(s => s.items)
  const loaded = useOfflineStore(s => s.loaded)
  const songs = useMemo(() => (list ? savedSongsOf(list, items) : []), [list, items])
  const tracks = useMemo(() => songs.map(trackOf), [songs])

  // How the player names this list and gets back to it
  const location = useLocation()
  const from = list && { title: list.title, to: location.pathname + location.search }

  return (
    <div className="mx-auto max-w-3xl p-4 md:p-6">
      <Link to="/offline" className="mb-3 flex items-center gap-1.5 text-sm text-neutral-400 hover:text-primary">
        <ArrowLeft size={16} /> On this device
      </Link>
      {!list ? (
        <p className="py-10 text-center text-sm text-neutral-400">
          {loaded ? "This list isn't on this device (any more)." : 'Loading…'}
        </p>
      ) : (
        <>
          <div className="flex flex-col items-center gap-4 text-center sm:flex-row sm:items-end sm:text-left">
            <SavedCovers items={songs} className="aspect-square w-48 shrink-0 rounded-xl shadow-xl sm:w-56" />
            <div className="min-w-0 max-w-full">
              <p className="text-xs uppercase tracking-widest text-neutral-400">{list.label} · on this device</p>
              <h1 className="mt-1 break-words text-2xl font-bold md:text-3xl">{list.title}</h1>
              <p className="mt-1 text-sm text-neutral-400">
                {songs.length === list.trackIds.length
                  ? `${songs.length} song${songs.length === 1 ? '' : 's'}`
                  : `${songs.length} of ${list.trackIds.length} songs saved`}
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-3 sm:justify-start">
                <button type="button" onClick={() => playTracks(tracks, 0, from)} disabled={tracks.length === 0}
                  className="flex items-center gap-2 rounded-full bg-red-600 px-6 py-2.5 text-sm font-semibold text-white hover:bg-red-500 disabled:opacity-50">
                  <Play size={18} fill="currentColor" /> Play
                </button>
                <button type="button" onClick={() => playShuffled(tracks, from)} disabled={tracks.length === 0}
                  className="flex items-center gap-2 rounded-full bg-neutral-800 px-6 py-2.5 text-sm font-semibold hover:bg-neutral-700 disabled:opacity-50">
                  <Shuffle size={18} /> Shuffle
                </button>
                <button type="button" aria-label={`Remove ${list.title} from this device`} title="Remove from this device"
                  onClick={() => {
                    if (!window.confirm(`Remove "${list.title}" from this device? Songs you saved on their own, or that are in another saved list, stay.`)) return
                    void removeList(list.key).then(() => navigate('/offline'))
                  }}
                  className="rounded-full bg-neutral-800 p-2.5 text-neutral-200 hover:bg-neutral-700">
                  <Trash2 size={18} />
                </button>
              </div>
            </div>
          </div>
          <div className="-mx-2 mt-6">
            {songs.map((item, i) => <Row key={item.key} item={item} onPlay={() => playTracks(tracks, i, from)} />)}
          </div>
        </>
      )}
    </div>
  )
}

function Row({ item, onPlay }: { item: OfflineItem; onPlay: () => void }) {
  const cover = useCoverUrl(item)
  return <TrackRow track={trackOf(item)} onPlay={onPlay} coverUrl={cover} />
}
