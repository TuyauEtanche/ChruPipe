import { Link } from 'react-router-dom'
import type { ChannelPlaylistItem } from '../../types'

/** Where a creator playlist opens (the playlist page comes in the next release) */
export const youtubePlaylistPath = (id: string) => `/youtube-playlist/${encodeURIComponent(id)}`

export function ChannelPlaylistCard({ playlist }: { playlist: ChannelPlaylistItem }) {
  return (
    <Link to={youtubePlaylistPath(playlist.id)} className="block group">
      <div className="relative aspect-video rounded-lg overflow-hidden bg-neutral-800">
        {playlist.thumbnailUrl && (
          <img src={playlist.thumbnailUrl} alt="" loading="lazy" className="w-full h-full object-cover" />
        )}
        {playlist.videoCount >= 0 && (
          <span className="absolute bottom-0 right-0 m-1 px-1.5 py-0.5 rounded bg-black/80 text-xs">
            {playlist.videoCount} {playlist.videoCount === 1 ? 'video' : 'videos'}
          </span>
        )}
      </div>
      <p className="mt-2 text-sm font-medium line-clamp-2 min-h-[2.5rem] group-hover:underline">{playlist.title}</p>
    </Link>
  )
}

export default function ChannelPlaylistGrid({ playlists }: { playlists: ChannelPlaylistItem[] }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
      {playlists.map(p => <ChannelPlaylistCard key={p.id} playlist={p} />)}
    </div>
  )
}
