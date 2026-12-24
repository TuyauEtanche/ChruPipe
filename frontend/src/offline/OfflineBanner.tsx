/**
 * With no connection: a line at the top saying what still works, and the app
 * opens on "On this device" instead of Home (which needs the server).
 */
import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { WifiOff } from 'lucide-react'
import { useAuth } from '../components/auth/AuthGate'

function useOnline(): boolean {
  const [online, setOnline] = useState(() => navigator.onLine !== false)
  useEffect(() => {
    const update = () => setOnline(navigator.onLine !== false)
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => {
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
    }
  }, [])
  return online
}

export default function OfflineBanner() {
  const { offline: serverUnreachable } = useAuth()
  const online = useOnline()
  const offline = serverUnreachable || !online
  const location = useLocation()
  const navigate = useNavigate()

  // Opened with no connection: go where things work
  const [checkedStart, setCheckedStart] = useState(false)
  useEffect(() => {
    if (checkedStart) return
    setCheckedStart(true)
    if (offline && location.pathname === '/') navigate('/offline', { replace: true })
  }, [checkedStart, offline, location.pathname, navigate])

  if (!offline) return null
  return (
    <div role="status" className="flex items-center gap-2 border-b border-neutral-800 bg-neutral-900 px-4 py-2 text-xs text-neutral-300">
      <WifiOff size={14} className="shrink-0 text-amber-400" />
      <span className="flex-1">
        {online ? "Can't reach the StaveCast server." : "You're offline."} Songs and videos saved on this device still play.
      </span>
      {location.pathname !== '/offline' && (
        <Link to="/offline" className="shrink-0 font-medium text-red-400">On this device</Link>
      )}
    </div>
  )
}
