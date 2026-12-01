/**
 * ChruPipe Music on phones: tabs at the bottom of the screen, under the mini
 * player. Computers keep the menu on the left.
 */
import { useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Home, Library, Plus, Search, type LucideIcon } from 'lucide-react'
import clsx from 'clsx'
import { useModeStore } from '../mode/appMode'
import { MUSIC_TAB_PATHS, musicTabFor, type MusicTab } from './tabs'
import CreateSheet from './CreateSheet'

const TABS: { id: MusicTab; label: string; icon: LucideIcon }[] = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'search', label: 'Search', icon: Search },
  { id: 'library', label: 'Your Library', icon: Library },
]

const tabClass = (active: boolean) => clsx(
  'flex flex-col items-center gap-1 pt-2 pb-1.5 text-[11px] font-medium transition-colors',
  active ? 'text-primary' : 'text-neutral-400 hover:text-primary',
)

export function MusicTabBarView({ active, onCreate }: { active: MusicTab | null; onCreate: () => void }) {
  return (
    <nav aria-label="Music tabs"
      className="grid shrink-0 grid-cols-4 bg-neutral-950 pb-[env(safe-area-inset-bottom)] md:hidden">
      {TABS.map(({ id, label, icon: Icon }) => (
        <Link key={id} to={MUSIC_TAB_PATHS[id]} aria-current={id === active ? 'page' : undefined} className={tabClass(id === active)}>
          <Icon size={24} strokeWidth={id === active ? 2.5 : 1.75} aria-hidden="true" />
          <span>{label}</span>
        </Link>
      ))}
      <button type="button" onClick={onCreate} className={tabClass(false)}>
        <Plus size={24} strokeWidth={1.75} aria-hidden="true" />
        <span>Create</span>
      </button>
    </nav>
  )
}

export default function MusicTabBar() {
  const mode = useModeStore(s => s.mode)
  const { pathname } = useLocation()
  const [creating, setCreating] = useState(false)
  if (mode !== 'music') return null
  return (
    <>
      <MusicTabBarView active={musicTabFor(pathname)} onCreate={() => setCreating(true)} />
      {creating && <CreateSheet onClose={() => setCreating(false)} />}
    </>
  )
}
