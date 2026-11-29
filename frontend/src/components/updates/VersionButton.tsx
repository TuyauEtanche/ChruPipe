/** The version under Settings in the menu; tap it to check for a new version now */
import { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import clsx from 'clsx'
import { versionLabel } from '../../version'
import { useUpdateStore } from '../../store/useUpdateStore'
import { manualCheckWait } from '../../utils/updates'

export default function VersionButton() {
  const checkState = useUpdateStore(s => s.checkState)
  const lastManualCheckAt = useUpdateStore(s => s.lastManualCheckAt)
  const available = useUpdateStore(s => s.available)
  const checkNow = useUpdateStore(s => s.checkNow)

  // Re-render when the 15-second cooldown ends so the button lights up again
  const [, setTick] = useState(0)
  const wait = manualCheckWait(lastManualCheckAt, Date.now())
  useEffect(() => {
    if (wait <= 0) return
    const t = setTimeout(() => setTick(n => n + 1), wait)
    return () => clearTimeout(t)
  }, [wait])

  const coolingDown = wait > 0 && checkState !== 'checking'
  const status =
    checkState === 'checking' ? 'Checking…' :
    checkState === 'upToDate' ? 'Up to date' :
    checkState === 'failed'   ? "Couldn't check" :
    available                 ? `v${available.version} available` : null

  return (
    <button
      type="button"
      onClick={checkNow}
      disabled={checkState === 'checking' || coolingDown}
      title={coolingDown ? 'Checked just now' : `ChruPipe ${versionLabel} · check for a new version`}
      className="group flex items-center gap-1.5 px-6 pt-2 text-xs text-neutral-500 font-mono
                 hover:text-neutral-300 disabled:hover:text-neutral-500 disabled:cursor-default text-left"
    >
      <span>{versionLabel}</span>
      <RefreshCw
        size={11}
        className={clsx('shrink-0', checkState === 'checking' && 'animate-spin', coolingDown && 'opacity-40')}
      />
      {status && <span className="font-sans text-neutral-400">{status}</span>}
    </button>
  )
}
