/** A category that folds to its heading; what was left open is remembered on this device */
import { useState, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'

const storageKey = (id: string) => `chrupipe.section.${id}`

function wasOpen(id: string): boolean {
  try { return localStorage.getItem(storageKey(id)) === 'open' } catch { return false }
}

interface Props {
  /** Names what's remembered; one per category */
  id: string
  /** The category's name, for screen readers */
  label: string
  /** What the fold button shows */
  heading: ReactNode
  /** Makes it a real heading, kept on one line (the actions move below if they don't fit) */
  isHeading?: boolean
  /** Buttons beside the heading, usable while folded */
  actions?: ReactNode
  /** Styles for the heading button, for a heading that's a card */
  buttonClassName?: string
  testId?: string
  className?: string
  children: ReactNode
}

export default function FoldableSection({
  id, label, heading, isHeading, actions, buttonClassName = 'rounded-lg py-1', testId, className = 'mb-4', children,
}: Props) {
  const [open, setOpen] = useState(() => wasOpen(id))
  const toggle = () => {
    const next = !open
    setOpen(next)
    try { localStorage.setItem(storageKey(id), next ? 'open' : 'folded') } catch { /* private mode */ }
  }
  const button = (
    <button type="button" onClick={toggle} aria-expanded={open} data-testid={testId}
      className={`flex min-h-11 w-full items-center gap-3 text-left ${buttonClassName}`}>
      <span className={isHeading ? 'flex-1 whitespace-nowrap' : 'min-w-0 flex-1'}>{heading}</span>
      <ChevronDown size={18} className={`shrink-0 text-neutral-500 transition-transform ${open ? 'rotate-180' : ''}`} />
    </button>
  )
  return (
    <section className={className} aria-label={label}>
      <div className="flex flex-wrap items-center gap-3">
        {isHeading
          ? <h2 className="flex-auto text-lg font-semibold text-neutral-200">{button}</h2>
          : <div className="min-w-0 flex-1">{button}</div>}
        {actions && <div className="flex gap-3">{actions}</div>}
      </div>
      {open && <div className="mt-2">{children}</div>}
    </section>
  )
}
