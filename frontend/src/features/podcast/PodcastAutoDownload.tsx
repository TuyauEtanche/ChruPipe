import { useEffect, useRef } from 'react'
import { useOfflineStore } from '../../offline/useOfflineStore'
import { usePodcastSubscriptions } from './podcastData'
import { startAutoCleanup } from './autoCleanup'
import { PASS_EVERY_MS, runAutoDownloadPasses } from './autoDownload'

/** Mounted once for a signed-in profile: runs the "download new episodes" rule on open and every 10 minutes */
export default function PodcastAutoDownload() {
  const owner = useOfflineStore(s => s.owner)
  const loaded = useOfflineStore(s => s.loaded)
  const { data } = usePodcastSubscriptions()
  const subs = useRef(data)
  subs.current = data
  // A finished auto episode goes right away (not at the next pass)
  useEffect(() => startAutoCleanup(() => subs.current), [])
  // Opening the app, and a refresh finishing (the refresh time changes)
  const signature = data?.map(s => `${s.showId}:${s.refresh.lastRefreshedAt ?? ''}`).join(',') ?? ''
  useEffect(() => {
    if (owner == null || !loaded || !data) return
    void runAutoDownloadPasses(data)
  }, [owner, loaded, signature]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (owner == null || !data) return
    const timer = setInterval(() => { if (!document.hidden) void runAutoDownloadPasses(data) }, PASS_EVERY_MS)
    return () => clearInterval(timer)
  }, [owner, data])
  return null
}
