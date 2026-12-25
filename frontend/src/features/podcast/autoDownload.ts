/**
 * "Download new episodes automatically": keeps the newest 5 unplayed episodes of a followed show on this phone
 * (the plan itself is autoDownloadPlan in podcastEpisodes.ts). Runs when the app opens, when a show page loads and
 * every 10 minutes while the app is open, at most one pass per show per 10 minutes. Nothing runs in the background
 * of a closed app (a web app can't).
 */
import { podcastApi } from './api'
import type { PodcastEpisode, PodcastSubscription } from './types'
import { removeSaved, saveSongs } from '../../offline/downloader'
import { useOfflineStore } from '../../offline/useOfflineStore'
import { offlineKey } from '../../offline/types'
import { episodeProgress } from './episodeProgress'
import { episodeTrack } from './podcast'
import { autoDownloadPlan } from './podcastEpisodes'
import { autoDownloadShows } from './podcastPrefs'
import { mayRemoveAuto } from './autoRemoveRule'
import { selectCurrentTrack, useMusicStore } from '../../player/useMusicStore'

export const PASS_EVERY_MS = 10 * 60_000
const lastPass = new Map<string, number>()

/** Forget when passes ran (tests, sign-out) */
export function resetAutoDownloadPasses() { lastPass.clear() }

/**
 * One pass for one show. `episodes`: the show's newest page if already loaded (else it is fetched).
 * @returns whether a pass ran (false: throttled, signed out)
 */
export async function runAutoDownloadPass(
  sub: Pick<PodcastSubscription, 'showId' | 'show'>,
  { episodes, force = false, now = Date.now() }: { episodes?: PodcastEpisode[]; force?: boolean; now?: number } = {},
): Promise<boolean> {
  const { owner, loaded } = useOfflineStore.getState()
  if (owner == null || !loaded) return false
  const key = `${owner}:${sub.showId}`
  const last = lastPass.get(key)
  if (!force && last !== undefined && now - last < PASS_EVERY_MS) return false
  lastPass.set(key, now)

  let list = episodes
  if (!list) {
    try { list = (await podcastApi.episodes(sub.showId)).episodes } catch { lastPass.delete(key); return false }
  }
  // The profile can change while the page loads
  const state = useOfflineStore.getState()
  if (state.owner !== owner) return false

  const saved = Object.values(state.items).filter(i => i.source === 'podcast' && i.track?.showId === sub.showId)
  const plan = autoDownloadPlan(list, id => episodeProgress.get(id)?.done === true, saved)
  const byId = new Map(list.map(e => [e.videoId, e]))
  const tracks = plan.save.flatMap(id => { const e = byId.get(id); return e ? [episodeTrack(e, sub.show)] : [] })
  if (tracks.length > 0) await saveSongs(tracks, { alone: false, auto: true })
  // Checked again right before each removal: the person may have saved it by hand, or started it, meanwhile.
  // One held by the player is removed by the cleanup (autoCleanup.ts) once the player lets go.
  for (const id of plan.remove) {
    const key = offlineKey(owner, 'song', id)
    const item = useOfflineStore.getState().items[key]
    const music = useMusicStore.getState()
    const player = { currentId: selectCurrentTrack(music)?.id ?? null, playing: music.playing, resumeAt: music.resumeAt }
    if (item && mayRemoveAuto(item, episodeProgress.get(id), player)) await removeSaved(key)
  }
  return true
}

/** A pass for every followed show that has the rule on */
export async function runAutoDownloadPasses(subs: PodcastSubscription[]): Promise<void> {
  const on = new Set(autoDownloadShows())
  for (const sub of subs) {
    if (on.has(sub.showId)) await runAutoDownloadPass(sub)
  }
}
