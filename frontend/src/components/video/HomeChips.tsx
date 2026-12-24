/**
 * The row of chips on Home: how recent, and (phones, which have no Popular in
 * a menu) Popular. Popular shows the same row with itself selected.
 */
import { useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { RECENCY_LABELS, RECENCY_ORDER, type Recency } from '../../pages/homeRecency'
import { chipClass } from '../ui/chip'

export default function HomeChips({ selected, onPick, className = '' }: {
  selected: Recency | 'popular'
  onPick: (recency: Recency) => void
  className?: string
}) {
  // Popular is the last chip and can start off screen on a phone: bring it into sight
  const row = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (selected === 'popular' && row.current) row.current.scrollLeft = row.current.scrollWidth
  }, [selected])
  return (
    <div ref={row} className={`flex gap-2 overflow-x-auto overscroll-x-contain ${className}`} role="group" aria-label="Show videos from">
      {RECENCY_ORDER.map(id => (
        <button key={id} type="button" onClick={() => onPick(id)} aria-pressed={selected === id} className={chipClass(selected === id)}>
          {RECENCY_LABELS[id]}
        </button>
      ))}
      <Link to="/popular" aria-current={selected === 'popular' ? 'page' : undefined} className={`md:hidden ${chipClass(selected === 'popular')}`}>
        Popular
      </Link>
    </div>
  )
}
