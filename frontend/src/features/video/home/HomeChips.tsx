/**
 * The row of chips on Home: everything, and Popular. Popular shows the same row
 * with itself selected.
 */
import { Link } from 'react-router-dom'
import { chipClass } from '../../../components/ui/chip'

export default function HomeChips({ selected, className = '' }: {
  selected: 'all' | 'popular'
  className?: string
}) {
  return (
    <div className={`flex gap-2 overflow-x-auto overscroll-x-contain ${className}`} role="group" aria-label="Show videos from">
      <Link to="/" aria-current={selected === 'all' ? 'page' : undefined} className={chipClass(selected === 'all')}>
        All
      </Link>
      <Link to="/popular" aria-current={selected === 'popular' ? 'page' : undefined} className={chipClass(selected === 'popular')}>
        Popular
      </Link>
    </div>
  )
}
