/**
 * The part of the account menu that is the same on every side: On this device,
 * Settings, Admin (admins only), the theme and the version. Used by the sliding
 * menu on phones (Sidebar) and the profile circle's menu on computers.
 */
import { Link } from 'react-router-dom'
import { MonitorSmartphone, Moon, Settings, ShieldCheck, Sun } from 'lucide-react'
import { useAuth } from '../auth/AuthGate'
import VersionButton from '../updates/VersionButton'
import { useAppStore } from '../../store/useAppStore'

const ITEM = 'mx-2 flex min-h-11 md:min-h-0 items-center gap-3 rounded-lg px-4 py-2.5 text-sm font-medium text-neutral-300 hover:bg-neutral-800 hover:text-primary'

/** `onNavigate` closes the menu; changing the theme leaves it open */
export default function AccountMenuItems({ onNavigate }: { onNavigate: () => void }) {
  const { user } = useAuth()
  const theme = useAppStore(s => s.theme)
  const toggleTheme = useAppStore(s => s.toggleTheme)
  return (
    <>
      <Link to="/offline" onClick={onNavigate} className={ITEM}>
        <MonitorSmartphone size={18} /> On this device
      </Link>
      <Link to="/settings" onClick={onNavigate} className={ITEM}>
        <Settings size={18} /> Settings
      </Link>
      {user.isAdmin && (
        <Link to="/admin" onClick={onNavigate} className={ITEM}>
          <ShieldCheck size={18} /> Admin
        </Link>
      )}
      <button type="button" onClick={toggleTheme} className={`${ITEM} w-[calc(100%-1rem)] text-left`}>
        {theme === 'dark' ? <><Sun size={18} /> Light theme</> : <><Moon size={18} /> Dark theme</>}
      </button>
      <VersionButton />
    </>
  )
}
