/**
 * "On this device": songs and videos saved to play with no connection, what's
 * still downloading, and the space they take.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import {
  AlertCircle, ChevronRight, Info, Loader, Play, PlayCircle, RotateCw, Shuffle, MonitorSmartphone, Trash2, X,
} from 'lucide-react'
import CoverImage from '../components/common/CoverImage'
import FoldableSection from '../components/common/FoldableSection'
import TrackRow from '../player/TrackRow'
import { playTracks } from '../player/player'
import { playShuffled } from '../components/library/ListHeader'
import type { MusicTrack } from '../types'
import { setSongQuality, useOfflineStore } from '../offline/useOfflineStore'
import { readCover } from '../offline/db'
import { removeSaved, retrySaved } from '../offline/downloader'
import {
  batchProgress, bytesUsed, copyProgress, formatBytes, isAppleMobile, isHomeScreenApp, listProgress, savedSongsOf, sections, serverProgress,
  qualitySavings, SONG_QUALITY_INFO, spaceSummary,
} from '../offline/helpers'
import type { OfflineItem, OfflineList, SongQuality } from '../offline/types'
import { formatTrackTime } from '../player/queue'
import { podcastShowPath } from '../features/podcast/podcast'
import { useAuth } from '../components/auth/AuthGate'
import { useDownloads } from '../hooks'

/** The saved songs, as the player names them */
const FROM = { title: 'On this device', to: '/offline' }

/** A blob: link for a saved cover, freed when no longer shown; '' while it's being read */
export function useCoverUrl({ key, hasCover, thumbnailUrl }: Pick<OfflineItem, 'key' | 'hasCover' | 'thumbnailUrl'>): string {
  // The online picture while the saved one is missing (only shows with a connection)
  const [url, setUrl] = useState(hasCover ? '' : thumbnailUrl)
  useEffect(() => {
    if (!hasCover) { setUrl(thumbnailUrl); return }
    let gone = false
    let link = ''
    readCover(key).catch(() => undefined).then(cover => {
      if (gone) return
      if (cover) link = URL.createObjectURL(cover)
      setUrl(link || thumbnailUrl)
    })
    return () => { gone = true; if (link) URL.revokeObjectURL(link) }
  }, [key, hasCover, thumbnailUrl])
  return url
}

export function trackOf(item: OfflineItem): MusicTrack {
  return item.track ?? { id: item.id, title: item.title, artist: item.artist, duration: item.duration, thumbnailUrl: item.thumbnailUrl }
}

export default function OnThisPhone() {
  const items = useOfflineStore(s => s.items)
  const loaded = useOfflineStore(s => s.loaded)
  const { songs, podcasts, videos, inProgress } = useMemo(() => sections(Object.values(items)), [items])
  const lists = useOfflineStore(s => s.lists)
  const savedLists = useMemo(() => Object.values(lists).sort((a, b) => a.addedAt - b.addedAt), [lists])
  const tracks = useMemo(() => songs.map(trackOf), [songs])

  return (
    <div className="mx-auto max-w-3xl p-4 md:p-6">
      <div className="mb-1 flex items-center gap-2">
        <MonitorSmartphone className="text-red-500" size={24} />
        <h1 className="text-2xl font-bold">On this device</h1>
      </div>
      <SpaceLine used={bytesUsed(Object.values(items))} />
      <Tips />
      <SongQualityChoice />

      {!loaded ? (
        <p className="py-10 text-center text-sm text-neutral-400">Loading…</p>
      ) : songs.length + podcasts.length + videos.length + inProgress.length === 0 ? (
        <div className="rounded-xl bg-neutral-900 p-5 text-sm text-neutral-300">
          <p className="font-medium text-primary">Nothing saved yet</p>
          <p className="mt-2">
            Songs: tap ⋮ next to a song and choose <b>Download to device</b>, or use the download button
            at the top of an album, playlist or your liked songs.
          </p>
          <p className="mt-2">Videos: <b>Save to device</b> under a video.</p>
          <p className="mt-2 text-neutral-400">They then play here with no connection, even in airplane mode.</p>
        </div>
      ) : null}

      {inProgress.length > 0 && <DownloadingCard items={inProgress} all={items} />}

      {savedLists.length > 0 && (
        <CategorySection id="lists" label="Albums and playlists" count={savedLists.length}>
          <div className="grid gap-2 sm:grid-cols-2">
            {savedLists.map(list => <ListCard key={list.key} list={list} />)}
          </div>
        </CategorySection>
      )}

      {songs.length > 0 && (
        <CategorySection id="songs" label="Songs" count={songs.length} actions={
          <>
            <button type="button" onClick={() => playTracks(tracks, 0, FROM)}
              className="flex items-center gap-2 rounded-full bg-red-600 px-5 py-2 text-sm font-semibold text-white hover:bg-red-500">
              <Play size={16} fill="currentColor" /> Play
            </button>
            <button type="button" onClick={() => playShuffled(tracks, FROM)}
              className="flex items-center gap-2 rounded-full bg-neutral-800 px-5 py-2 text-sm font-semibold hover:bg-neutral-700">
              <Shuffle size={16} /> Shuffle
            </button>
          </>
        }>
          <div className="-mx-2">
            {songs.map((item, i) => <SongRow key={item.key} item={item} onPlay={() => playTracks(tracks, i, FROM)} />)}
          </div>
        </CategorySection>
      )}

      {podcasts.length > 0 && <PodcastsSection items={podcasts} />}

      {videos.length > 0 && (
        <CategorySection id="videos" label="Videos" count={videos.length}>
          <div className="space-y-2">
            {videos.map(item => <VideoRow key={item.key} item={item} />)}
          </div>
        </CategorySection>
      )}
      <ServerDownloadsLink />
    </div>
  )
}

/** One kind of saved thing, folded under its name and how many there are */
function CategorySection({ id, label, count, actions, children }: {
  id: string
  label: string
  count: number
  actions?: ReactNode
  children: ReactNode
}) {
  return (
    <FoldableSection id={id} label={label} actions={actions} isHeading heading={`${label} · ${count}`}>
      {children}
    </FoldableSection>
  )
}

/** Saved podcast episodes, under their show */
function PodcastsSection({ items }: { items: OfflineItem[] }) {
  const groups = useMemo(() => {
    const byShow = new Map<string, OfflineItem[]>()
    for (const i of items) {
      const key = String(i.track?.showId ?? i.artist)
      byShow.set(key, [...(byShow.get(key) ?? []), i])
    }
    return [...byShow.values()]
  }, [items])
  return (
    <CategorySection id="podcasts" label="Podcasts" count={items.length}>
      {groups.map(group => {
        const tracks = group.map(trackOf)
        const showId = group[0].track?.showId
        return (
          <div key={group[0].key} className="mb-3" data-testid="saved-podcast-show">
            <p className="mb-1 text-sm font-medium text-neutral-300">
              {showId != null ? <Link to={podcastShowPath(showId)} className="hover:underline">{group[0].artist}</Link> : group[0].artist}
            </p>
            <div className="-mx-2">
              {group.map((item, i) => <SongRow key={item.key} item={item} onPlay={() => playTracks(tracks, i)} />)}
            </div>
          </div>
        )
      })}
    </CategorySection>
  )
}

/**
 * Downloads saved on the server before "On this device" existed: no longer in
 * the menu, so linked here while a profile still has some
 */
function ServerDownloadsLink() {
  const { user } = useAuth()
  const { data } = useDownloads(user.canDownload && navigator.onLine !== false)
  if (!data?.length) return null
  return (
    <Link to="/downloads" data-testid="server-downloads"
      className="mt-6 flex items-center gap-3 rounded-xl bg-neutral-900 p-3 text-sm text-neutral-300 hover:bg-neutral-800">
      <span className="min-w-0 flex-1">
        <span className="block font-medium">Older downloads on the server · {data.length}</span>
        <span className="block text-xs text-neutral-400">Saved on the StaveCast server before this page existed. They only play with a connection.</span>
      </span>
      <ChevronRight size={18} className="text-neutral-500" />
    </Link>
  )
}

/** Where a saved album or playlist opens */
export const offlineListPath = (list: Pick<OfflineList, 'id'>) => `/offline/list?id=${encodeURIComponent(list.id)}`

function ListCard({ list }: { list: OfflineList }) {
  const items = useOfflineStore(s => s.items)
  const songs = useMemo(() => savedSongsOf(list, items), [list, items])
  const { saved, coming, progress } = useMemo(() => listProgress(list, items), [list, items])
  return (
    <Link to={offlineListPath(list)} data-testid="saved-list"
      className="flex items-center gap-3 rounded-xl bg-neutral-900 p-2 pr-3 hover:bg-neutral-800">
      <SavedCovers items={songs} className="h-14 w-14 shrink-0 rounded-lg" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{list.title}</span>
        <span className="block truncate text-xs text-neutral-400">
          {coming > 0
            ? `Downloading · ${saved} of ${songCount(saved + coming)}`
            : `${list.label} · ${songs.length === list.trackIds.length ? songCount(songs.length) : `${songs.length} of ${songCount(list.trackIds.length)}`}`}
        </span>
      </span>
      {coming > 0
        ? <ProgressRing progress={progress} label={`${list.title}: ${Math.round(progress * 100)}% downloaded`} />
        : <ChevronRight size={18} className="text-neutral-500" />}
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
  return <CoverImage src={url} className="h-full w-full object-cover" />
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
        <CoverImage src={cover} className="aspect-video w-28 rounded-lg bg-neutral-800 object-cover" />
        <PlayCircle size={28} className="absolute inset-0 m-auto text-white opacity-90 drop-shadow" />
      </Link>
      <Link to={`/offline/video/${encodeURIComponent(item.id)}`} className="min-w-0 flex-1">
        <p className="line-clamp-2 text-sm font-medium">{item.title}</p>
        <p className="mt-0.5 truncate text-xs text-neutral-400">
          {item.artist} · {item.quality} · {formatBytes(item.bytes)}
          {item.duration > 0 ? ` · ${formatTrackTime(item.duration)}` : ''}
        </p>
      </Link>
      <button type="button" aria-label={`Remove ${item.title} from this device`}
        onClick={() => { if (window.confirm(`Remove "${item.title}" from this device?`)) void removeSaved(item.key) }}
        className="rounded-lg p-2 text-neutral-400 hover:bg-neutral-700 hover:text-primary">
        <Trash2 size={16} />
      </button>
    </div>
  )
}

function ProgressRow({ item }: { item: OfflineItem }) {
  const cover = useCoverUrl(item)
  const failed = item.status === 'failed'
  const preparing = item.status === 'preparing'
  const server = serverProgress(item)
  // null: the server is working but hasn't said how big the video is
  const bar = preparing ? server : copyProgress(item)
  const sizes = (done: number, total: number) => `${formatBytes(done)} of ${formatBytes(total)}`
  const toDevice = item.total > 0 ? sizes(item.bytes, item.total) : formatBytes(item.bytes)
  const waiting = useOfflineStore(s => !!s.waiting[item.key])
  const status = failed
    ? item.error ?? "Couldn't download"
    : waiting ? "Can't reach StaveCast. Trying again…"
    : item.status === 'queued'
      ? 'Waiting'
      : preparing
        ? server === null
          ? `Server: getting the video${item.preparedBytes ? ` · ${formatBytes(item.preparedBytes)}` : ''}`
          : server >= 1
            ? 'Server: finishing the video'
            : `Server: ${sizes(item.preparedBytes ?? 0, item.preparedTotal ?? 0)}`
        : item.kind === 'video' ? `To this device: ${toDevice}` : toDevice
  return (
    <div className="flex items-center gap-3 rounded-xl bg-neutral-900 p-2 pr-3" data-testid="saving">
      <CoverImage src={cover} className={`${item.kind === 'video' ? 'aspect-video w-20' : 'h-11 w-11'} shrink-0 rounded bg-neutral-800 object-cover`} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm">{item.title}</p>
        <p className={`mt-0.5 flex items-start gap-1 text-xs ${failed ? 'text-red-400' : 'text-neutral-400'}`}>
          {failed ? <AlertCircle size={12} className="mt-px shrink-0" /> : item.status !== 'queued' && <Loader size={12} className="mt-px shrink-0 animate-spin" />}
          <span className={failed ? 'line-clamp-2' : 'truncate'}>{status}</span>
        </p>
        {!failed && (
          <div className="mt-1.5 h-1 rounded-full bg-neutral-700">
            <div className={`h-1 rounded-full bg-red-600 transition-all ${bar === null ? 'animate-pulse opacity-40' : ''}`}
              style={{ width: `${(bar ?? 1) * 100}%` }} />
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

/** A circle that fills as a download goes, with the percentage inside */
export function ProgressRing({ progress, label, size = 36 }: { progress: number; label: string; size?: number }) {
  const r = 15
  const around = 2 * Math.PI * r
  const percent = Math.round(Math.min(1, Math.max(0, progress)) * 100)
  return (
    <span role="progressbar" aria-label={label} aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}
      className="relative inline-flex shrink-0 items-center justify-center" style={{ width: size, height: size }}>
      <svg viewBox="0 0 36 36" className="absolute inset-0 -rotate-90">
        <circle cx="18" cy="18" r={r} fill="none" strokeWidth="3" className="stroke-neutral-700" />
        <circle cx="18" cy="18" r={r} fill="none" strokeWidth="3" strokeLinecap="round" className="stroke-red-600 transition-all"
          strokeDasharray={around} strokeDashoffset={around * (1 - percent / 100)} />
      </svg>
      <span className="text-[10px] font-semibold tabular-nums">{percent}%</span>
    </span>
  )
}

/**
 * Everything still downloading, folded into one card with one progress ring
 * (so it doesn't push the saved songs down); tap to see each one
 */
function DownloadingCard({ items, all }: { items: OfflineItem[]; all: Record<string, OfflineItem> }) {
  const { active, finished, progress } = useMemo(() => batchProgress(Object.values(all)), [all])
  const failed = items.filter(i => i.status === 'failed').length
  const songs = items.filter(i => i.kind === 'song' && i.status !== 'failed').length
  const videos = active - songs
  const what = [songs > 0 && songCount(songs), videos > 0 && `${videos} video${videos === 1 ? '' : 's'}`].filter(Boolean).join(' and ')
  return (
    <FoldableSection id="downloading" label="Downloading" testId="downloading-card" className="mb-6"
      buttonClassName="rounded-xl bg-neutral-900 p-3 hover:bg-neutral-800"
      heading={
        <span className="flex items-center gap-3">
          {active > 0
            ? <ProgressRing progress={progress} label={`Downloads ${Math.round(progress * 100)}% done`} size={44} />
            : <AlertCircle size={28} className="mx-2 text-red-400" />}
          <span className="min-w-0 flex-1">
            <span className="block text-base font-semibold">
              {active > 0 ? `Downloading ${what}` : `Couldn't download ${failed}`}
            </span>
            <span className="block text-xs text-neutral-400">
              {active > 0 ? (finished > 0 ? `${finished} done so far` : 'Starting') : 'Tap to see why and try again'}
              {active > 0 && failed > 0 && <span className="text-red-400"> · {failed} couldn't download</span>}
            </span>
            {active > 0 && (
              <span className="mt-0.5 block text-xs text-neutral-500">
                {isAppleMobile()
                  ? 'Keep StaveCast open: iPhones pause downloads when the app is closed or the screen locks.'
                  : 'Keep StaveCast open in a tab until downloads finish.'}
              </span>
            )}
          </span>
        </span>
      }>
      <div className="space-y-2">
        {items.map(item => <ProgressRow key={item.key} item={item} />)}
      </div>
    </FoldableSection>
  )
}

const SONG_QUALITIES: SongQuality[] = ['normal', 'saver']

/** Size of songs downloaded from now on */
function SongQualityChoice() {
  const quality = useOfflineStore(s => s.songQuality)
  const items = useOfflineStore(s => s.items)
  const savings = useMemo(() => qualitySavings(Object.values(items)), [items])
  return (
    <div className="mb-5 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
      <span className="text-neutral-400">Song audio quality</span>
      <div role="radiogroup" aria-label="Song audio quality" className="flex rounded-full bg-neutral-900 p-1">
        {SONG_QUALITIES.map(q => {
          const info = SONG_QUALITY_INFO[q]
          return (
            <button key={q} type="button" role="radio" aria-checked={quality === q}
              aria-label={`${info.name}, ${info.kbps} kbps, about ${info.mbPerMinute} MB a minute`}
              onClick={() => setSongQuality(q)}
              className={`rounded-full px-3 py-1 text-xs font-medium ${quality === q ? 'bg-neutral-700 text-white' : 'text-neutral-400 hover:text-white'}`}>
              {info.name} · {info.kbps} kbps
            </button>
          )
        })}
      </div>
      <span className="w-full space-y-0.5 text-xs text-neutral-500" data-testid="quality-savings">
        <span className="block">
          About {SONG_QUALITY_INFO[quality].mbPerMinute} MB a minute of music. Low takes about{' '}
          <b className="font-medium text-neutral-300">{formatBytes(savings.perSong)} less per song</b>
          {' '}({formatBytes(savings.per100)} less per 100 songs), and sounds a little duller.
        </span>
        {savings.highSongs > 0 && (
          <span className="block">
            Your {songCount(savings.highSongs)} saved at High take about {formatBytes(savings.highBytes)};
            at Low they'd take about {formatBytes(savings.lowBytes)}. Songs already saved stay as they are.
          </span>
        )}
        {savings.highSongs === 0 && <span className="block">For songs downloaded from now on.</span>}
      </span>
    </div>
  )
}

function SpaceLine({ used }: { used: number }) {
  const estimate = useOfflineStore(s => s.estimate)
  const { text, share, why } = spaceSummary(used, estimate, window.isSecureContext)
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  // Closes with a tap anywhere else (iPhones have no hover)
  useEffect(() => {
    if (!open) return
    const close = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [open])
  return (
    <div className="mb-4" ref={ref}>
      <p className="flex items-center gap-1 text-sm text-neutral-400">
        <span>{text}</span>
        <button type="button" aria-label="How much can be saved?" aria-expanded={open} onClick={() => setOpen(o => !o)}
          className={`shrink-0 rounded-full p-1.5 hover:text-white ${open ? 'text-white' : 'text-neutral-400'}`}>
          <Info size={15} />
        </button>
      </p>
      {share != null && (
        <div className="mt-1 h-1.5 max-w-sm rounded-full bg-neutral-800" aria-hidden>
          <div className="h-1.5 rounded-full bg-red-600" style={{ width: `${Math.max(1, share * 100)}%` }} />
        </div>
      )}
      {open && (
        <div role="note" data-testid="space-info"
          className="mt-2 max-w-md space-y-2 rounded-xl bg-neutral-800 p-3 text-xs leading-relaxed text-neutral-200">
          {why && <p className="font-medium text-amber-300">{why}</p>}
          <p>
            Your device, not StaveCast, sets this limit: browsers let a web app use a share of the device's
            free space, and the limit shrinks as the device fills up with other things. On iPhone it's up to
            about 60% of the phone's storage.
          </p>
          <p>
            Downloads made in the Home Screen app are the safest: Safari can clear what a website saved if it
            isn't opened for a few weeks, and iOS may remove downloads if the phone runs very low on space.
          </p>
        </div>
      )}
    </div>
  )
}

function Tips() {
  const tips: string[] = []
  if (isAppleMobile() && !isHomeScreenApp()) {
    tips.push('Tip: open StaveCast from your Home Screen and download there. Safari and the Home Screen app keep separate downloads, and Safari may clear its own after a few weeks without use.')
  }
  if (!window.isSecureContext) {
    tips.push('This address isn\'t secure (https), so the app can\'t open with no connection here. Downloads still play while the app is open.')
  }
  if (tips.length === 0) return null
  return (
    <div className="mb-4 space-y-2">
      {tips.map(t => <p key={t} className="rounded-lg bg-neutral-900 px-3 py-2 text-xs text-neutral-300">{t}</p>)}
    </div>
  )
}
