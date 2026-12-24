/**
 * A followed show's settings pop-up (Spotify style): a bottom sheet on a phone, a centred dialog on a computer.
 * Downloads (auto-download pill) and Manage (mark all as played, after a confirm step). Esc, the backdrop and the
 * X close it; Tab stays inside; focus returns to the button that opened it.
 */
import { useEffect, useRef, useState } from 'react'
import { Info, Settings, X } from 'lucide-react'
import ToggleSwitch from '../components/ui/ToggleSwitch'
import { AUTO_DOWNLOAD_COUNT } from './podcastEpisodes'

/** Where Tab goes next inside the dialog: wraps at the ends. Returns the index to focus, or null to let the browser decide. */
export function trapTab(shift: boolean, active: number, count: number): number | null {
  if (count === 0) return null
  if (active < 0) return shift ? count - 1 : 0
  if (shift && active === 0) return count - 1
  if (!shift && active === count - 1) return 0
  return null
}

export function ShowSettingsButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-label="Show settings" aria-haspopup="dialog"
      className="rounded-full border border-neutral-500 p-2 text-neutral-200 hover:border-white">
      <Settings size={18} />
    </button>
  )
}

export interface ShowSettingsProps {
  autoOn: boolean
  onAutoChange: (on: boolean) => void
  /** iPhone in Safari (not the Home Screen app): downloads may be cleared */
  showHint?: boolean
  /** Marks every loaded episode played; omitted when there is nothing to mark */
  onMarkAllPlayed?: () => void
  onClose: () => void
}

/** The sheet's content with no open/close state (render-tested) */
export function ShowSettingsContent({ autoOn, onAutoChange, showHint = false, onMarkAllPlayed, onClose }: ShowSettingsProps) {
  const [confirming, setConfirming] = useState(false)
  return (
    <div role="dialog" aria-modal="true" aria-label="Settings" data-testid="show-settings"
      className="w-full rounded-t-3xl bg-neutral-900 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl sm:max-w-md sm:rounded-3xl">
      <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-neutral-700 sm:hidden" />
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-xl font-bold">Settings</h2>
        <button type="button" onClick={onClose} aria-label="Close" className="rounded-full p-1.5 text-neutral-400 hover:bg-neutral-800">
          <X size={20} />
        </button>
      </div>

      <section aria-labelledby="show-settings-downloads">
        <h3 id="show-settings-downloads" className="mb-2 text-sm font-semibold text-neutral-300">Downloads</h3>
        <div className="flex items-center gap-4 rounded-2xl bg-neutral-800 p-4">
          <div className="min-w-0 flex-1">
            <p id="auto-download-label" className="font-semibold">Auto-download episodes</p>
            <p className="mt-1 text-xs text-neutral-400">
              Keep the {AUTO_DOWNLOAD_COUNT} newest unplayed episodes of this show on this device. Finished ones are removed automatically.
            </p>
          </div>
          <ToggleSwitch tone="green" checked={autoOn} onChange={() => onAutoChange(!autoOn)} label="Auto-download episodes" />
        </div>
        <p className="mt-2 flex items-center gap-2 text-xs text-neutral-400">
          <Info size={14} className="shrink-0" aria-hidden /> Saved on this device only.
        </p>
        {autoOn && showHint && (
          <p className="mt-2 rounded-lg bg-neutral-800 px-3 py-2 text-xs text-neutral-300">
            Tip: open StaveCast from your Home Screen. Safari may clear downloads it saved after a few weeks without use, and downloads only happen while the app is open.
          </p>
        )}
      </section>

      {onMarkAllPlayed && (
        <section aria-labelledby="show-settings-manage" className="mt-5">
          <h3 id="show-settings-manage" className="mb-2 text-sm font-semibold text-neutral-300">Manage</h3>
          {confirming ? (
            <div className="rounded-2xl bg-neutral-800 p-4">
              <p className="text-sm">Mark every loaded episode of this show as played?</p>
              <div className="mt-3 flex gap-2">
                <button type="button" onClick={() => { onMarkAllPlayed(); setConfirming(false) }}
                  className="rounded-full bg-white px-4 py-1.5 text-sm font-semibold text-black">Mark all as played</button>
                <button type="button" onClick={() => setConfirming(false)}
                  className="rounded-full px-4 py-1.5 text-sm text-neutral-300 hover:bg-neutral-700">Cancel</button>
              </div>
            </div>
          ) : (
            <button type="button" onClick={() => setConfirming(true)}
              className="w-full rounded-2xl bg-neutral-800 p-4 text-left font-semibold hover:bg-neutral-700">Mark all as played</button>
          )}
        </section>
      )}
    </div>
  )
}

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select, [tabindex]:not([tabindex="-1"])'

/** Opens/closes the sheet: Esc and backdrop close, focus is trapped, and returns to `returnTo` on close */
export function ShowSettingsSheet({ open, returnTo, ...props }: ShowSettingsProps & { open: boolean; returnTo: React.RefObject<HTMLElement | null> }) {
  const box = useRef<HTMLDivElement>(null)
  const { onClose } = props
  useEffect(() => {
    if (!open) return
    const opener = returnTo.current
    const focusables = () => Array.from(box.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])
    focusables()[0]?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { onClose(); return }
      if (e.key !== 'Tab') return
      const list = focusables()
      const next = trapTab(e.shiftKey, list.indexOf(document.activeElement as HTMLElement), list.length)
      if (next !== null) { e.preventDefault(); list[next]?.focus() }
    }
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('keydown', onKey); opener?.focus() }
  }, [open, onClose, returnTo])
  if (!open) return null
  return (
    <div ref={box} className="fixed inset-0 z-[120] flex items-end justify-center bg-black/60 sm:items-center" onClick={onClose} data-testid="show-settings-backdrop">
      <div className="contents" onClick={e => e.stopPropagation()}>
        <ShowSettingsContent {...props} />
      </div>
    </div>
  )
}
