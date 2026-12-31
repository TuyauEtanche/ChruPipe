/**
 * "ChruPipe vX is available · Reload" banner. Also runs the background checks:
 * every 5 minutes while the app is open, and whenever you come back to it.
 */
import { useEffect } from 'react'
import { RefreshCw, X } from 'lucide-react'
import { useUpdateStore } from '../../store/useUpdateStore'
import { UPDATE_CHECK_INTERVAL_MS } from '../../utils/updates'

export default function UpdateBanner() {
  const available = useUpdateStore(s => s.available)
  const dismissed = useUpdateStore(s => s.dismissed)
  const dismiss = useUpdateStore(s => s.dismiss)

  useEffect(() => {
    const { check } = useUpdateStore.getState()
    check()
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') check()
    }, UPDATE_CHECK_INTERVAL_MS)
    const onReturn = () => {
      if (document.visibilityState === 'visible') check()
    }
    document.addEventListener('visibilitychange', onReturn)
    window.addEventListener('focus', onReturn)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onReturn)
      window.removeEventListener('focus', onReturn)
    }
  }, [])

  if (!available || dismissed) return null

  return (
    <div
      role="status"
      className="fixed left-1/2 -translate-x-1/2 z-[60] bottom-24 md:bottom-6
                 flex items-center gap-3 rounded-full bg-neutral-800 border border-neutral-700
                 shadow-lg pl-4 pr-2 py-2 text-sm text-white max-w-[calc(100vw-2rem)]"
    >
      <span className="truncate">StaveCast v{available.version} is available</span>
      <button
        onClick={() => window.location.reload()}
        className="flex items-center gap-1.5 rounded-full bg-red-600 hover:bg-red-500 px-3 py-1 font-medium shrink-0"
      >
        <RefreshCw size={14} /> Reload
      </button>
      <button
        onClick={dismiss}
        aria-label="Dismiss"
        className="rounded-full p-1 text-neutral-400 hover:text-white hover:bg-neutral-700 shrink-0"
      >
        <X size={16} />
      </button>
    </div>
  )
}
