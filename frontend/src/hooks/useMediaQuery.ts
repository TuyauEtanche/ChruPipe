import { useCallback, useSyncExternalStore } from 'react'

/** Whether a CSS media query matches now; follows window resizes and rotations */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback((onChange: () => void) => {
    const list = window.matchMedia(query)
    list.addEventListener('change', onChange)
    return () => list.removeEventListener('change', onChange)
  }, [query])
  const matches = () => typeof matchMedia === 'function' && matchMedia(query).matches
  return useSyncExternalStore(subscribe, matches, matches)
}
