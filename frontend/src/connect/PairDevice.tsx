/** "Pair a TV": enter the code the Switch app (or another TV app) shows */
import { useState } from 'react'
import { Tv } from 'lucide-react'
import { apiErrorMessage, connectApi } from '../api/client'

/** "k7qm3xpa" → "K7QM-3XPA" while typing */
export function formatPairCode(input: string): string {
  const clean = input.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8)
  return clean.length > 4 ? `${clean.slice(0, 4)}-${clean.slice(4)}` : clean
}

export default function PairDevice() {
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setMessage(null)
    try {
      const { deviceName } = await connectApi.pair(code)
      setMessage({ ok: true, text: `${deviceName} is now signed in to your profile. It shows up under Devices.` })
      setCode('')
    } catch (err) {
      setMessage({ ok: false, text: apiErrorMessage(err, "Couldn't pair. Check the code and try again.") })
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="space-y-2">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-4">
        <div>
          <label htmlFor="pair-code" className="text-sm font-medium flex items-center gap-1.5">
            <Tv size={15} /> Pair a TV
          </label>
          <p className="text-xs text-neutral-400 mt-0.5">
            Enter the code shown by StaveCast on your Nintendo Switch. Only enter codes from your own screen.
          </p>
        </div>
        <div className="flex gap-2">
          <input
            id="pair-code"
            value={code}
            onChange={e => setCode(formatPairCode(e.target.value))}
            placeholder="ABCD-EFGH"
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            className="w-36 rounded-lg bg-neutral-800 border border-neutral-700 px-3 py-1.5 font-mono text-sm tracking-widest text-neutral-100 outline-none focus:border-red-500"
          />
          <button
            type="submit"
            disabled={busy || code.replace('-', '').length !== 8}
            className="rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-40 px-3 py-1.5 text-sm font-medium"
          >
            {busy ? 'Pairing…' : 'Pair'}
          </button>
        </div>
      </div>
      {message && <p className={`text-xs ${message.ok ? 'text-emerald-400' : 'text-red-400'}`}>{message.text}</p>}
    </form>
  )
}
