/**
 * How the message looks. Always in the page where it is used (empty when there is nothing to say), so screen
 * readers announce what appears in it. Only one may be live at a time.
 */
import clsx from 'clsx'
import { hideMessage, useSnackbar } from './snackbarStore'

export default function SnackbarView({ className }: { className: string }) {
  const message = useSnackbar(s => s.message)
  return (
    <div role="status" className={clsx('pointer-events-none absolute inset-x-0 flex justify-center px-3', className)}>
      {message && (
        <div key={message.id}
          className="pointer-events-auto flex w-full max-w-md items-center gap-3 rounded-xl border border-neutral-700 bg-neutral-800 py-1.5 pl-4 pr-1.5 text-sm shadow-xl">
          <span className="min-w-0 flex-1 py-1.5">{message.text}</span>
          {message.action && (
            <button type="button" onClick={() => { const { action } = message; hideMessage(); action?.run() }}
              className="min-h-11 shrink-0 rounded-lg px-3 font-semibold text-red-400 hover:bg-neutral-700">
              {message.action.label}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
