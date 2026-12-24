/**
 * ArchivePicker.tsx: the Archive home. One card per streamer, and a
 * "Continue watching" row of unfinished VODs across all of them.
 */
import { Link } from 'react-router-dom'
import { useHistory } from '../../hooks'
import { useArchiveSources } from './hooks'
import VideoCard from '../../components/video/VideoCard'
import { isWatched } from '../../utils/watched'
import { thumbnailUrl } from '../../utils/playback'
import type { HistoryModel, VideoModel } from '../../types'

/** Unfinished archive VODs from History (archive ids are "<source>:<key>"), most recent first */
export function continueWatching(history: HistoryModel[] | undefined): HistoryModel[] {
  return (history ?? [])
    .filter(h => h.service === 'archive' && h.videoId.includes(':') && !isWatched(h, h.duration))
    .sort((a, b) => b.watchedAt.localeCompare(a.watchedAt))
}

function asVideo(entry: HistoryModel): VideoModel {
  return {
    id: entry.videoId, title: entry.title, uploader: entry.uploader, uploaderUrl: '',
    duration: entry.duration, viewCount: 0, uploadDate: '', thumbnailUrl: entry.thumbnailUrl,
    isLive: false, url: '', service: 'archive',
  }
}

export default function ArchivePicker() {
  const { data: sources, isLoading } = useArchiveSources()
  const { data: history } = useHistory()
  const unfinished = continueWatching(history)

  return (
    <div className="p-4 md:p-6 space-y-8">
      <section>
        <h1 className="text-lg font-semibold mb-4 px-1">Streamers</h1>
        {isLoading && <p className="text-neutral-400 px-1">Loading…</p>}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {sources?.map(source => (
            <Link key={source.id} to={`/archive/${encodeURIComponent(source.id)}`}
              className="card flex items-center gap-4 p-4 hover:bg-neutral-800 transition-colors">
              {source.avatarUrl ? (
                <img src={thumbnailUrl(source.avatarUrl)} alt="" className="w-16 h-16 rounded-full object-cover bg-neutral-800"
                  referrerPolicy="no-referrer" onError={e => { e.currentTarget.style.visibility = 'hidden' }} />
              ) : (
                <span className="w-16 h-16 shrink-0 rounded-full bg-neutral-700 text-neutral-200 flex items-center justify-center text-2xl font-semibold">
                  {source.displayName.trim().charAt(0).toUpperCase() || '?'}
                </span>
              )}
              <div className="min-w-0">
                <p className="text-base font-semibold truncate">{source.displayName}</p>
                <p className="text-xs text-neutral-400 mt-0.5">
                  {source.vodCount} VODs{source.latestDate ? ` · latest ${source.latestDate}` : ''}
                </p>
              </div>
            </Link>
          ))}
        </div>
      </section>

      {unfinished.length > 0 && (
        <section>
          <h2 className="text-lg font-semibold mb-4 px-1">Continue watching</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {unfinished.slice(0, 8).map(entry => (
              <VideoCard key={entry.videoId} video={asVideo(entry)} />
            ))}
          </div>
        </section>
      )}
    </div>
  )
}
