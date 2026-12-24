/** The ⋮ on a video card. It never opens the video. */
import type { MouseEvent } from 'react'
import { MoreVertical } from 'lucide-react'
import type { VideoModel } from '../types'
import { openVideoMenu } from './videoMenuStore'

export default function VideoMenuButton({ video, onHideChannel }: { video: VideoModel; onHideChannel?: (video: VideoModel) => void }) {
  const open = (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault()
    event.stopPropagation()
    openVideoMenu(video, { onHideChannel, opener: event.currentTarget })
  }
  return (
    <button
      type="button"
      onClick={open}
      title="More"
      aria-label={`More for ${video.title}`}
      aria-haspopup="dialog"
      className="p-2 rounded-lg transition-colors text-neutral-400 hover:bg-neutral-700 hover:text-primary"
    >
      <MoreVertical size={16} />
    </button>
  )
}
