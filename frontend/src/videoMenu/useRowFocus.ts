/**
 * When the row holding the keyboard focus leaves a list (removed, or the menu took it off), focus moves to the same
 * place in the list instead of falling back to the top of the page.
 */
import { useEffect, useRef, type FocusEvent } from 'react'
import { useVideoMenu } from './videoMenuStore'

export function rowToFocus(last: number, rows: number): number | null {
  return last < 0 || rows === 0 ? null : Math.min(last, rows - 1)
}

export function useRowFocus(count: number) {
  const list = useRef<HTMLDivElement>(null)
  const last = useRef(-1)
  // The row can leave while the menu is still sliding away: look again once it has closed
  const menuOpen = useVideoMenu(s => !!s.target)

  useEffect(() => {
    const element = list.current
    if (!element || (document.activeElement && document.activeElement !== document.body)) return
    const index = rowToFocus(last.current, element.children.length)
    if (index !== null) element.children[index].querySelector('button')?.focus({ preventScroll: true })
  }, [count, menuOpen])

  const onFocus = (event: FocusEvent) => {
    last.current = Array.from(list.current?.children ?? []).findIndex(row => row.contains(event.target))
  }
  return { ref: list, onFocus }
}
