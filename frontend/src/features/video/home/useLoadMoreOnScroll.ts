import { useEffect, useRef } from 'react'

/**
 * Put the returned ref on the element under a list: the next page loads when it
 * scrolls near the view. Turn [enabled] off when there is nothing more, or after
 * a failed page, so a failure isn't retried in a loop. [shown] is the list
 * length: it re-checks after a page is added.
 */
export function useLoadMoreOnScroll(enabled: boolean, loading: boolean, loadMore: () => unknown, shown: number) {
  const sentinel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const element = sentinel.current
    if (!element || !enabled) return
    const observer = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting) && !loading) void loadMore()
    }, { rootMargin: '400px' })
    observer.observe(element)
    return () => observer.disconnect()
  }, [enabled, loading, loadMore, shown])
  return sentinel
}
