/** Under a search: the same words on another side that has a search */
import { Fragment } from 'react'
import { Link } from 'react-router-dom'
import type { AppMode } from '../../mode/appMode'
import { useSides } from '../../mode/useSides'

export default function OtherSideSearch({ current, query, className = '' }: { current: AppMode; query: string; className?: string }) {
  const others = useSides().filter(side => side.id !== current && side.search)
  if (!query || others.length === 0) return null
  return (
    <p className={`text-sm text-neutral-400 ${className}`}>
      {others.map(side => (
        <Fragment key={side.id}>
          <Link to={side.search!(query)} className="inline-flex min-h-11 items-center pr-4 underline hover:text-primary md:min-h-0">
            Same search in {side.label}
          </Link>
        </Fragment>
      ))}
    </p>
  )
}
