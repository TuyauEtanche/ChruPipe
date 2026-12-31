/** The side's own tab, at the top of its panel (Subscriptions, Streamers) */
import { Link, useLocation } from 'react-router-dom'
import clsx from 'clsx'
import { SIDES } from '../../mode/sides'
import type { AppMode } from '../../mode/appMode'

export default function PanelTabLink({ mode, tabId }: { mode: AppMode; tabId: string }) {
  const { pathname } = useLocation()
  const tab = SIDES.find(side => side.id === mode)?.tabs.find(t => t.id === tabId)
  if (!tab?.path) return null
  const lit = tab.lit(pathname)
  const Icon = tab.icon
  return (
    <Link to={tab.path} aria-current={lit ? 'page' : undefined}
      className={clsx('mx-2 mb-2 flex items-center gap-3 rounded-md px-2 py-2 text-sm font-medium hover:bg-neutral-800',
        lit ? 'bg-neutral-800 text-primary' : 'text-neutral-400 hover:text-primary')}>
      <Icon size={18} /> {tab.label}
    </Link>
  )
}
