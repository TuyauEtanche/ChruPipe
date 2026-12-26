/**
 * The small round button on every page while a guided check is in progress (the Home Screen app has no
 * tabs to keep the steps in), and the sheet it opens. Neither touches what is playing.
 */
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ClipboardCheck } from 'lucide-react'
import BottomSheet from '../../components/ui/BottomSheet'
import { useAuth } from '../../components/auth/AuthGate'
import { APP_VERSION } from '../../version'
import { CHECKS, type Check } from './checks'
import {
  allResults, checksApi, dueChecks, inHomeScreenApp, rightPlace, sendWaiting, useGuided, type Outcome,
} from './results'

const SIZE = 44
/** Below the top bar, above the mini player and the tab bar */
const TOP_ROOM = 80
const BOTTOM_ROOM = 230

const clampTop = (top: number) => Math.min(Math.max(top, TOP_ROOM), Math.max(TOP_ROOM, window.innerHeight - BOTTOM_ROOM))

export default function CheckButton() {
  const { user } = useAuth()
  const current = useGuided(s => s.current)

  useEffect(() => {
    if (!user.isAdmin) return
    const send = () => { void sendWaiting() }
    send()
    window.addEventListener('online', send)
    return () => window.removeEventListener('online', send)
  }, [user.isAdmin])

  const check = CHECKS.find(c => c.id === current?.checkId)
  return user.isAdmin && check ? <Running check={check} /> : null
}

function Running({ check }: { check: Check }) {
  const [open, setOpen] = useState(false)
  const saved = useGuided(s => s.buttonTop)
  const [dragTop, setDragTop] = useState<number | null>(null)
  const drag = useRef<{ id: number; y: number; top: number; moved: boolean } | null>(null)
  const tapAfterDrag = useRef(false)
  const top = clampTop(dragTop ?? saved ?? window.innerHeight / 2 - SIZE / 2)

  return (
    <>
      {/* Above the player screens (z-50), under their sheets and the filled fullscreen player (z-[100]) */}
      <button
        type="button"
        aria-label="Test in progress"
        className="fixed z-[55] flex touch-none select-none items-center justify-center rounded-full bg-red-600/90 text-white shadow-lg"
        style={{ top, left: 'calc(env(safe-area-inset-left) + 4px)', width: SIZE, height: SIZE }}
        onPointerDown={e => {
          e.currentTarget.setPointerCapture?.(e.pointerId)
          drag.current = { id: e.pointerId, y: e.clientY, top, moved: false }
          tapAfterDrag.current = false
        }}
        onPointerMove={e => {
          const d = drag.current
          if (!d || d.id !== e.pointerId) return
          if (Math.abs(e.clientY - d.y) > 8) d.moved = true
          if (d.moved) setDragTop(clampTop(d.top + e.clientY - d.y))
        }}
        onPointerUp={() => {
          if (drag.current?.moved) {
            tapAfterDrag.current = true
            useGuided.getState().moveButton(dragTop ?? top)
          }
          drag.current = null
        }}
        onPointerCancel={() => { drag.current = null }}
        onClick={() => { if (!tapAfterDrag.current) setOpen(true) }}
      >
        <ClipboardCheck size={22} aria-hidden />
      </button>
      {open && <Sheet check={check} onClose={() => setOpen(false)} />}
    </>
  )
}

function Sheet({ check, onClose }: { check: Check; onClose: () => void }) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const server = useQuery({ queryKey: ['dev-checks'], queryFn: checksApi.list })
  const note = useGuided(s => s.current?.note ?? '')
  const [failed, setFailed] = useState<Check | null>(null)

  /** The next one that can be done here and wasn't skipped, opened; or the end of testing */
  function goOn(after: Check, close: () => void) {
    const results = allResults(useGuided.getState().results, server.data ?? [])
    const next = dueChecks(CHECKS, results, APP_VERSION).find(d =>
      !d.skipped && !d.reported && d.check.id !== after.id && rightPlace(d.check, inHomeScreenApp()))
    setFailed(null)
    if (!next) {
      useGuided.getState().stop()
      close()
      navigate('/dev-tests')
      return
    }
    useGuided.getState().start(next.check.id)
    if (next.check.open) navigate(next.check.open)
  }

  function answer(outcome: Outcome, close: () => void) {
    // Saved on the phone at once; the sending goes on by itself
    void useGuided.getState().answer(check, outcome, note)
      .then(() => queryClient.invalidateQueries({ queryKey: ['dev-checks'] }))
    useGuided.getState().draft('')
    if (outcome === 'fail') setFailed(check)
    else goOn(check, close)
  }

  const button = 'flex-1 rounded-lg px-3 py-3 text-base font-medium text-white'

  return (
    <BottomSheet onClose={onClose} label="Guided test" zClass="z-[120]"
      className="w-full max-w-md rounded-t-2xl bg-neutral-900 p-4 sm:rounded-2xl">
      {close => failed ? (
        <div className="space-y-4 text-sm text-neutral-300">
          <p className="text-base text-primary">Reported. The player log goes with it.</p>
          <button type="button" className={`${button} w-full bg-neutral-700 !text-primary`} onClick={() => goOn(failed, close)}>Next check</button>
        </div>
      ) : (
        <div className="space-y-3 text-sm text-neutral-300">
          <h2 className="text-base font-semibold text-primary">{check.title}</h2>
          {!rightPlace(check, inHomeScreenApp()) && (
            <p className="rounded-lg bg-amber-500/15 px-3 py-2 text-primary">Open this in {check.where === 'safari' ? 'Safari' : 'the Home Screen app'}.</p>
          )}
          <ol className="list-decimal space-y-1 pl-5">{check.steps.map(step => <li key={step}>{step}</li>)}</ol>
          <p><span className="font-medium text-primary">Expected: </span>{check.expect}</p>
          <textarea value={note} onChange={e => useGuided.getState().draft(e.target.value)} maxLength={1000} rows={2}
            aria-label="Note" placeholder="Note (optional)"
            className="w-full rounded-lg bg-neutral-800 p-2 text-base text-primary" />
          <div className="flex gap-2">
            <button type="button" className={`${button} bg-green-700`} onClick={() => answer('pass', close)}>Pass</button>
            <button type="button" className={`${button} bg-red-600`} onClick={() => answer('fail', close)}>Fail</button>
            <button type="button" className={`${button} bg-neutral-700 !text-primary`} onClick={() => answer('skip', close)}>Skip</button>
          </div>
          <p className="text-xs text-neutral-400">Sends the player log, which includes titles you played, to your Dev server only.</p>
          <button type="button" className="w-full py-2 text-neutral-400 underline"
            onClick={() => { useGuided.getState().stop(); close() }}>Stop testing</button>
        </div>
      )}
    </BottomSheet>
  )
}
