/**
 * Settings → About → Music diagnostics: copy the Music player's log to send
 * when something goes wrong (see ./diagnostics.ts).
 */
import { useState } from 'react'
import { clearMusicLog, musicLogEntries, musicLogText } from './diagnostics'

export default function MusicDiagnostics() {
  const [count, setCount] = useState(() => musicLogEntries().length)
  const [status, setStatus] = useState<string | null>(null)
  const [fallback, setFallback] = useState<string | null>(null)

  const copy = async () => {
    const text = musicLogText()
    try {
      await navigator.clipboard.writeText(text)
      setStatus('Copied. Paste it in a message.')
      setFallback(null)
    } catch {
      // Clipboard not allowed: show it to copy by hand
      setFallback(text)
      setStatus(null)
    }
  }

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-[14rem] flex-1">
          <p className="text-sm font-medium">Music diagnostics</p>
          <p className="text-xs text-neutral-400 mt-0.5">
            What the music player did on this device ({count} events), to send when something goes wrong
          </p>
        </div>
        <div className="flex shrink-0 gap-2">
          <button type="button" onClick={() => { void copy() }}
            className="rounded-lg bg-neutral-800 px-3 py-1.5 text-sm hover:bg-neutral-700">Copy log</button>
          <button type="button" onClick={() => { clearMusicLog(); setCount(0); setStatus('Cleared'); setFallback(null) }}
            className="rounded-lg px-3 py-1.5 text-sm text-neutral-400 hover:bg-neutral-800">Clear</button>
        </div>
      </div>
      {status && <p className="mt-2 text-xs text-emerald-400">{status}</p>}
      {fallback && (
        <textarea readOnly value={fallback} aria-label="Music diagnostics log"
          onFocus={e => e.currentTarget.select()}
          className="mt-2 h-40 w-full rounded-lg bg-neutral-950 p-2 font-mono text-[11px] text-neutral-300" />
      )}
    </div>
  )
}
