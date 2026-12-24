import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { animateBox } from '../utils/fullscreenTransition'

/**
 * The player's fullscreen flag, with the change animated (#137, prototype). To
 * remove the animation, replace the call with useState(false).
 */
export function useAnimatedFullscreen(shellRef: RefObject<HTMLDivElement>) {
  const [fullscreen, setFullscreen] = useState(false)
  const current = useRef(false)
  const first = useRef<DOMRect | null>(null)
  const end = useRef<() => void>()

  const change = useCallback((next: boolean) => {
    if (next === current.current) return
    current.current = next
    const box = shellRef.current?.firstElementChild as HTMLElement | null | undefined
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    // Measured before the layout changes (mid-animation: where the box is right now)
    first.current = box && !reduced ? box.getBoundingClientRect() : null
    end.current?.()
    setFullscreen(next)
  }, [shellRef])

  useLayoutEffect(() => {
    const from = first.current
    first.current = null
    const shell = shellRef.current
    const box = shell?.firstElementChild as HTMLElement | null | undefined
    if (from && shell && box) end.current = animateBox(box, shell, from, fullscreen)
  }, [fullscreen, shellRef])

  return [fullscreen, change] as const
}
