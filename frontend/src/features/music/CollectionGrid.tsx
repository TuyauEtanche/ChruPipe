/** Albums and playlists as a grid of covers */
import { Link } from 'react-router-dom'
import type { MusicCollection } from '../../types'
import { thumbnailUrl } from '../../utils/playback'

export function collectionPath(c: { url: string }): string {
  return `/music/collection?url=${encodeURIComponent(c.url)}`
}

export default function CollectionGrid({ items, showKind = true }: { items: MusicCollection[]; showKind?: boolean }) {
  return (
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4">
      {items.map(c => (
        <Link key={c.url} to={collectionPath(c)} className="group min-w-0" data-testid="music-collection">
          <img src={thumbnailUrl(c.thumbnailUrl)} alt="" loading="lazy"
            className="aspect-square w-full rounded-lg object-cover bg-neutral-800 transition-opacity group-hover:opacity-80" />
          <p className="mt-2 truncate text-sm text-primary">{c.title}</p>
          <p className="truncate text-xs text-neutral-400">
            {[showKind ? (c.kind === 'album' ? 'Album' : 'Playlist') : '', c.subtitle, c.trackCount > 0 ? `${c.trackCount} songs` : '']
              .filter(Boolean).join(' · ')}
          </p>
        </Link>
      ))}
    </div>
  )
}
