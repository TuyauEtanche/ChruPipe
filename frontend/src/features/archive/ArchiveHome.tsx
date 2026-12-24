/** The Archive's Home: what you were watching, then the newest VODs of every streamer */
import { useState } from 'react'
import { Link } from 'react-router-dom'
import VideoCard from '../../components/video/VideoCard'
import VideoGrid from '../../components/video/VideoGrid'
import { useHistory } from '../../hooks'
import { useAllVods, vodExtras } from './allVods'
import { continueWatching, historyVideo } from './history'
import { PAGE_SIZE } from './ArchiveList'
import Pager from './Pager'

const chip = 'flex min-h-11 shrink-0 items-center rounded-full px-4 text-sm font-medium md:min-h-9'

export default function ArchiveHome() {
  const { sources, vods, isLoading, isError } = useAllVods()
  const { data: history } = useHistory()
  const unfinished = continueWatching(history)
  const [page, setPage] = useState(0)
  // "Newest" means archive files: an upload that only exists on YouTube stays on its streamer's page
  const newest = vods.filter(v => !v.notOnArchive)
  const visible = newest.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)

  return (
    <div className="space-y-6 p-4 md:p-6">
      {sources && sources.length > 1 && (
        <nav aria-label="Streamers" className="flex gap-2 overflow-x-auto overscroll-x-contain">
          <Link to="/archive" aria-current="page" className={`${chip} bg-red-600 text-white`}>All</Link>
          {sources.map(source => (
            <Link key={source.id} to={`/archive/${encodeURIComponent(source.id)}`} className={`${chip} bg-neutral-800 text-neutral-400`}>
              {source.displayName}
            </Link>
          ))}
        </nav>
      )}

      {unfinished.length > 0 && (
        <section>
          <h2 className="mb-4 px-1 text-lg font-semibold">Continue watching</h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {unfinished.slice(0, 8).map(entry => <VideoCard key={entry.videoId} video={historyVideo(entry)} />)}
          </div>
        </section>
      )}

      <section>
        <h1 className="mb-4 px-1 text-lg font-semibold">Newest VODs</h1>
        {isLoading && <p className="px-1 text-neutral-400">Loading…</p>}
        {isError && <p className="px-1 text-red-400">Couldn't load all the VODs.</p>}
        {!isLoading && !isError && newest.length === 0 && <p className="px-1 text-neutral-400">No VODs yet.</p>}
        <VideoGrid videos={visible.map(v => v.video)} cardExtras={vodExtras(visible, sources)} />
        <Pager page={page} pages={Math.ceil(newest.length / PAGE_SIZE)} onPage={setPage} />
      </section>
    </div>
  )
}
