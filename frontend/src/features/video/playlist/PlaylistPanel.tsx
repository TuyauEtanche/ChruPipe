/** The playlist being played with Play all, on the Watch page, below the usual queue: "Title · Channel · 3/25" */
import { Link } from 'react-router-dom'
import { playlistHeading, playlistWatchPath, type PlaylistContext } from './playlistContext'

export default function PlaylistPanel({ ctx, position }: { ctx: PlaylistContext; position: number }) {
  if (!ctx.videos.length) return null
  return (
    <section aria-label="Playlist" className="mb-5">
      <h3 className="mb-2 text-sm font-semibold text-neutral-300 truncate" title={playlistHeading(ctx, position)}>
        {playlistHeading(ctx, position)}
      </h3>
      <ol className="space-y-1 max-h-72 overflow-y-auto overscroll-y-contain">
        {ctx.videos.map((video, index) => (
          <li key={`${video.videoId}-${index}`}>
            <Link
              to={playlistWatchPath(video, ctx.id, index)}
              aria-current={index === position ? 'true' : undefined}
              className={`flex items-center gap-2 rounded-lg p-1 hover:bg-neutral-800/60 ${index === position ? 'bg-neutral-800' : ''}`}
            >
              <span className="w-5 shrink-0 text-center text-xs text-neutral-500">{index + 1}</span>
              {video.thumbnailUrl
                ? <img src={video.thumbnailUrl} alt="" loading="lazy" className="h-9 w-16 shrink-0 rounded object-cover" />
                : <div className="h-9 w-16 shrink-0 rounded bg-neutral-800" />}
              <span className="min-w-0">
                <span className="block truncate text-sm">{video.title || 'Video'}</span>
                {video.uploader && <span className="block truncate text-xs text-neutral-400">{video.uploader}</span>}
              </span>
            </Link>
          </li>
        ))}
      </ol>
    </section>
  )
}
