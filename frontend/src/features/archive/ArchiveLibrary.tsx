/** The Archive's Library: unfinished VODs first, then the watched ones */
import VideoCard from '../../components/video/VideoCard'
import { LoadingSpinner, EmptyState } from '../../components/common'
import { useHistory } from '../../hooks'
import { continueWatching, historyVideo, watchedVods } from './history'
import type { HistoryModel } from '../../types'

function Section({ title, entries }: { title: string; entries: HistoryModel[] }) {
  if (entries.length === 0) return null
  return (
    <section>
      <h2 className="mb-4 px-1 text-lg font-semibold">{title}</h2>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {entries.map(entry => <VideoCard key={entry.videoId} video={historyVideo(entry)} />)}
      </div>
    </section>
  )
}

export default function ArchiveLibrary() {
  const { data: history, isLoading } = useHistory()
  if (isLoading) return <LoadingSpinner />
  const unfinished = continueWatching(history)
  const watched = watchedVods(history)
  return (
    <div className="space-y-8 p-4 md:p-6">
      <h1 className="text-xl font-bold">Library</h1>
      {unfinished.length + watched.length === 0 && (
        <EmptyState icon="🕐" title="Nothing here yet" subtitle="VODs you watch will appear here." />
      )}
      <Section title="Unfinished" entries={unfinished} />
      <Section title="Watched" entries={watched} />
    </div>
  )
}
