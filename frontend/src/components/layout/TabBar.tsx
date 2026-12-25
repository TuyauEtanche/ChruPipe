/**
 * The bar at the bottom of phones, under the mini player: the tabs of the side
 * you are on (mode/sides.ts). Computers keep the menu on the left.
 */
import { useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import clsx from 'clsx'
import { useModeStore } from '../../mode/appMode'
import { SIDES, type Tab } from '../../mode/sides'
import CreateSheet from '../../features/music/CreateSheet'

const tabClass = (active: boolean) => clsx(
  'flex min-h-11 flex-col items-center gap-1 pt-2 pb-1.5 text-[11px] font-medium transition-colors',
  active ? 'text-primary' : 'text-neutral-400 hover:text-primary',
)

export function TabBarView({ label, tabs, pathname, onCreate }: {
  label: string
  tabs: Tab[]
  pathname: string
  onCreate: () => void
}) {
  return (
    <nav aria-label={`${label} tabs`}
      className="grid shrink-0 auto-cols-fr grid-flow-col bg-neutral-950 pb-[env(safe-area-inset-bottom)] md:hidden">
      {tabs.map(tab => {
        const { id, label, icon: Icon } = tab
        const active = !!tab.lit?.(pathname)
        const content = (
          <>
            <Icon size={24} strokeWidth={active ? 2.5 : 1.75} aria-hidden="true" />
            <span>{label}</span>
          </>
        )
        if (tab.action) return <button key={id} type="button" onClick={onCreate} className={tabClass(false)}>{content}</button>
        return (
          <Link key={id} to={tab.path} aria-current={active ? 'page' : undefined} className={tabClass(active)}
            onClick={e => {
              // Already on the tab's own page: back to the top
              if (pathname !== tab.path) return
              e.preventDefault()
              document.querySelector('main')?.scrollTo({ top: 0, behavior: 'smooth' })
            }}>
            {content}
          </Link>
        )
      })}
    </nav>
  )
}

export default function TabBar() {
  const mode = useModeStore(s => s.mode)
  const { pathname } = useLocation()
  const [creating, setCreating] = useState(false)
  const side = SIDES.find(s => s.id === mode)
  if (!side?.tabs.length) return null
  return (
    <>
      <TabBarView label={side.label} tabs={side.tabs} pathname={pathname} onCreate={() => setCreating(true)} />
      {creating && <CreateSheet onClose={() => setCreating(false)} />}
    </>
  )
}
