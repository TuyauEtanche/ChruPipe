/**
 * VideoCard.tsx
 *
 * A single video/track card shown in grids and lists.
 * Displays thumbnail, title, uploader, duration, view count, and upload date.
 * Shows a service badge for non-YouTube content.
 *
 * Clicking navigates to the Watch page, passing the full content URL
 * so the backend can auto-detect the service.
 */

import { Link, useNavigate } from 'react-router-dom'
import { Ban } from 'lucide-react'
import { ServiceBadge } from '../common'
import { watchPath, thumbnailUrl } from '../../utils/playback'
import { formatRelativeTime, formatFullDate } from '../../utils/time'
import type { VideoModel } from '../../types'
import WatchedButton, { WatchProgressBar } from './WatchedButton'
import QueueButton from './QueueButton'

/** Format seconds as M:SS or H:MM:SS */
function formatDuration(seconds: number): string {
  if (seconds < 0) return 'LIVE'
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = seconds % 60
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  return `${m}:${String(s).padStart(2, '0')}`
}

/** Format large view counts compactly */
function formatViews(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M views`
  if (count >= 1_000)     return `${(count / 1_000).toFixed(0)}K views`
  return `${count} views`
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}T/

/**
 * Upload date for display. Some sources (e.g. channel RSS feeds used by the
 * Feed) give a raw ISO timestamp; turn that into "3 days ago" and keep the
 * full date for the tooltip. Already-readable text ("2 weeks ago") is kept.
 */
function formatUploadDate(video: VideoModel): { label: string; title?: string } {
  const raw = video.uploadDate
  if (!ISO_DATE.test(raw)) return { label: raw }
  const date = new Date(video.uploadDateTimestamp ?? raw)
  if (isNaN(date.getTime())) return { label: raw }

  return { label: formatRelativeTime(date), title: formatFullDate(date) }
}

interface VideoCardProps {
  video: VideoModel
  /** Archive VODs: the stream's original title, shown under the title when different */
  originalTitle?: string | null
  /** Archive VODs: the streamer's picture, for the placeholder when there is no thumbnail */
  avatarUrl?: string
  /** Archive: an upload with no archive file; the card opens YouTube and says so */
  notOnArchive?: boolean
  /** Archive: files stitched into this card (restarts and parts); shown as "N parts" when above 1 */
  parts?: number
  /** When set, the card gets a "Don't show this channel" button (Popular tab) */
  onHideChannel?: (video: VideoModel) => void
}

export default function VideoCard({ video, originalTitle, avatarUrl, notOnArchive, parts, onHideChannel }: VideoCardProps) {
  const navigate = useNavigate()

  /**
   * Navigate to the watch page.
   * We encode the full URL so the backend can auto-detect the service.
   * For YouTube this is a short ID; for others it's the full URL.
   */
  const handleClick = () => navigate(watchPath(video))
  const uploaded = formatUploadDate(video)
  const isArchive = video.service === 'archive'

  return (
    // Fills its grid cell (h-full, flex column) so the stats row can sit at the
    // bottom of every card in a row, whatever the title length.
    <div onClick={handleClick} className="card group cursor-pointer h-full flex flex-col">

      {/* Thumbnail */}
      <div className="relative aspect-video bg-neutral-800">
        {isArchive && !video.thumbnailUrl ? (
          // Archive files have no thumbnail: the streamer's picture and the date
          <div className="w-full h-full flex flex-col items-center justify-center gap-1.5 bg-neutral-800 text-neutral-400">
            {avatarUrl ? (
              <img src={thumbnailUrl(avatarUrl)} alt="" className="w-12 h-12 rounded-full object-cover"
                referrerPolicy="no-referrer" onError={e => { e.currentTarget.style.visibility = 'hidden' }} />
            ) : (
              <span className="w-12 h-12 rounded-full bg-neutral-700 text-neutral-200 flex items-center justify-center text-xl font-semibold">
                {video.uploader.trim().charAt(0).toUpperCase() || '?'}
              </span>
            )}
            <span className="text-xs font-mono">{video.uploadDate}</span>
          </div>
        ) : (
        <img
          src={thumbnailUrl(video.thumbnailUrl)}
          alt={video.title}
          className="w-full h-full object-cover"
          loading="lazy"
          onError={e => {
            const image = e.currentTarget
            image.onerror = null
            image.src = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 9"%3E%3Crect width="16" height="9" fill="%23262626"/%3E%3Cpath d="M5 3.5h6v2H5z" fill="%23525252"/%3E%3C/svg%3E'
          }}
        />
        )}

        {/* Duration badge — bottom right. Hidden for live streams (they get the
            LIVE badge) and when the length isn't known (e.g. feed videos whose
            duration hasn't been looked up yet). */}
        {!video.isLive && (video.duration > 0 || video.isShort) && (
          <span className="absolute bottom-1.5 right-1.5 bg-black/80 text-white
                           text-xs px-1.5 py-0.5 rounded font-mono">
            {video.duration > 0 ? formatDuration(video.duration) : 'Short'}
          </span>
        )}

        {/* LIVE badge */}
        {video.isLive && (
          <span className="absolute top-1.5 left-1.5 bg-red-600 text-white
                           text-xs px-1.5 py-0.5 rounded font-bold">
            LIVE
          </span>
        )}

        <WatchProgressBar videoId={video.id} duration={video.duration} />

        {parts !== undefined && parts > 1 && (
          <span className="absolute bottom-1.5 left-1.5 bg-black/80 text-white text-xs px-1.5 py-0.5 rounded">
            {parts} parts
          </span>
        )}

        {notOnArchive && (
          <span className="absolute top-1.5 left-1.5 bg-amber-600 text-white text-xs px-1.5 py-0.5 rounded font-semibold">
            Not on archive
          </span>
        )}

        {/* Service badge — top right (hidden for YouTube) */}
        <div className="absolute top-1.5 right-1.5">
          <ServiceBadge service={video.service} />
        </div>
      </div>

      {/* Info */}
      <div className="p-3 flex flex-1 flex-col min-w-0">
        {/* Always two lines tall (min-h) so channel names line up across a
            row; longer titles end with "…", and words longer than the card
            (e.g. a title with no spaces) wrap instead of overflowing. */}
        <h3 className="text-sm font-medium line-clamp-2 min-h-[2.75em] break-words [overflow-wrap:anywhere]
                       text-primary group-hover:text-red-400 transition-colors leading-snug mb-1"
            title={video.title}>
          {video.title}
        </h3>
        {originalTitle && originalTitle !== video.title && (
          <p className="text-xs text-neutral-500 line-clamp-1 mb-0.5" title={originalTitle}>{originalTitle}</p>
        )}
        {video.uploaderUrl && !isArchive ? (
          <Link
            to={`/channel?url=${encodeURIComponent(video.uploaderUrl)}`}
            onClick={e => e.stopPropagation()}
            title={`Open ${video.uploader}`}
            className="self-start max-w-full text-xs text-neutral-400 truncate hover:text-primary hover:underline focus-visible:text-primary focus-visible:underline"
          >
            {video.uploader}
          </Link>
        ) : (
          <p className="text-xs text-neutral-400 truncate">{video.uploader}</p>
        )}

        {/* Stats + eye button, pinned to the bottom of the card */}
        <div className="mt-auto flex items-center gap-2 pt-1">
          <p className="flex-1 min-w-0 truncate text-xs text-neutral-500">
            {video.viewCount > 0 && formatViews(video.viewCount)}
            {video.viewCount > 0 && video.uploadDate && <span className="mx-1.5">·</span>}
            {video.uploadDate && <span title={uploaded.title}>{uploaded.label}</span>}
          </p>
          <span className="flex shrink-0 -my-1 -mr-1.5">
            {!isArchive && <QueueButton video={video} />}
            <WatchedButton video={video} />
            {onHideChannel && video.uploaderUrl && (
              <button
                type="button"
                title="Don't show this channel"
                aria-label={`Don't show ${video.uploader} in Popular`}
                onClick={e => {
                  e.preventDefault()
                  e.stopPropagation()
                  onHideChannel(video)
                }}
                className="p-1.5 rounded-lg transition-colors hover:bg-neutral-700 text-neutral-500 hover:text-primary"
              >
                <Ban size={15} />
              </button>
            )}
          </span>
        </div>
      </div>
    </div>
  )
}
