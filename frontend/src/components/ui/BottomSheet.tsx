/**
 * The pop-up every phone sheet uses: slides up from the bottom (a centred dialog on a computer), slides down when
 * closed, and on a phone can be pushed down by its handle. Esc and the backdrop close it too. With "reduce motion"
 * on, nothing moves. Parents mount it to open; it calls onClose once it has finished leaving.
 */
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import clsx from 'clsx'

export const SHEET_CLOSE_MS = 200

/** Pushed far enough, or flicked fast enough, to close (else it springs back). Speed is px per ms, down positive. */
export function shouldDismiss(distance: number, speed: number, height: number): boolean {
  if (distance <= 0) return false
  if (speed > 0.5 && distance > 20) return true
  return distance > Math.min(120, height / 3)
}

/** Open sheets, so that Esc closes only the one on top */
const stack: symbol[] = []

/** A sheet is open, so Esc belongs to it and not to what is under it */
export function sheetOpen(): boolean {
  return stack.length > 0
}

function reducedMotion(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
}

export default function BottomSheet({ onClose, label, zClass, className, bodyClassName, panelRef, children }: {
  onClose: () => void
  /** The dialog's accessible name */
  label: string
  /** Stacking class of the overlay, e.g. z-[110] */
  zClass: string
  /** The panel's size, padding and corners */
  className: string
  /** Extra classes for the scrolling part below the handle */
  bodyClassName?: string
  panelRef?: RefObject<HTMLDivElement>
  /** `close` leaves with the animation; use it instead of calling onClose directly */
  children: (close: () => void) => ReactNode
}) {
  const [closing, setClosing] = useState(false)
  const [offset, setOffset] = useState(0)
  /** Once dragged, the entry animation must not replay when the sheet springs back */
  const [dragged, setDragged] = useState(false)
  const drag = useRef<{ id: number; startY: number; y: number; at: number; speed: number } | null>(null)
  const timer = useRef<number>()
  const leaving = useRef(false)
  const latestClose = useRef(onClose)
  latestClose.current = onClose

  const close = useCallback(() => {
    if (leaving.current) return
    leaving.current = true
    if (reducedMotion()) { latestClose.current(); return }
    setClosing(true)
    timer.current = window.setTimeout(() => latestClose.current(), SHEET_CLOSE_MS)
  }, [])

  // A close() kept by a late callback does nothing once the sheet is gone
  useEffect(() => {
    leaving.current = false
    return () => { leaving.current = true; window.clearTimeout(timer.current) }
  }, [])

  useEffect(() => {
    const me = Symbol()
    stack.push(me)
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && stack[stack.length - 1] === me) close() }
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('keydown', onKey); stack.splice(stack.indexOf(me), 1) }
  }, [close])

  const onPointerDown = (e: React.PointerEvent) => {
    if (leaving.current || drag.current) return
    e.currentTarget.setPointerCapture?.(e.pointerId)
    drag.current = { id: e.pointerId, startY: e.clientY, y: e.clientY, at: e.timeStamp, speed: 0 }
    setDragged(true)
  }
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    if (e.timeStamp > d.at) d.speed = (e.clientY - d.y) / (e.timeStamp - d.at)
    d.y = e.clientY
    d.at = e.timeStamp
    setOffset(Math.max(0, e.clientY - d.startY))
  }
  const onPointerEnd = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    drag.current = null
    const height = e.currentTarget.parentElement?.offsetHeight ?? 0
    // Held still before letting go: not a flick
    const speed = e.timeStamp - d.at > 100 ? 0 : d.speed
    if (e.type === 'pointerup' && shouldDismiss(e.clientY - d.startY, speed, height)) close()
    else setOffset(0)
  }

  // Leaving is the .sheet-closing class (index.css): down on a phone, a fade on a computer
  const style: CSSProperties = closing ? {}
    : offset > 0 ? { transform: `translateY(${offset}px)` }
      : dragged && !drag.current && !reducedMotion() ? { transition: `transform ${SHEET_CLOSE_MS}ms ease-out` } : {}

  return (
    <div className={clsx('fixed inset-0 flex items-end justify-center sm:items-center', zClass)} onClick={close}>
      <div aria-hidden className={clsx('sheet-backdrop absolute inset-0 bg-black/60', closing && 'sheet-backdrop-out')} />
      <div ref={panelRef} role="dialog" aria-modal="true" aria-label={label} onClick={e => e.stopPropagation()} style={style}
        className={clsx('relative flex max-h-sheet flex-col text-left', !dragged && !closing && 'sheet-panel', closing && 'sheet-closing', className)}>
        <div data-testid="sheet-handle" aria-hidden
          className="-mt-2 flex h-7 w-full shrink-0 cursor-grab touch-none items-center justify-center sm:hidden"
          onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerEnd} onPointerCancel={onPointerEnd}>
          <div className="h-1 w-10 rounded-full bg-neutral-700" />
        </div>
        {/* Scrolls, so the handle stays on screen however long the content is (the -m/p pair keeps focus rings whole) */}
        <div className={clsx('-mx-1 -mb-1 min-h-0 overflow-y-auto overscroll-y-contain px-1 pb-1', bodyClassName)}>
          {children(close)}
        </div>
      </div>
    </div>
  )
}
