import type { VideoModel } from '../../types'
import VideoCard from './VideoCard'
import { isVisible } from '../../utils/visibleVideos'
import { useAppStore } from '../../store/useAppStore'

/** Removes the kinds of video switched off in Settings (Shorts, members-only) from a list. */
export function useVisibleVideos(videos: VideoModel[] | undefined): VideoModel[] {
  const hideShorts = useAppStore(s => s.hideShorts)
  const hideMembersOnly = useAppStore(s => s.hideMembersOnly)
  if (!videos) return []
  return videos.filter(v => isVisible(v, { hideShorts, hideMembersOnly }))
}

interface VideoGridProps {
  videos: VideoModel[]
  title?: string
  /** Adds "Don't show this channel" to each card's menu */
  onHideChannel?: (video: VideoModel) => void
  /** A screen that suggests videos; filter the list with useSuggestedVideos */
  suggestion?: boolean
  /** Extra card details for items that have them (archive VODs) */
  cardExtras?: (video: VideoModel) => { originalTitle?: string | null; avatarUrl?: string; notOnArchive?: boolean; parts?: number }
}

export default function VideoGrid({ videos, title, onHideChannel, suggestion, cardExtras }: VideoGridProps) {
  const visible = useVisibleVideos(videos)
  return (
    <div>
      {title && (
        <h2 className="text-lg font-semibold mb-4 px-1">{title}</h2>
      )}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3
                      xl:grid-cols-4 gap-4">
        {visible.map((video, idx) => (
          <VideoCard key={`${video.id}-${idx}`} video={video} onHideChannel={onHideChannel} suggestion={suggestion} {...cardExtras?.(video)} />
        ))}
      </div>
    </div>
  )
}

/** Placeholder cards with the same grid and card shape as VideoGrid, shown while a list loads. */
export function VideoGridSkeleton({ count = 12, label = 'Loading videos' }: { count?: number; label?: string }) {
  return (
    <div role="status" aria-label={label} aria-busy="true"
         className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="card animate-pulse motion-reduce:animate-none h-full flex flex-col">
          <div className="aspect-video bg-neutral-800" />
          <div className="p-3 space-y-2">
            <div className="h-3.5 w-11/12 rounded bg-neutral-800" />
            <div className="h-3.5 w-2/3 rounded bg-neutral-800" />
            <div className="h-3 w-1/3 rounded bg-neutral-800/70" />
          </div>
        </div>
      ))}
    </div>
  )
}
