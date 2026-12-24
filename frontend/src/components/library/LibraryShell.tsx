/** Computers: the frame of the library panel on the left, the same on every side */
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import clsx from 'clsx'

export default function LibraryShell({ label, title, to, action, controls, width, children }: {
  /** The panel's name for screen readers */
  label: string
  title: string
  /** Where the heading goes */
  to: string
  action?: ReactNode
  /** Between the heading and the list */
  controls?: ReactNode
  width: string
  children: ReactNode
}) {
  return (
    <aside aria-label={label}
      className={clsx('hidden shrink-0 flex-col overflow-hidden rounded-lg bg-neutral-900 md:flex', width)}>
      <div className="flex items-center justify-between px-4 pb-2 pt-4">
        <Link to={to} className="font-bold hover:underline">{title}</Link>
        {action}
      </div>
      {controls}
      <nav className="flex-1 overflow-y-auto overscroll-y-contain px-2 pb-2">
        {children}
      </nav>
    </aside>
  )
}

/** Videos and Archive: narrower than Music's, so a video loses little room */
export const PANEL_WIDTH = 'w-56 2xl:w-72'
