/**
 * ArchiveList.tsx: one streamer's VODs: year chips, search, "Latest", and a
 * paged grid (48 per page). All VODs come in one request; filtering is here.
 */
import { useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import clsx from 'clsx'
import { useArchiveSources, useArchiveVods } from './hooks'
import VideoGrid from '../../components/video/VideoGrid'
import { watchPath } from '../../utils/playback'
import type { ArchiveVodModel } from './types'

export const PAGE_SIZE = 48

export function filterVods(vods: ArchiveVodModel[], year: string | null, query: string): ArchiveVodModel[] {
  const q = query.trim().toLowerCase()
  return vods.filter(v =>
    (!year || v.video.uploadDate.startsWith(`${year}-`)) &&
    (!q || v.video.title.toLowerCase().includes(q) || (v.originalTitle ?? '').toLowerCase().includes(q)))
}

export function latestArchiveVod(vods: ArchiveVodModel[]): ArchiveVodModel | undefined {
  return vods.find(v => !v.notOnArchive)
}

export default function ArchiveList() {
  const { source = '' } = useParams()
  const navigate = useNavigate()
  const { data: sources } = useArchiveSources()
  const { data: vods, isLoading, isError } = useArchiveVods(source)
  const streamer = sources?.find(s => s.id === source)
  const [year, setYear] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)

  const years = useMemo(
    () => [...new Set((vods ?? []).map(v => v.video.uploadDate.slice(0, 4)).filter(Boolean))].sort().reverse(),
    [vods],
  )
  const filtered = useMemo(() => filterVods(vods ?? [], year, query), [vods, year, query])
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const visible = filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
  const extras = useMemo(() => {
    const byId = new Map((vods ?? []).map(v => [v.video.id, v]))
    return (video: { id: string }) => ({
      originalTitle: byId.get(video.id)?.originalTitle, avatarUrl: streamer?.avatarUrl, notOnArchive: byId.get(video.id)?.notOnArchive,
      parts: byId.get(video.id)?.parts,
    })
  }, [vods, streamer?.avatarUrl])

  // "Latest" is the newest archive file, never a YouTube-only upload
  const latest = latestArchiveVod(vods ?? [])
  const choose = (next: string | null) => { setYear(next); setPage(0) }

  return (
    <div className="p-4 md:p-6 space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-bold mr-auto">{streamer?.displayName ?? source}</h1>
        <input
          type="search" value={query} onChange={e => { setQuery(e.target.value); setPage(0) }}
          placeholder="Search VODs" aria-label="Search VODs"
          className="rounded-lg bg-neutral-800 px-3 py-2 text-sm outline-none focus:ring-1 focus:ring-red-600 w-full sm:w-64"
        />
        {latest && (
          <button type="button" onClick={() => navigate(watchPath({ ...latest.video, service: latest.video.service }))}
            className="rounded-lg bg-red-600 px-3 py-2 text-sm font-semibold text-white hover:bg-red-500">
            Latest
          </button>
        )}
      </div>

      <div className="flex flex-wrap gap-2" role="group" aria-label="Year">
        {[null, ...years].map(y => (
          <button key={y ?? 'all'} type="button" onClick={() => choose(y)} aria-pressed={year === y}
            className={clsx('rounded-full px-3 py-1 text-sm font-medium transition-colors',
              year === y ? 'bg-red-600 text-white' : 'bg-neutral-800 text-neutral-300 hover:bg-neutral-700')}>
            {y ?? 'All'}
          </button>
        ))}
      </div>

      {isLoading && <p className="text-neutral-400">Loading…</p>}
      {isError && <p className="text-red-400">Couldn't load the VODs.</p>}
      {vods && filtered.length === 0 && <p className="text-neutral-400">No VODs found.</p>}
      <VideoGrid videos={visible.map(v => v.video)} cardExtras={extras} />

      {pages > 1 && (
        <div className="flex items-center justify-center gap-3 pt-2">
          <button type="button" disabled={page === 0} onClick={() => setPage(page - 1)}
            className="rounded-lg bg-neutral-800 px-3 py-1.5 text-sm disabled:opacity-40">Previous</button>
          <span className="text-sm text-neutral-400">Page {page + 1} of {pages}</span>
          <button type="button" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}
            className="rounded-lg bg-neutral-800 px-3 py-1.5 text-sm disabled:opacity-40">Next</button>
        </div>
      )}
    </div>
  )
}
