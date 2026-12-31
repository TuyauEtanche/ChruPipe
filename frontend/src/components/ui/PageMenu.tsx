/** A page's ⋮: a button that opens a sheet of actions */
import { useState, type ReactNode } from 'react'
import { MoreVertical, type LucideIcon } from 'lucide-react'
import clsx from 'clsx'
import BottomSheet from './BottomSheet'

export interface PageAction {
  label: string
  icon: LucideIcon
  run: () => void
  danger?: boolean
}

export default function PageMenu({ label = 'More', actions, children }: {
  label?: string
  actions: PageAction[]
  /** Extra controls under the rows (Channels' tick box) */
  children?: ReactNode
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" aria-label={label} aria-haspopup="dialog" onClick={() => setOpen(true)}
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-neutral-200 hover:bg-neutral-800 hover:text-primary">
        <MoreVertical size={22} />
      </button>
      {open && (
        <BottomSheet onClose={() => setOpen(false)} label={label} zClass="z-[110]"
          className="w-full rounded-t-2xl bg-neutral-900 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl sm:max-w-sm sm:rounded-2xl">
          {close => (
            <>
              {actions.map(({ label: text, icon: Icon, run, danger }) => (
                // The action first, while the tap still counts as one (file pickers need that)
                <button key={text} type="button" onClick={() => { run(); close() }}
                  className={clsx('flex min-h-11 w-full items-center gap-3 rounded-lg px-2 py-3 text-left hover:bg-neutral-800',
                    danger ? 'text-red-400' : 'text-primary')}>
                  <Icon size={18} /> {text}
                </button>
              ))}
              {children}
            </>
          )}
        </BottomSheet>
      )}
    </>
  )
}
