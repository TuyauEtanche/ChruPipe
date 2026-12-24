/**
 * Shows the message from snackbarStore. App places it just above the bottom banners (mini player, connection bar,
 * Music tabs): it has no height of its own, so it sits on top of whichever of them is there, and under open sheets.
 */
import clsx from 'clsx'
import { useBottomBanner } from '../../connect/bottomBanner'
import { useModeStore } from '../../mode/appMode'
import { hideMessage, useSnackbar } from './snackbarStore'

export default function Snackbar() {
  const message = useSnackbar(s => s.message)
  const banner = useBottomBanner()
  const musicMode = useModeStore(s => s.mode) === 'music'
  // With nothing under it, stay clear of the iPhone's home indicator
  const atBottom = banner === null && !musicMode

  return (
    <div className="relative z-40 h-0">
      {/* Always in the page, so screen readers announce what appears in it */}
      <div role="status" className={clsx('pointer-events-none absolute inset-x-0 flex justify-center px-3',
        atBottom ? 'bottom-[max(0.75rem,env(safe-area-inset-bottom))]' : 'bottom-2')}>
        {message && (
          <div key={message.id}
            className="pointer-events-auto flex w-full max-w-md items-center gap-3 rounded-xl border border-neutral-700 bg-neutral-800 py-1.5 pl-4 pr-1.5 text-sm shadow-xl">
            <span className="min-w-0 flex-1 py-1.5">{message.text}</span>
            {message.undo && (
              <button type="button" onClick={() => { const { undo } = message; hideMessage(); undo?.() }}
                className="min-h-9 shrink-0 rounded-lg px-3 font-semibold text-red-400 hover:bg-neutral-700">
                Undo
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
