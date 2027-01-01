import { useEffect, useState } from 'react'

/** Re-render twice a second while something plays, for a live progress bar */
export function useTicker(active: boolean) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(timer)
  }, [active])
  return active ? Date.now() : now
}
