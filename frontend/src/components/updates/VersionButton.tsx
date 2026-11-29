/**
 * The version under Settings in the menu, with a small status icon:
 *   ↻ not checked yet · spinning while checking · ✓ up to date (muted green)
 *   ↑ new version available (red; tap to reload) · ! couldn't check (amber)
 * Tap to check now (at most once every 15 seconds).
 */
import { useEffect, useState } from 'react'
import { RefreshCw, CircleCheck, CircleArrowUp, CircleAlert } from 'lucide-react'
import clsx from 'clsx'
import { versionLabel } from '../../version'
import { useUpdateStore } from '../../store/useUpdateStore'
import { manualCheckWait } from '../../utils/updates'

export default function VersionButton() {
  const checking = useUpdateStore(s => s.checking)
  const result = useUpdateStore(s => s.result)
  const lastManualCheckAt = useUpdateStore(s => s.lastManualCheckAt)
  const available = useUpdateStore(s => s.available)
  const checkNow = useUpdateStore(s => s.checkNow)

  // Re-render when the 15-second cooldown ends so the button works again
  const [, setTick] = useState(0)
  const wait = manualCheckWait(lastManualCheckAt, Date.now())
  useEffect(() => {
    if (wait <= 0) return
    const t = setTimeout(() => setTick(n => n + 1), wait)
    return () => clearTimeout(t)
  }, [wait])

  const hasUpdate = result === 'available' && available
  const coolingDown = wait > 0 && !checking && !hasUpdate

  const status =
    checking  ? 'checking for a new version' :
    hasUpdate ? `v${available.version} is available, tap to reload` :
    result === 'upToDate' ? 'up to date' :
    result === 'failed'   ? "couldn't check for a new version" :
    'check for a new version'

  const Icon =
    checking  ? RefreshCw :
    hasUpdate ? CircleArrowUp :
    result === 'upToDate' ? CircleCheck :
    result === 'failed'   ? CircleAlert :
    RefreshCw

  return (
    <button
      type="button"
      onClick={hasUpdate ? () => window.location.reload() : checkNow}
      disabled={checking || coolingDown}
      title={`ChruPipe ${versionLabel}: ${status}`}
      aria-label={`${versionLabel}, ${status}`}
      data-state={checking ? 'checking' : result ?? 'unknown'}
      className="flex items-center gap-1.5 px-6 pt-2 text-xs text-neutral-500 font-mono
                 hover:text-neutral-300 disabled:hover:text-neutral-500 disabled:cursor-default"
    >
      <span>{versionLabel}</span>
      <Icon
        size={12}
        aria-hidden="true"
        className={clsx(
          'shrink-0 transition-colors',
          checking && 'animate-spin',
          !checking && hasUpdate && 'text-red-500',
          !checking && result === 'upToDate' && 'text-emerald-500/70',
          !checking && result === 'failed' && 'text-amber-500/80',
        )}
      />
    </button>
  )
}
