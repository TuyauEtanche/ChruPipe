import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigationType } from 'react-router-dom'
import { feedApi } from '../../../api/client'
import { AT_TOP_PX, hasNewVideos, readPlace, savePlace, type HomePlace } from './homePlace'
import { useAppStore } from '../../../store/useAppStore'
import type { VideoModel } from '../../../types'
import { isVisible } from '../../../utils/visibleVideos'
import { HOME_PAGE_SIZE } from '../../../hooks'

const scroller = (el: Element | null) => el?.closest('main') ?? null

/**
 * The place to go back to when Home opens: after a reload or "back" (both are
 * POP navigations). Opening Home any other way starts at the top.
 */
export function useSavedPlace(userId: number) {
  const back = useNavigationType() === 'POP'
  const [place] = useState<HomePlace | null>(() => back ? readPlace(userId) : null)
  useEffect(() => {
    if (!back) savePlace(null)
  }, [back])
  return place
}

/**
 * When a feed refresh finishes: at the top, re-rank the loaded pages right
 * away. Further down, leave the list alone and, if there is something new,
 * set [hasNew] so the reader can ask for it.
 */
export function useHomeRefresh(
  root: HTMLElement | null, lastRefreshAt: number | undefined, loaded: VideoModel[],
  refetch: () => Promise<unknown>,
) {
  const [hasNew, setHasNew] = useState(false)
  const seen = useRef(lastRefreshAt)
  const latest = useRef(loaded)
  latest.current = loaded

  useEffect(() => {
    const before = seen.current
    seen.current = lastRefreshAt
    if (before === undefined || lastRefreshAt === undefined || before === lastRefreshAt) return
    if ((scroller(root)?.scrollTop ?? 0) <= AT_TOP_PX) {
      setHasNew(false)
      void refetch()
      return
    }
    feedApi.getHome(0, HOME_PAGE_SIZE).then(fresh => {
      const settings = useAppStore.getState()
      if (hasNewVideos(latest.current, fresh.filter(v => isVisible(v, settings)))) setHasNew(true)
    }).catch(() => { /* the next refresh checks again */ })
  }, [root, lastRefreshAt, refetch])

  const showNew = useCallback(async () => {
    setHasNew(false)
    savePlace(null)
    await refetch()
    scroller(root)?.scrollTo({ top: 0 })
  }, [root, refetch])

  return { hasNew, showNew }
}

/**
 * Loads as many pages as [place] had and scrolls back to its video, then keeps
 * saving the video at the top of the view. The n-th card of the grid under
 * [root] is [shown][n]. [root] is null while the grid isn't on screen.
 */
export function useKeepPlace({ root, place, userId, shown, recency, pages, hasNextPage, fetching, failed, fetchNextPage }: {
  root: HTMLElement | null
  place: HomePlace | null
  userId: number
  shown: VideoModel[]
  recency: string
  pages: number
  hasNextPage: boolean
  fetching: boolean
  failed: boolean
  fetchNextPage: () => unknown
}) {
  const [restoring, setRestoring] = useState(place)
  const touched = useRef(false)

  // The reader taking over ends the restore
  useEffect(() => {
    const main = scroller(root)
    if (!main || !restoring) return
    const take = () => {
      touched.current = true
      setRestoring(null)
    }
    const events = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const
    events.forEach(e => window.addEventListener(e, take, { passive: true }))
    return () => events.forEach(e => window.removeEventListener(e, take))
  }, [root, restoring])

  useEffect(() => {
    const main = scroller(root)
    if (!restoring || touched.current || !main || !pages) return
    if (pages < restoring.pages && hasNextPage && !failed) {
      if (!fetching) void fetchNextPage()
      return
    }
    const found = shown.findIndex(v => v.id === restoring.videoId)
    const index = found >= 0 ? found : Math.min(restoring.index, shown.length - 1)
    const card = root?.querySelector('.grid')?.children[index]
    if (card) main.scrollTop += card.getBoundingClientRect().top - main.getBoundingClientRect().top - restoring.offset
    // Cached videos may still be re-ranking: place them again when that is done
    if (!fetching) setRestoring(null)
  }, [restoring, root, shown, pages, hasNextPage, fetching, failed, fetchNextPage])

  useEffect(() => {
    const main = scroller(root)
    if (!root || !main || restoring) return
    // Saved on the scroll event itself, so nothing is pending when Home closes
    const save = () => {
      if (!root.isConnected) return
      if (main.scrollTop <= AT_TOP_PX) return savePlace(null)
      const viewTop = main.getBoundingClientRect().top
      const cards = Array.from(root.querySelector('.grid')?.children ?? [])
      const index = cards.findIndex(c => c.getBoundingClientRect().bottom > viewTop)
      if (index < 0 || !shown[index]) return
      savePlace({
        userId, pages, recency, index, videoId: shown[index].id,
        offset: cards[index].getBoundingClientRect().top - viewTop,
      })
    }
    main.addEventListener('scroll', save, { passive: true })
    return () => main.removeEventListener('scroll', save)
  }, [root, userId, shown, recency, pages, restoring])
}
