/** A poster with its name under it; the name stands in for a picture that won't load */
import { useState } from 'react'
import { Link } from 'react-router-dom'

export function Poster({ url, name, className = '' }: { url?: string | null; name: string; className?: string }) {
  const [broken, setBroken] = useState(false)
  return (
    <div className={`aspect-[2/3] overflow-hidden rounded-lg bg-neutral-800 ${className}`}>
      {url && !broken
        ? <img src={url} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)}
          className="h-full w-full object-cover" />
        : <span className="flex h-full items-center justify-center p-2 text-center text-xs text-neutral-300">{name}</span>}
    </div>
  )
}

export default function PosterCard({ to, name, poster, note, progress }: {
  to: string; name: string; poster?: string | null; note?: string | null; progress?: number
}) {
  return (
    <Link to={to} className="block w-full min-w-0 rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-500">
      <Poster url={poster} name={name} />
      {progress !== undefined && (
        <span className="mt-1 block h-1 overflow-hidden rounded-full bg-neutral-700">
          <span className="block h-full bg-red-500" style={{ width: `${progress}%` }} />
        </span>
      )}
      <span className="mt-1.5 line-clamp-2 block text-sm [overflow-wrap:anywhere]">{name}</span>
      {note && <span className="block truncate text-xs text-neutral-500">{note}</span>}
    </Link>
  )
}

export const GRID = 'grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-7'
export const STRIP = 'flex gap-3 overflow-x-auto pb-2 [&>*]:w-28 [&>*]:shrink-0 sm:[&>*]:w-36'

export function PlaceholderCards({ count = 8, className = STRIP }: { count?: number; className?: string }) {
  return (
    <div className={className} aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <div key={i}>
          <div className="aspect-[2/3] animate-pulse rounded-lg bg-neutral-800" />
          <div className="mt-1.5 h-10" />
        </div>
      ))}
    </div>
  )
}
