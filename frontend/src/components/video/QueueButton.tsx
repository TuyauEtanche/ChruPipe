/** "Add to queue" button on video cards */
import { ListPlus, ListChecks } from 'lucide-react'
import clsx from 'clsx'
import type { VideoModel } from '../../types'
import { toConnectVideo, useQueue, useQueueActions } from '../../connect/queue'

export default function QueueButton({ video, className }: { video: VideoModel; className?: string }) {
  const { data: queue } = useQueue()
  const { add, remove } = useQueueActions()
  const queued = queue?.find(item => item.video.videoId === video.id)
  if (video.duration < 0) return null // live streams can't be queued

  const label = queued ? 'Remove from queue' : 'Add to queue'
  return (
    <button
      type="button"
      title={label}
      aria-label={`${label}: ${video.title}`}
      aria-pressed={Boolean(queued)}
      onClick={e => {
        e.preventDefault()
        e.stopPropagation()
        if (queued) remove.mutate(queued.id)
        else add.mutate({ video: toConnectVideo(video) })
      }}
      className={clsx(
        'p-1.5 rounded-lg transition-colors hover:bg-neutral-700',
        queued ? 'text-red-400' : 'text-neutral-500 hover:text-primary',
        (add.isPending || remove.isPending) && 'opacity-50',
        className,
      )}
    >
      {queued ? <ListChecks size={16} /> : <ListPlus size={16} />}
    </button>
  )
}
