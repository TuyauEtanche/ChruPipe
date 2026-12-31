import { useRef, useSyncExternalStore } from 'react'
import { episodeProgress } from './episodeProgress'

/** Re-renders when saved progress changes (a played episode, a mark as played) */
export function useProgressVersion(): number {
  const version = useRef(0)
  return useSyncExternalStore(
    listener => episodeProgress.onChange(() => { version.current++; listener() }),
    () => version.current,
    () => version.current,
  )
}
