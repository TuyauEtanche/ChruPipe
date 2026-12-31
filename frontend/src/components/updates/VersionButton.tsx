/**
 * The version under Settings in the menu, with a small status icon:
 *   ↻ gray: tap to check now · spinning while checking
 *   ✓ green / ! amber: result of the check you just did, shown for the
 *     15-second cooldown, then back to ↻
 *   ↑ red: a new version is available (tap to reload)
 */
import { useEffect, useState } from 'react'
import { RefreshCw, CircleCheck, CircleArrowUp, CircleAlert } from 'lucide-react'
import clsx from 'clsx'
import { versionLabel, IS_DEV_ENV } from '../../version'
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
  // Your own check's result shows only while the cooldown runs
  const shown = checking ? 'checking' : hasUpdate ? 'available' : coolingDown && result ? result : 'idle'

  const status =
    shown === 'checking'  ? 'checking for a new version' :
    hasUpdate             ? `v${available.version} is available, tap to reload` :
    shown === 'upToDate'  ? 'up to date' :
    shown === 'failed'    ? "couldn't check for a new version" :
    'check for a new version'

  const Icon =
    shown === 'available' ? CircleArrowUp :
    shown === 'upToDate'  ? CircleCheck :
    shown === 'failed'    ? CircleAlert :
    RefreshCw

  return (
    <button
      type="button"
      onClick={hasUpdate ? () => window.location.reload() : checkNow}
      disabled={checking || coolingDown}
      title={`StaveCast ${versionLabel}: ${status}`}
      aria-label={`${versionLabel}, ${status}`}
      data-state={shown}
      className="flex min-h-11 md:min-h-0 items-center gap-1.5 px-6 pt-2 text-xs text-neutral-500 font-mono
                 hover:text-neutral-300 disabled:hover:text-neutral-500 disabled:cursor-default"
    >
      {IS_DEV_ENV && (
        <span
          data-testid="dev-badge"
          className="rounded bg-amber-500/20 px-1 py-px text-[10px] font-bold tracking-wide text-amber-400"
        >
          DEV
        </span>
      )}
      <span>{versionLabel}</span>
      <Icon
        size={12}
        aria-hidden="true"
        className={clsx(
          'shrink-0 transition-colors',
          shown === 'checking' && 'animate-spin',
          shown === 'available' && 'text-red-500',
          shown === 'upToDate' && 'text-emerald-500/70',
          shown === 'failed' && 'text-amber-500/80',
        )}
      />
    </button>
  )
}
