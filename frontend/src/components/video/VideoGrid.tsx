import type { VideoModel } from '../../types'
import VideoCard from './VideoCard'
import { useAppStore } from '../../store/useAppStore'

/** Removes YouTube Shorts from a list when the "Hide Shorts" setting is on. */
export function useWithoutShorts(videos: VideoModel[] | undefined): VideoModel[] {
  const hideShorts = useAppStore(s => s.hideShorts)
  if (!videos) return []
  return hideShorts ? videos.filter(v => !v.isShort) : videos
}

interface VideoGridProps {
  videos: VideoModel[]
  title?: string
  /** Adds a "Don't show this channel" button to each card */
  onHideChannel?: (video: VideoModel) => void
  /** Extra card details for items that have them (archive VODs) */
  cardExtras?: (video: VideoModel) => { originalTitle?: string | null; avatarUrl?: string }
}

export default function VideoGrid({ videos, title, onHideChannel, cardExtras }: VideoGridProps) {
  const visible = useWithoutShorts(videos)
  return (
    <div>
      {title && (
        <h2 className="text-lg font-semibold mb-4 px-1">{title}</h2>
      )}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3
                      xl:grid-cols-4 gap-4">
        {visible.map((video, idx) => (
          <VideoCard key={`${video.id}-${idx}`} video={video} onHideChannel={onHideChannel} {...cardExtras?.(video)} />
        ))}
      </div>
    </div>
  )
}
