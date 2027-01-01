/** The shared queue: what plays next on whichever device is playing */
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ListX, X } from 'lucide-react'
import { useQueue, useQueueActions } from './queue'
import { watchPath } from '../../../utils/playback'
import type { ConnectVideo } from '../../../connect/types'

const rowClass = 'flex min-w-0 flex-1 items-center gap-2 p-1 text-left'

function Row({ video, onPick, children }: { video: ConnectVideo; onPick?: (video: ConnectVideo) => void; children: ReactNode }) {
  return onPick
    ? <button type="button" onClick={() => onPick(video)} className={rowClass}>{children}</button>
    : <Link to={watchPath({ id: video.videoId, url: video.url || undefined })} className={rowClass}>{children}</Link>
}

/** [onPick] takes a tap on a video instead of opening its page (the remote: it plays on the other device) */
export default function QueuePanel({ compact = false, onPick }: { compact?: boolean; onPick?: (video: ConnectVideo) => void }) {
  const { data: queue = [] } = useQueue()
  const { remove, clear } = useQueueActions()
  if (queue.length === 0) return null

  return (
    <section aria-label="Queue" className={compact ? '' : 'mb-5'}>
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-sm font-semibold uppercase tracking-wide text-neutral-400">Queue · {queue.length}</h3>
        <button onClick={() => clear.mutate()} className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-neutral-400 hover:bg-neutral-800">
          <ListX size={14} /> Clear
        </button>
      </div>
      <ol className={`space-y-1 ${compact ? 'max-h-44 overflow-y-auto overscroll-y-contain' : ''}`}>
        {queue.map((item, index) => (
          <li key={item.id} className="flex items-center gap-2 rounded-lg hover:bg-neutral-800/60 pr-1">
            <Row video={item.video} onPick={onPick}>
              <span className="w-4 shrink-0 text-center text-xs text-neutral-500">{index + 1}</span>
              {item.video.thumbnailUrl
                ? <img src={item.video.thumbnailUrl} alt="" className="h-9 w-16 shrink-0 rounded object-cover" />
                : <div className="h-9 w-16 shrink-0 rounded bg-neutral-800" />}
              <span className="min-w-0">
                <span className="block truncate text-sm">{item.video.title || 'Video'}</span>
                {item.video.uploader && <span className="block truncate text-xs text-neutral-400">{item.video.uploader}</span>}
              </span>
            </Row>
            <button onClick={() => remove.mutate(item.id)} aria-label={`Remove ${item.video.title} from queue`}
              className="shrink-0 rounded-full p-1.5 text-neutral-500 hover:bg-neutral-700 hover:text-neutral-200">
              <X size={14} />
            </button>
          </li>
        ))}
      </ol>
    </section>
  )
}
