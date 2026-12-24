import { useCallback, useEffect, useRef, useState } from 'react'
import { feedApi } from '../api/client'
import { AT_TOP_PX, hasNewVideos, readPlace, savePlace, type HomePlace } from '../pages/homePlace'
import { useAppStore } from '../store/useAppStore'
import type { VideoModel } from '../types'
import { HOME_PAGE_SIZE } from '.'

// Read once, when the app itself loads on Home: this is for reloads, not for
// coming back to Home from another page
let fromReload: HomePlace | null =
  typeof window !== 'undefined' && window.location.pathname === '/' ? readPlace() : null

export const reloadedRecency = () => fromReload?.recency

const scroller = (el: Element | null) => el?.closest('main') ?? null

/**
 * When a feed refresh finishes: at the top, re-rank the loaded pages right
 * away. Further down, leave the list alone and, if there is something new,
 * set [hasNew] so the reader can ask for it.
 */
export function useHomeRefresh(
  lastRefreshAt: number | undefined, loaded: VideoModel[], refetch: () => Promise<unknown>,
) {
  const root = useRef<HTMLDivElement>(null)
  const [hasNew, setHasNew] = useState(false)
  const seen = useRef(lastRefreshAt)
  const latest = useRef(loaded)
  latest.current = loaded

  useEffect(() => {
    const before = seen.current
    seen.current = lastRefreshAt
    if (before === undefined || lastRefreshAt === undefined || before === lastRefreshAt) return
    if ((scroller(root.current)?.scrollTop ?? 0) <= AT_TOP_PX) {
      setHasNew(false)
      void refetch()
      return
    }
    feedApi.getHome(0, HOME_PAGE_SIZE).then(fresh => {
      const hideShorts = useAppStore.getState().hideShorts
      if (hasNewVideos(latest.current, hideShorts ? fresh.filter(v => !v.isShort) : fresh)) setHasNew(true)
    }).catch(() => { /* the next refresh checks again */ })
  }, [lastRefreshAt, refetch])

  const showNew = useCallback(async () => {
    setHasNew(false)
    await refetch()
    scroller(root.current)?.scrollTo({ top: 0 })
  }, [refetch])

  return { root, hasNew, showNew }
}

/**
 * Remembers the video at the top of the view and, after a page reload, loads
 * as many pages as before and scrolls back to it. The n-th card of the grid
 * under [root] is [shown][n].
 */
export function useKeepPlace(
  root: React.RefObject<HTMLDivElement>, shown: VideoModel[], recency: string,
  pages: number, hasNextPage: boolean, fetching: boolean, fetchNextPage: () => unknown,
) {
  const [restoring, setRestoring] = useState(() => fromReload)

  useEffect(() => {
    if (!restoring || !pages) return
    const main = scroller(root.current)
    // The reader has already started scrolling: leave them alone
    const moved = !main || main.scrollTop > AT_TOP_PX
    if (!moved && pages < restoring.pages && hasNextPage) {
      if (!fetching) void fetchNextPage()
      return
    }
    if (!moved) {
      const index = shown.findIndex(v => v.id === restoring.videoId)
      const card = root.current?.querySelector('.grid')?.children[index]
      if (card) main.scrollTop += card.getBoundingClientRect().top - main.getBoundingClientRect().top - restoring.offset
    }
    fromReload = null
    setRestoring(null)
  }, [restoring, root, shown, pages, hasNextPage, fetching, fetchNextPage])

  useEffect(() => {
    const main = scroller(root.current)
    if (!main || restoring) return
    let timer: number | undefined
    const save = () => {
      timer = undefined
      if (main.scrollTop <= AT_TOP_PX) return savePlace(null)
      const viewTop = main.getBoundingClientRect().top
      const cards = [...(root.current?.querySelector('.grid')?.children ?? [])]
      const index = cards.findIndex(c => c.getBoundingClientRect().bottom > viewTop)
      if (index < 0 || !shown[index]) return
      savePlace({ pages, recency, videoId: shown[index].id, offset: cards[index].getBoundingClientRect().top - viewTop })
    }
    const onScroll = () => { timer ??= window.setTimeout(save, 200) }
    main.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      main.removeEventListener('scroll', onScroll)
      window.clearTimeout(timer)
    }
  }, [root, shown, recency, pages, restoring])
}
