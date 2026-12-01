/**
 * "On this phone": songs and videos saved to play with no connection, what's
 * still downloading, and the space they take.
 */
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertCircle, ChevronRight, Loader, Play, PlayCircle, RotateCw, Shuffle, Smartphone, Trash2, X } from 'lucide-react'
import TrackRow from '../music/TrackRow'
import { playTracks } from '../music/player'
import { playShuffled } from '../music/ListHeader'
import type { MusicTrack } from '../types'
import { useOfflineStore } from '../offline/useOfflineStore'
import { removeSaved, retrySaved } from '../offline/downloader'
import { bytesUsed, formatBytes, savedSongsOf, isAppleMobile, isHomeScreenApp, progressOf, sections } from '../offline/helpers'
import type { OfflineItem, OfflineList } from '../offline/types'
import { formatTrackTime } from '../music/queue'

/** A blob: link for a saved cover, freed when no longer shown */
export function useCoverUrl(item: Pick<OfflineItem, 'cover' | 'thumbnailUrl'>): string {
  const [url, setUrl] = useState('')
  useEffect(() => {
    if (!item.cover) { setUrl(''); return }
    const link = URL.createObjectURL(item.cover)
    setUrl(link)
    return () => URL.revokeObjectURL(link)
  }, [item.cover])
  // The online picture while the saved one is missing (only shows with a connection)
  return url || item.thumbnailUrl
}

export function trackOf(item: OfflineItem): MusicTrack {
  return item.track ?? { id: item.id, title: item.title, artist: item.artist, duration: item.duration, thumbnailUrl: item.thumbnailUrl }
}

export default function OnThisPhone() {
  const items = useOfflineStore(s => s.items)
  const loaded = useOfflineStore(s => s.loaded)
  const { songs, videos, inProgress } = useMemo(() => sections(Object.values(items)), [items])
  const lists = useOfflineStore(s => s.lists)
  const savedLists = useMemo(() => Object.values(lists).sort((a, b) => a.addedAt - b.addedAt), [lists])
  const tracks = useMemo(() => songs.map(trackOf), [songs])
  const stillGoing = inProgress.some(i => i.status !== 'failed')

  return (
    <div className="mx-auto max-w-3xl p-4 md:p-6">
      <div className="mb-1 flex items-center gap-2">
        <Smartphone className="text-red-500" size={24} />
        <h1 className="text-2xl font-bold">On this phone</h1>
      </div>
      <SpaceLine used={bytesUsed(Object.values(items))} />
      <Tips />

      {!loaded ? (
        <p className="py-10 text-center text-sm text-neutral-400">Loading…</p>
      ) : songs.length + videos.length + inProgress.length === 0 ? (
        <div className="rounded-xl bg-neutral-900 p-5 text-sm text-neutral-300">
          <p className="font-medium text-primary">Nothing saved yet</p>
          <p className="mt-2">
            Songs: tap ⋮ next to a song and choose <b>Download to phone</b>, or use the download button
            at the top of an album, playlist or your liked songs.
          </p>
          <p className="mt-2">Videos: <b>Save to phone</b> under a video.</p>
          <p className="mt-2 text-neutral-400">They then play here with no connection, even in airplane mode.</p>
        </div>
      ) : null}

      {inProgress.length > 0 && (
        <section className="mb-6" aria-label="Downloading">
          <h2 className="mb-2 text-lg font-semibold text-neutral-200">
            {stillGoing ? 'Downloading' : "Couldn't download"}
          </h2>
          {stillGoing && (
            <p className="mb-2 text-xs text-neutral-400">
              Keep ChruPipe open: iPhones pause downloads when the app is closed or the screen locks.
              They carry on when you come back.
            </p>
          )}
          <div className="space-y-2">
            {inProgress.map(item => <ProgressRow key={item.key} item={item} />)}
          </div>
        </section>
      )}

      {savedLists.length > 0 && (
        <section className="mb-6" aria-label="Albums and playlists">
          <h2 className="mb-2 text-lg font-semibold text-neutral-200">Albums and playlists</h2>
          <div className="grid gap-2 sm:grid-cols-2">
            {savedLists.map(list => <ListCard key={list.key} list={list} />)}
          </div>
        </section>
      )}

      {songs.length > 0 && (
        <section className="mb-6" aria-label="Songs">
          <div className="mb-2 flex flex-wrap items-center gap-3">
            <h2 className="flex-1 text-lg font-semibold text-neutral-200">Songs · {songs.length}</h2>
            <button type="button" onClick={() => playTracks(tracks, 0)}
              className="flex items-center gap-2 rounded-full bg-red-600 px-5 py-2 text-sm font-semibold text-white hover:bg-red-500">
              <Play size={16} fill="currentColor" /> Play
            </button>
            <button type="button" onClick={() => playShuffled(tracks)}
              className="flex items-center gap-2 rounded-full bg-neutral-800 px-5 py-2 text-sm font-semibold hover:bg-neutral-700">
              <Shuffle size={16} /> Shuffle
            </button>
          </div>
          <div className="-mx-2">
            {songs.map((item, i) => <SongRow key={item.key} item={item} onPlay={() => playTracks(tracks, i)} />)}
          </div>
        </section>
      )}

      {videos.length > 0 && (
        <section aria-label="Videos">
          <h2 className="mb-2 text-lg font-semibold text-neutral-200">Videos · {videos.length}</h2>
          <div className="space-y-2">
            {videos.map(item => <VideoRow key={item.key} item={item} />)}
          </div>
        </section>
      )}
    </div>
  )
}

/** Where a saved album or playlist opens */
export const offlineListPath = (list: Pick<OfflineList, 'id'>) => `/offline/list?id=${encodeURIComponent(list.id)}`

function ListCard({ list }: { list: OfflineList }) {
  const items = useOfflineStore(s => s.items)
  const songs = useMemo(() => savedSongsOf(list, items), [list, items])
  return (
    <Link to={offlineListPath(list)} data-testid="saved-list"
      className="flex items-center gap-3 rounded-xl bg-neutral-900 p-2 pr-3 hover:bg-neutral-800">
      <SavedCovers items={songs} className="h-14 w-14 shrink-0 rounded-lg" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{list.title}</span>
        <span className="block truncate text-xs text-neutral-400">
          {list.label} · {songs.length === list.trackIds.length ? songCount(songs.length) : `${songs.length} of ${songCount(list.trackIds.length)}`}
        </span>
      </span>
      <ChevronRight size={18} className="text-neutral-500" />
    </Link>
  )
}

const songCount = (n: number) => `${n} song${n === 1 ? '' : 's'}`

/** Up to 4 saved covers in a square */
export function SavedCovers({ items, className }: { items: OfflineItem[]; className: string }) {
  const first = items.slice(0, items.length >= 4 ? 4 : 1)
  if (first.length === 0) return <div className={`${className} bg-neutral-800`} />
  return (
    <div className={`${className} grid overflow-hidden bg-neutral-800 ${first.length === 4 ? 'grid-cols-2 grid-rows-2' : ''}`}>
      {first.map(i => <Cover key={i.key} item={i} />)}
    </div>
  )
}

function Cover({ item }: { item: OfflineItem }) {
  const url = useCoverUrl(item)
  return <img src={url} alt="" className="h-full w-full object-cover" />
}

function SongRow({ item, onPlay }: { item: OfflineItem; onPlay: () => void }) {
  const cover = useCoverUrl(item)
  return <TrackRow track={trackOf(item)} onPlay={onPlay} coverUrl={cover} />
}

function VideoRow({ item }: { item: OfflineItem }) {
  const cover = useCoverUrl(item)
  return (
    <div className="flex items-center gap-3 rounded-xl bg-neutral-900 p-2 pr-3" data-testid="saved-video">
      <Link to={`/offline/video/${encodeURIComponent(item.id)}`} className="relative shrink-0" aria-label={`Play ${item.title}`}>
        <img src={cover} alt="" className="aspect-video w-28 rounded-lg bg-neutral-800 object-cover" />
        <PlayCircle size={28} className="absolute inset-0 m-auto text-white opacity-90 drop-shadow" />
      </Link>
      <Link to={`/offline/video/${encodeURIComponent(item.id)}`} className="min-w-0 flex-1">
        <p className="line-clamp-2 text-sm font-medium">{item.title}</p>
        <p className="mt-0.5 truncate text-xs text-neutral-400">
          {item.artist} · {item.quality} · {formatBytes(item.bytes)}
          {item.duration > 0 ? ` · ${formatTrackTime(item.duration)}` : ''}
        </p>
      </Link>
      <button type="button" aria-label={`Remove ${item.title} from this phone`}
        onClick={() => { if (window.confirm(`Remove "${item.title}" from this phone?`)) void removeSaved(item.key) }}
        className="rounded-lg p-2 text-neutral-400 hover:bg-neutral-700 hover:text-primary">
        <Trash2 size={16} />
      </button>
    </div>
  )
}

function ProgressRow({ item }: { item: OfflineItem }) {
  const cover = useCoverUrl(item)
  const failed = item.status === 'failed'
  const status = failed
    ? item.error ?? "Couldn't download"
    : item.status === 'queued'
      ? 'Waiting'
      : item.status === 'preparing'
        ? `The server is preparing the video${item.preparedBytes ? ` · ${formatBytes(item.preparedBytes)}` : ''}`
        : item.total > 0
          ? `${formatBytes(item.bytes)} of ${formatBytes(item.total)}`
          : formatBytes(item.bytes)
  return (
    <div className="flex items-center gap-3 rounded-xl bg-neutral-900 p-2 pr-3" data-testid="saving">
      <img src={cover} alt="" className={`${item.kind === 'video' ? 'aspect-video w-20' : 'h-11 w-11'} shrink-0 rounded bg-neutral-800 object-cover`} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm">{item.title}</p>
        <p className={`mt-0.5 flex items-start gap-1 text-xs ${failed ? 'text-red-400' : 'text-neutral-400'}`}>
          {failed ? <AlertCircle size={12} className="mt-px shrink-0" /> : item.status !== 'queued' && <Loader size={12} className="mt-px shrink-0 animate-spin" />}
          <span className={failed ? 'line-clamp-2' : 'truncate'}>{status}</span>
        </p>
        {!failed && (
          <div className="mt-1.5 h-1 rounded-full bg-neutral-700">
            <div className="h-1 rounded-full bg-red-600 transition-all" style={{ width: `${progressOf(item) * 100}%` }} />
          </div>
        )}
      </div>
      {failed && (
        <button type="button" aria-label={`Try ${item.title} again`} onClick={() => { void retrySaved(item.key) }}
          className="rounded-lg p-2 text-amber-400 hover:bg-neutral-700">
          <RotateCw size={16} />
        </button>
      )}
      <button type="button" aria-label={failed ? `Remove ${item.title}` : `Stop downloading ${item.title}`}
        onClick={() => { void removeSaved(item.key) }}
        className="rounded-lg p-2 text-neutral-400 hover:bg-neutral-700 hover:text-primary">
        <X size={16} />
      </button>
    </div>
  )
}

function SpaceLine({ used }: { used: number }) {
  const estimate = useOfflineStore(s => s.estimate)
  const free = estimate?.quota != null ? Math.max(0, estimate.quota - (estimate.usage ?? 0)) : null
  return (
    <p className="mb-4 text-sm text-neutral-400">
      Using {formatBytes(used)}
      {free != null && ` · about ${formatBytes(free)} more fits`}
    </p>
  )
}

function Tips() {
  const persisted = useOfflineStore(s => s.persisted)
  const tips: string[] = []
  if (isAppleMobile() && !isHomeScreenApp()) {
    tips.push('Tip: open ChruPipe from your Home Screen and download there. Safari and the Home Screen app keep separate downloads, and Safari may clear its own after a few weeks without use.')
  }
  if (!window.isSecureContext) {
    tips.push('This address isn\'t secure (https), so the app can\'t open with no connection here. Downloads still play while the app is open.')
  }
  if (persisted === false && tips.length === 0) {
    tips.push('If the phone runs very low on space, iOS may remove downloads to make room.')
  }
  if (tips.length === 0) return null
  return (
    <div className="mb-4 space-y-2">
      {tips.map(t => <p key={t} className="rounded-lg bg-neutral-900 px-3 py-2 text-xs text-neutral-300">{t}</p>)}
    </div>
  )
}
