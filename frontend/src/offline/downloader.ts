/**
 * Saves songs and videos on the phone, one at a time, in the background of
 * the open app.
 *
 * - Songs come straight from YouTube through ChruPipe's proxy, as the music
 *   player already loads them (M4A/AAC audio, which iPhones play).
 * - Videos need the server: YouTube keeps picture and sound apart, so the
 *   server first joins them into one MP4 (H.264 + AAC) made for the phone,
 *   then the phone copies it and the server deletes its copy. Only profiles
 *   allowed to download (Settings → Profiles) can save videos.
 *
 * Two songs download at a time, and the link of the song after them is looked
 * up early, so there's no pause between songs. That's about as many requests
 * to YouTube as normal listening with the next song preloaded; more could get
 * the server blocked as a bot. Videos go one at a time (the server makes each).
 *
 * Files arrive in pieces (see db.ts). iPhones pause web apps that aren't on
 * screen, so a download only moves while ChruPipe is open; it carries on from
 * the last byte it kept when the app comes back or the connection returns.
 * A piece that is cut off is kept as far as it got, and a request that goes
 * silent is stopped and asked again (#210).
 */
import { publisherAudioUrl, youtubeIdOf } from '../player/playbackKind'
import { downloadApi, extractorApi } from '../api/client'
import { ALL_SPONSOR_CATEGORIES, fetchSponsorSegmentsOrThrow } from '../api/sponsorblock'
import type { MusicTrack } from '../types'
import { proxyMediaUrl } from '../utils/playback'
import { deleteItem, deleteList, getItem, listItems, putCover, putItem, putList, resetItem, savePiece } from './db'
import { exactLength, fitsOnPhone, pickPhoneStreams, pickSongAudio, pieceRange, totalSize } from './helpers'
import { savedSongRemoved } from './removed'
import { hideItem, hideList, refreshEstimate, refreshOffline, setWaiting, showItem, showList, useOfflineStore } from './useOfflineStore'
import { isActive, listKey, offlineKey, type OfflineItem, type OfflineList, type VideoQuality } from './types'

/** Songs downloading at the same time (see the top of this file) */
const SONG_WORKERS = 2
/** A looked-up song link is used within this long (they expire after hours) */
const LINK_MAX_AGE_MS = 10 * 60_000
/** Songs come from YouTube, which answers small ranges right away */
const SONG_PIECE_BYTES = 1024 * 1024
/** Videos come from ChruPipe's own server */
const VIDEO_PIECE_BYTES = 4 * 1024 * 1024
/** Pieces start at this size, then follow the speed: never above the sizes before, never below the minimum */
const FIRST_PIECE_BYTES = 1024 * 1024
const MIN_PIECE_BYTES = 256 * 1024
/** A piece that arrived faster than this doubles the next one; slower than SLOW_PIECE_MS halves it */
const FAST_PIECE_MS = 3000
const SLOW_PIECE_MS = 15_000
/** Less than this of a cut-off piece isn't worth keeping */
const MIN_KEPT_BYTES = 64 * 1024
/** A request is stopped after this long without an answer, then without a new byte */
const ANSWER_TIMEOUT_MS = 30_000
const SILENCE_TIMEOUT_MS = 20_000
/** The bytes of the piece still arriving are shown this often */
const SHOW_EVERY_MS = 500
/** Give up on a download after this many failed tries in a row */
const MAX_ATTEMPTS = 3
/** Check on the server's progress making a video this often */
const PREPARE_POLL_MS = 2000
/** After a network problem, try again this much later */
const RETRY_AFTER_MS = 30_000

/** A problem worth telling the person about; the download stops trying */
class GiveUp extends Error {}
class HttpError extends Error {
  constructor(readonly status: number) { super(`HTTP ${status}`) }
}
/** A request that broke off or went silent. A TypeError like fetch's own network error, so it's never a failed try */
class ConnectionLost extends TypeError {
  constructor() { super('Connection lost') }
}

/** Requests under way: each one's "has it been silent too long?" (see watchRequest) */
const silenceChecks = new Set<() => void>()
/** Being removed: stopped, but maybe still in the database, so no worker may pick them up again */
const removing = new Set<string>()
/** Downloads under way: item key → its stop button */
const working = new Map<string, AbortController>()
/**
 * Tries this device's storage refused to even take note of: item key → how
 * many in a row. Counted here because the database can't: without it such a
 * download would start over every 30 s forever and never say so (#146). At
 * MAX_ATTEMPTS it's shown as failed and left alone until "Try again" or the
 * next time the app opens.
 */
const refusals = new Map<string, number>()
/** Times in a row the whole list of downloads couldn't be read (storage gone altogether) */
let listRefusals = 0
/** Workers started together that all fail count as one time */
let listRefusedThisRun = false
/** Worker loops running (see run()) */
let workers = 0
/** Song links looked up ahead of time: `${song id}:${quality}` → link */
const links = new Map<string, { at: number; link: Promise<SongLink> }>()
let retryTimer: ReturnType<typeof setTimeout> | undefined
interface WakeLock {
  release: () => Promise<void>
  addEventListener?: (type: 'release', listener: () => void) => void
}
let wakeLock: WakeLock | null = null
let listening = false

// ── Who is saving ───────────────────────────────────────────

/** Called on sign-in (and with null on sign-out): each profile has its own downloads */
export function setOfflineProfile(user: { id: number; canDownload: boolean } | null) {
  const previous = useOfflineStore.getState().owner
  useOfflineStore.setState({ owner: user?.id ?? null, canSaveVideos: user?.canDownload ?? false })
  if (user?.id !== previous) {
    for (const abort of working.values()) abort.abort()
    refusals.clear()
    listRefusals = 0
    useOfflineStore.setState({ items: {}, lists: {}, waiting: {}, loaded: false })
  }
  if (!user) return
  listen()
  void refreshOffline().then(async () => {
    kick()
    // One after the other: both write the same items
    await repairCovers()
    await refreshSegments()
  })
}

function listen() {
  if (listening) return
  listening = true
  window.addEventListener('online', kick)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return
    // Timers stood still while the app was paused: stop what went silent meanwhile
    for (const check of silenceChecks) check()
    void refreshEstimate()
    if (workers > 0) void keepScreenOn()
    else kick()
  })
}

// ── What the buttons call ───────────────────────────────────

/** Asks iOS not to clear downloads when the phone runs low on space */
async function askToKeep() {
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist()
  } catch { /* not available */ }
  void refreshEstimate()
}

function newItem(base: Pick<OfflineItem, 'kind' | 'id' | 'title' | 'artist' | 'duration' | 'thumbnailUrl'> & Partial<OfflineItem>, owner: number): OfflineItem {
  return {
    key: offlineKey(owner, base.kind, base.id),
    owner,
    status: 'queued',
    bytes: 0,
    total: 0,
    pieces: 0,
    mimeType: '',
    addedAt: Date.now(),
    attempts: 0,
    ...base,
  }
}

/**
 * Saves these songs on the phone (songs already there or on their way are
 * skipped). `alone`: saved for themselves, not only as part of an album or
 * playlist, so removing that list keeps them. `auto`: saved by the podcast
 * "download new episodes" rule (an episode, never a song).
 */
export async function saveSongs(tracks: MusicTrack[], { alone = true, auto = false } = {}): Promise<number> {
  const { owner, items, songQuality } = useOfflineStore.getState()
  if (owner == null) return 0
  let added = 0
  let at = Date.now()
  for (const track of tracks) {
    const existing = items[offlineKey(owner, 'song', track.id)]
    if (existing && existing.status !== 'failed') {
      // Saved by hand something the auto rule had saved: it is the person's now and is never removed automatically
      if (!auto && ((alone && !existing.alone) || existing.auto === true)) {
        const kept = { ...existing, alone: alone || !!existing.alone, ...(existing.auto ? { auto: false } : {}) }
        await putItem(kept)
        showItem(kept)
      }
      continue
    }
    // Restarting a failed copy that was saved by hand: it stays the person's, never the rule's to remove
    const byHand = !!existing && existing.auto !== true
    const item = newItem({
      kind: 'song', id: track.id, title: track.title, artist: track.artist,
      duration: track.duration, thumbnailUrl: track.thumbnailUrl, track, alone: alone || (byHand && !!existing.alone), songQuality,
      ...(track.kind === 'podcast' ? { source: 'podcast' as const, auto: auto && !byHand } : {}),
      addedAt: at++, // keeps the list's order
    }, owner)
    await resetItem(item)
    refusals.delete(item.key)
    showItem(item)
    added++
  }
  if (added > 0) {
    void askToKeep()
    kick()
  }
  return added
}

/**
 * Saves an album or playlist: remembers it as a list (shown on "On this
 * phone"), and saves its songs. Saving it again adds songs it gained.
 */
export async function saveList(info: Pick<OfflineList, 'id' | 'label' | 'title'>, tracks: MusicTrack[]): Promise<void> {
  const { owner, lists } = useOfflineStore.getState()
  if (owner == null || tracks.length === 0) return
  const key = listKey(owner, info.id)
  const previous = lists[key]
  const ids = tracks.map(t => t.id)
  const list: OfflineList = {
    key, owner, ...info,
    trackIds: [...ids, ...(previous?.trackIds ?? []).filter(id => !ids.includes(id))],
    addedAt: previous?.addedAt ?? Date.now(),
  }
  await putList(list)
  showList(list)
  await saveSongs(tracks, { alone: false })
}

/**
 * Songs to delete with a list: not saved on their own, and not in another
 * saved list
 */
export function songsOnlyIn(list: OfflineList, lists: OfflineList[], items: Record<string, OfflineItem>): string[] {
  const elsewhere = new Set(lists.filter(l => l.key !== list.key).flatMap(l => l.trackIds))
  return list.trackIds
    .map(id => offlineKey(list.owner, 'song', id))
    .filter(key => items[key] && !items[key].alone && !elsewhere.has(items[key].id))
}

/** Removes a saved album or playlist and its songs (see songsOnlyIn) */
export async function removeList(key: string): Promise<void> {
  const { lists, items } = useOfflineStore.getState()
  const list = lists[key]
  if (!list) return
  await deleteList(key)
  hideList(key)
  for (const songKey of songsOnlyIn(list, Object.values(lists), items)) await removeSaved(songKey)
}

/** Saves a video on the phone at the chosen size */
export async function saveVideo(
  video: { id: string; title: string; uploader: string; duration: number; thumbnailUrl: string },
  quality: VideoQuality,
): Promise<void> {
  const { owner } = useOfflineStore.getState()
  if (owner == null) return
  const item = newItem({
    kind: 'video', id: video.id, title: video.title, artist: video.uploader,
    duration: video.duration, thumbnailUrl: video.thumbnailUrl, quality,
  }, owner)
  await resetItem(item)
  refusals.delete(item.key)
  showItem(item)
  void askToKeep()
  kick()
}

/** Removes from the phone (or stops downloading) */
export async function removeSaved(key: string): Promise<void> {
  removing.add(key)
  working.get(key)?.abort()
  const item = await getItem(key).catch(() => undefined)
  const removed = item ?? useOfflineStore.getState().items[key]
  if (item?.serverDownloadId) void downloadApi.delete(item.serverDownloadId).catch(() => {})
  try {
    await deleteItem(key)
  } finally {
    removing.delete(key)
  }
  refusals.delete(key)
  hideItem(key)
  // Only now: a player that loads it again must no longer find the copy
  if (removed?.kind === 'song') savedSongRemoved(removed.id)
  void refreshEstimate()
}

/** Tries a failed download again */
export async function retrySaved(key: string): Promise<void> {
  // One the storage refused (see refusals) is still unfinished in the database
  const refused = refusals.delete(key)
  listRefusals = 0
  let item: OfflineItem | undefined
  try {
    item = await getItem(key)
  } catch {
    // Still can't be read: go ahead anyway, the work finds out and says so
    const shown = useOfflineStore.getState().items[key]
    if (!refused || !shown) return
    showItem({ ...shown, status: 'queued', error: undefined })
    kick()
    return
  }
  if (!item || (item.status !== 'failed' && !refused)) return
  const fresh: OfflineItem = { ...item, status: 'queued', error: undefined, attempts: 0 }
  // Refused again: go ahead anyway, the work finds out and says so
  await putItem(fresh).catch(() => {})
  showItem(fresh)
  kick()
}

// ── The work ────────────────────────────────────────────────

/** Starts working through the list, unless already at it */
export function kick() {
  clearTimeout(retryTimer)
  void run()
}

/** Starts worker loops up to the limit; resolves when they've all stopped */
async function run() {
  // Counted first: a loop that has nothing to do (no connection) ends before
  // it gets going, so "while workers < 2" would never stop and freeze the app
  const missing = Math.max(0, SONG_WORKERS - workers)
  listRefusedThisRun = false
  await Promise.all(Array.from({ length: missing }, () => workLoop()))
}

/** The next thing to download that no other worker has (one video at a time) */
export function pickNext(items: OfflineItem[], busy: ReadonlyMap<string, unknown>, allItems = items): OfflineItem | undefined {
  const videoBusy = allItems.some(i => i.kind === 'video' && busy.has(i.key))
  return items.find(i => isActive(i.status) && !busy.has(i.key) && !(i.kind === 'video' && videoBusy))
}

async function workLoop() {
  workers++
  try {
    for (;;) {
      const owner = useOfflineStore.getState().owner
      if (owner == null || navigator.onLine === false) break
      const items = (await readList(owner)).filter(i => !removing.has(i.key) && (refusals.get(i.key) ?? 0) < MAX_ATTEMPTS)
      const next = pickNext(items, working)
      if (!next) break
      // Claimed before anything else can run, so no other worker takes it
      const abort = new AbortController()
      working.set(next.key, abort)
      void keepScreenOn()
      let keepGoing: boolean
      try {
        keepGoing = await work(next, abort, items)
      } finally {
        working.delete(next.key)
      }
      if (!keepGoing) {
        clearTimeout(retryTimer)
        retryTimer = setTimeout(kick, RETRY_AFTER_MS)
        break
      }
    }
  } catch {
    clearTimeout(retryTimer)
    // Said so already (see readList): wait for "Try again" or a new download
    if (listRefusals < MAX_ATTEMPTS) retryTimer = setTimeout(kick, RETRY_AFTER_MS)
  } finally {
    workers--
    if (workers === 0) {
      void letScreenSleep()
      void refreshEstimate()
    }
  }
}

/** The downloads in the database. When it can't be read 3 times in a row, the unfinished ones on screen say so */
async function readList(owner: number): Promise<OfflineItem[]> {
  try {
    const items = await listItems(owner)
    listRefusals = 0
    return items
  } catch (e) {
    const counts = !listRefusedThisRun && useOfflineStore.getState().owner === owner
    listRefusedThisRun = true
    if (counts && ++listRefusals >= MAX_ATTEMPTS) {
      for (const item of Object.values(useOfflineStore.getState().items)) {
        if (isActive(item.status)) showRefused(item, storageProblem(e))
      }
    }
    throw e
  }
}

// ── SponsorBlock segments ───────────────────────────────────

const isOffline = () => (navigator as { onLine?: boolean }).onLine === false

/** Segments older than this are fetched again when the app starts online */
const SEGMENTS_MAX_AGE_MS = 7 * 24 * 60 * 60_000
/** Items looked at per app start, so a big library doesn't hammer the SponsorBlock API */
const SEGMENTS_PER_START = 20
const YOUTUBE_ID = /^[\w-]{11}$/

/** Times a publisher's file may change while it is being saved */
const MAX_RESTARTS = 2

/** A saved song is its own video; a saved episode may be paired with one, or have none */
const youtubeIdOfItem = (item: Pick<OfflineItem, 'id' | 'track'>) => youtubeIdOf({ id: item.id, youtubeId: item.track?.youtubeId })

/** Needs segments (never fetched, or too old); ids that aren't YouTube's have none */
export function needsSegments(item: OfflineItem, now = Date.now()): boolean {
  if (item.status !== 'done' || !YOUTUBE_ID.test(youtubeIdOfItem(item) ?? '')) return false
  return item.segments === undefined || item.segmentsAt === undefined || now - item.segmentsAt > SEGMENTS_MAX_AGE_MS
}

/**
 * Keeps this item's SponsorBlock segments (all categories) with it. Never
 * throws and never holds the download up: a failure leaves the item as it was.
 */
async function saveSegments(item: OfflineItem): Promise<boolean> {
  try {
    const youtubeId = youtubeIdOfItem(item)
    if (!youtubeId || !YOUTUBE_ID.test(youtubeId) || isOffline()) return false
    const found = await fetchSponsorSegmentsOrThrow(youtubeId, ALL_SPONSOR_CATEGORIES)
    // Re-read: it may have been removed while asking, and must not come back
    const latest = await getItem(item.key)
    if (!latest || latest.status !== 'done') return false
    const saved: OfflineItem = {
      ...latest,
      segments: found.map(s => ({ start: s.startTime, end: s.endTime, category: s.category })),
      segmentsAt: Date.now(),
    }
    await putItem(saved)
    showItem(saved)
    return true
  } catch (e) {
    console.warn(`Couldn't keep SponsorBlock segments for ${item.key}:`, e)
    return false
  }
}

/** On app start (online): fills in or renews segments, one item at a time, a few per start */
async function refreshSegments(): Promise<void> {
  try {
    const owner = useOfflineStore.getState().owner
    if (owner == null || isOffline()) return
    const todo = (await listItems(owner)).filter(i => needsSegments(i)).slice(0, SEGMENTS_PER_START)
    for (const item of todo) {
      if (useOfflineStore.getState().owner !== owner || isOffline()) return
      if (!(await saveSegments(item))) return // SponsorBlock unreachable: stop, try at the next start
    }
  } catch { /* try again at the next start */ }
}

/** Saves one item; false means stop for now (no connection) */
async function work(start: OfflineItem, abort: AbortController, list: OfflineItem[]): Promise<boolean> {
  let item = start
  try {
    if (start.kind === 'song') {
      // Look up the song after this one meanwhile
      const after = list.find(i => i.kind === 'song' && isActive(i.status) && i.key !== start.key && !working.has(i.key))
      item = await fetchSong(item, abort.signal, () => { if (after) void lookUp(after).catch(() => {}) })
    } else {
      item = await fetchVideo(item, abort.signal)
    }
    const done: OfflineItem = { ...item, status: 'done', error: undefined, attempts: 0, finishedAt: Date.now() }
    await putItem(done)
    refusals.delete(done.key)
    showItem(done)
    void saveSegments(done)
    if (done.serverDownloadId) void downloadApi.delete(done.serverDownloadId).catch(() => {})
    return true
  } catch (e) {
    if (abort.signal.aborted) return true // removed, or the profile changed
    console.warn(`Couldn't save ${start.key} on this device:`, e)
    try {
      return await afterProblem(item, e)
    } catch (storageError) {
      return storageRefused(item, e, storageError)
    }
  }
}

/** Takes note of a failed try; false means stop for now (no connection). Throws if the note can't be stored */
async function afterProblem(item: OfflineItem, e: unknown): Promise<boolean> {
  // First, without the database: iOS can cut both at once, and that isn't the storage's fault
  if (isConnectionProblem(e)) {
    if (useOfflineStore.getState().items[item.key]) setWaiting(item.key, true)
    return false
  }
  // Removed while a request was on its way
  const latest = await getItem(item.key)
  if (!latest) return true
  item = latest
  if (e instanceof GiveUp) {
    await fail(item, e.message)
    return true
  }
  // The server's copy of a video went away: make it again
  if (e instanceof HttpError && e.status === 404 && item.kind === 'video') {
    item = { ...item, serverDownloadId: undefined, preparedBytes: 0, preparedTotal: undefined, bytes: 0, total: 0, pieces: 0, status: 'queued' }
  }
  const attempts = item.attempts + 1
  if (attempts >= MAX_ATTEMPTS) {
    await fail(item, item.kind === 'song' ? "Couldn't download this song" : "Couldn't download this video")
    return true
  }
  const again: OfflineItem = { ...item, attempts }
  if (again.pieces === 0) await resetItem(again)
  else await putItem(again)
  refusals.delete(again.key) // counted in the item itself now
  showItem(again)
  return true
}

/**
 * The device wouldn't store the download, nor that it failed. Tries again a
 * bit later, then says so; only on screen, as it can't be written down.
 */
function storageRefused(item: OfflineItem, e: unknown, storageError: unknown): boolean {
  const refused = e instanceof GiveUp ? MAX_ATTEMPTS : (refusals.get(item.key) ?? 0) + 1
  refusals.set(item.key, refused)
  if (refused < MAX_ATTEMPTS) return false
  showRefused(item, e instanceof GiveUp ? e.message : storageProblem(e, storageError))
  return true
}

/** Shows an item as failed without storing that, and leaves it alone until "Try again" */
function showRefused(item: OfflineItem, error: string) {
  refusals.set(item.key, MAX_ATTEMPTS)
  showItem({ ...item, status: 'failed', error })
}

function storageProblem(...errors: unknown[]): string {
  return errors.some(e => (e as { name?: string } | null)?.name === 'QuotaExceededError')
    ? 'Not enough space on this device. Remove some downloads and try again.'
    : "This device couldn't store the download. Close and reopen StaveCast, then try again."
}

async function fail(item: OfflineItem, error: string) {
  if (item.serverDownloadId) void downloadApi.delete(item.serverDownloadId).catch(() => {})
  // Keep nothing half-saved: a retry starts over
  const failed: OfflineItem = {
    ...item, status: 'failed', error, bytes: 0, total: 0, pieces: 0, serverDownloadId: undefined, preparedBytes: 0,
    preparedTotal: undefined,
  }
  await resetItem(failed)
  showItem(failed)
}

function isConnectionProblem(e: unknown): boolean {
  if (navigator.onLine === false) return true
  if (e instanceof TypeError) return true // fetch: network error
  const axiosError = e as { isAxiosError?: boolean; response?: { status: number } }
  if (axiosError?.isAxiosError && !axiosError.response) return true
  // The server (or Tailscale in front of it) is down
  const status = e instanceof HttpError ? e.status : axiosError?.response?.status
  return status === 502 || status === 503 || status === 504
}

interface SongLink {
  url: string
  /** Exact length in seconds, 0 if unknown */
  exact: number
}

/** A song's link through ChruPipe's proxy; reuses one looked up ahead of time */
function lookUp(song: Pick<OfflineItem, 'id' | 'songQuality' | 'track'>, fresh = false): Promise<SongLink> {
  const youtubeId = youtubeIdOfItem(song)
  // Publisher audio has one fixed address on the server, and only one size
  if (youtubeId === null) return Promise.resolve({ url: publisherAudioUrl(song.id), exact: 0 })
  const quality = song.songQuality ?? 'normal'
  const cacheKey = `${song.id}:${quality}`
  const cached = links.get(cacheKey)
  if (!fresh && cached && Date.now() - cached.at < LINK_MAX_AGE_MS) return cached.link
  const link = (async () => {
    const stream = await extractorApi.getStreamById(youtubeId)
    const audio = pickSongAudio(stream, quality)
    if (!audio) throw new GiveUp('This song has no sound to save')
    return { url: proxyMediaUrl(audio.url), exact: exactLength(audio.url) }
  })()
  links.set(cacheKey, { at: Date.now(), link })
  link.catch(() => { if (links.get(cacheKey)?.link === link) links.delete(cacheKey) })
  return link
}

async function fetchSong(item: OfflineItem, signal: AbortSignal, whileDownloading: () => void): Promise<OfflineItem> {
  const use = (found: SongLink) => {
    if (found.exact > 0) item = { ...item, duration: found.exact }
    return found.url
  }
  const [url] = await Promise.all([lookUp(item).then(use), saveCover(item).then(c => { item = { ...item, hasCover: c.hasCover } })])
  links.delete(`${item.id}:${item.songQuality ?? 'normal'}`)
  whileDownloading()
  return fetchPieces(item, url, SONG_PIECE_BYTES, signal, async () => use(await lookUp(item, true)), youtubeIdOfItem(item) === null)
}

async function fetchVideo(item: OfflineItem, signal: AbortSignal): Promise<OfflineItem> {
  if (!useOfflineStore.getState().canSaveVideos) throw new GiveUp('Downloads are turned off for your profile')
  item = await saveCover(item)
  if (!item.serverDownloadId) {
    const stream = await extractorApi.getStreamById(item.id)
    const streams = pickPhoneStreams(stream, item.quality ?? '720p')
    if (!streams) throw new GiveUp("This video has no version iPhones can play")
    let started: { id: number }
    try {
      started = await downloadApi.start({
        videoId: item.id,
        title: item.title,
        uploader: item.artist,
        thumbnailUrl: item.thumbnailUrl,
        streamUrl: streams.video.url,
        audioStreamUrl: streams.audio?.url,
        quality: streams.video.quality,
        forPhone: true,
      })
    } catch (e) {
      const status = (e as { response?: { status?: number } })?.response?.status
      if (status === 403) throw new GiveUp('Downloads are turned off for your profile, or its space on the server is full')
      throw e
    }
    item = { ...item, serverDownloadId: started.id, status: 'preparing', preparedBytes: 0, preparedTotal: undefined }
    await putItem(item)
    showItem(item)
  }

  // Wait for the server to make the file
  for (;;) {
    if (signal.aborted) throw new DOMException('Stopped', 'AbortError')
    let status
    try {
      status = await downloadApi.getById(item.serverDownloadId!)
      setWaiting(item.key, false)
    } catch (e) {
      const code = (e as { response?: { status?: number } })?.response?.status
      if (code === 404) throw new HttpError(404)
      throw e
    }
    if (status.status === 'COMPLETED') break
    if (status.status === 'FAILED' || status.status === 'PAUSED') {
      throw new GiveUp("The server couldn't get this video from YouTube")
    }
    // The server starts over if YouTube refuses a link: keep the highest count, so the bar doesn't jump back
    const preparedBytes = Math.max(item.preparedBytes ?? 0, status.downloadedBytes)
    const preparedTotal = status.fileSize > 0 ? status.fileSize : item.preparedTotal
    if (preparedBytes !== item.preparedBytes || preparedTotal !== item.preparedTotal) {
      item = { ...item, preparedBytes, preparedTotal }
      showItem(item)
    }
    await sleep(PREPARE_POLL_MS, signal)
  }
  return fetchPieces(item, downloadApi.getPlayUrl(item.serverDownloadId!), VIDEO_PIECE_BYTES, signal)
}

/**
 * One request's own stop button, pressed when the download is stopped or the
 * connection goes silent. The limit is on silence, not on the whole piece: a
 * slow piece that keeps arriving is left alone.
 */
function watchRequest(signal: AbortSignal) {
  const controller = new AbortController()
  const stop = () => controller.abort()
  signal.addEventListener('abort', stop)
  if (signal.aborted) stop()
  let limit = ANSWER_TIMEOUT_MS
  let heardAt = Date.now()
  let silent = false
  let timer: ReturnType<typeof setTimeout> | undefined
  // By the clock, not by the timer, which stands still while iOS has the app paused
  const check = () => {
    clearTimeout(timer)
    const left = heardAt + limit - Date.now()
    if (left <= 0) {
      silent = true
      stop()
    } else if (left !== Infinity) {
      timer = setTimeout(check, left)
    }
  }
  check()
  silenceChecks.add(check)
  return {
    signal: controller.signal,
    get silent() { return silent },
    /** Something arrived */
    heard() { heardAt = Date.now() },
    /** Changes how long silence may last from now on */
    allow(ms: number) { limit = ms; heardAt = Date.now(); check() },
    /** The promise's result, unless the request is stopped first: a frozen request may never settle by itself */
    guard<T>(promise: Promise<T>): Promise<T> {
      return new Promise<T>((resolve, reject) => {
        const stopped = () => reject(new DOMException('Stopped', 'AbortError'))
        controller.signal.addEventListener('abort', stopped, { once: true })
        Promise.resolve(promise).then(resolve, reject).finally(() => controller.signal.removeEventListener('abort', stopped))
        if (controller.signal.aborted) stopped()
      })
    },
    end() {
      clearTimeout(timer)
      silenceChecks.delete(check)
      signal.removeEventListener('abort', stop)
      stop() // lets go of an answer that wasn't read
    },
  }
}

/** The body of an answer, as far as it gets: `broken` is what cut it off */
async function readPiece(
  response: Response,
  watch: ReturnType<typeof watchRequest>,
  arrived: (bytes: number) => void,
): Promise<{ data: Blob; broken?: unknown }> {
  if (!response.body) {
    // Nothing is heard until the whole piece is here, so silence can't be judged
    watch.allow(Infinity)
    return { data: await watch.guard(response.blob()) }
  }
  const type = response.headers.get('content-type') ?? ''
  const reader = response.body.getReader()
  const parts: BlobPart[] = []
  let received = 0
  watch.allow(SILENCE_TIMEOUT_MS)
  try {
    for (;;) {
      const { done, value } = await watch.guard(reader.read())
      if (done) return { data: new Blob(parts, { type }) }
      if (value.byteLength === 0) continue
      parts.push(value as BlobPart)
      received += value.byteLength
      watch.heard()
      arrived(received)
    }
  } catch (broken) {
    void reader.cancel().catch(() => {})
    return { data: new Blob(parts, { type }), broken }
  }
}

/** Copies the file piece by piece, starting after the bytes already saved */
async function fetchPieces(
  start: OfflineItem,
  firstUrl: string,
  /** The largest piece asked for */
  maxPieceBytes: number,
  signal: AbortSignal,
  freshLink?: () => Promise<string>,
  /**
   * A publisher's file: hosts that put ads in can answer any request with another file, so a new size means starting
   * over, or pieces of two files would be saved as one
   */
  mayChange = false,
): Promise<OfflineItem> {
  let item: OfflineItem = { ...start, status: 'downloading' }
  await putItem(item)
  showItem(item)
  let url = firstUrl
  let refreshed = false
  let restarts = 0
  let pieceBytes = Math.min(FIRST_PIECE_BYTES, maxPieceBytes)
  const startOver = async () => {
    if (++restarts > MAX_RESTARTS) {
      throw new GiveUp("The publisher keeps changing this file, so it couldn't be saved. You can still play it online.")
    }
    item = { ...item, bytes: 0, total: 0, pieces: 0, mimeType: '' }
    await resetItem(item)
    showItem(item)
  }
  while (item.total === 0 || item.bytes < item.total) {
    const askedAt = Date.now()
    const watch = watchRequest(signal)
    try {
      const response = await watch.guard(fetch(url, { headers: { Range: pieceRange(item.bytes, pieceBytes) }, signal: watch.signal }))
        .catch(e => { throw watch.silent ? new ConnectionLost() : e })
      // Song links expire after a few hours: get a new one once
      if ((response.status === 403 || response.status === 410) && freshLink && !refreshed) {
        refreshed = true
        url = await freshLink()
        continue
      }
      if (response.status === 416 && item.total > 0) {
        if (mayChange && item.bytes < item.total) { await startOver(); continue } // the new file is shorter
        break // already whole
      }
      if (!response.ok) throw new HttpError(response.status)
      if (response.status === 200 && item.bytes > 0) {
        // The server sent the whole file again instead of the next piece
        throw new Error('Range not supported')
      }
      const total = totalSize(response.status, response.headers.get('content-range'), Number(response.headers.get('content-length')) || 0)
      if (mayChange && item.total > 0 && total > 0 && total !== item.total) { await startOver(); continue }
      if (item.total === 0 && total > 0) {
        const estimate = await navigator.storage?.estimate?.().catch(() => null)
        if (!fitsOnPhone(total - item.bytes, estimate ?? null)) {
          throw new GiveUp('Not enough space on this device. Remove some downloads and try again.')
        }
      }
      let shownAt = 0
      // On screen only: what is stored must always add up to the stored pieces
      const show = (bytes: number) => {
        if (signal.aborted) return
        const shown = useOfflineStore.getState().items[item.key] ?? item
        showItem({ ...shown, status: 'downloading', bytes, total: total || item.total })
      }
      const { data, broken } = await readPiece(response, watch, received => {
        if (Date.now() - shownAt < SHOW_EVERY_MS) return
        shownAt = Date.now()
        show(item.bytes + received)
      })
      if (signal.aborted) throw new DOMException('Stopped', 'AbortError')
      // Part of a whole-file answer can't be continued
      if (broken !== undefined && (response.status !== 206 || data.size < MIN_KEPT_BYTES)) {
        show(item.bytes)
        throw new ConnectionLost()
      }
      if (data.size === 0) break
      item = await savePiece({
        ...item,
        total: total || item.total,
        mimeType: item.mimeType || data.type || response.headers.get('content-type') || '',
      }, data)
      // It gets further: earlier refusals no longer count. Only a new piece clears them, not any write, so a
      // download that can't get further always ends up saying so
      refusals.delete(item.key)
      if (signal.aborted) throw new DOMException('Stopped', 'AbortError')
      showItem(item)
      if (response.status === 200) break // the whole file came at once
      const took = Date.now() - askedAt
      if (broken !== undefined || took > SLOW_PIECE_MS) pieceBytes = Math.max(MIN_PIECE_BYTES, pieceBytes / 2)
      else if (took < FAST_PIECE_MS) pieceBytes = Math.min(maxPieceBytes, pieceBytes * 2)
    } finally {
      watch.end()
    }
  }
  if (item.bytes < 16_000) throw new Error('Too small to be a real file')
  return item
}

/** Covers fetched again per app start */
const COVERS_PER_START = 40
/** A cover that takes longer is left for another time, so nothing waits on it */
const COVER_TIMEOUT_MS = 20_000

/** On app start (online): fetches covers that are missing, one at a time */
async function repairCovers(): Promise<void> {
  try {
    const owner = useOfflineStore.getState().owner
    if (owner == null || isOffline()) return
    const todo = (await listItems(owner))
      .filter(i => i.status === 'done' && !i.hasCover && i.thumbnailUrl)
      .slice(0, COVERS_PER_START)
    for (const item of todo) {
      if (useOfflineStore.getState().owner !== owner || isOffline()) return
      await saveCover(item)
    }
  } catch { /* try again at the next start */ }
}

/** Keeps a copy of the cover so it shows with no connection */
async function saveCover(item: OfflineItem): Promise<OfflineItem> {
  if (item.hasCover || !item.thumbnailUrl) return item
  try {
    const response = await fetch(proxyMediaUrl(item.thumbnailUrl), { signal: AbortSignal.timeout?.(COVER_TIMEOUT_MS) })
    if (!response.ok) return item
    const cover = await response.blob()
    if (!cover.type.startsWith('image/') || cover.size > 2_000_000) return item
    // The item as it is now: `item` can be old by the time the picture is here
    // (kept by hand meanwhile, or removed, and then it must not come back)
    const updated = await putCover(item.key, await cover.arrayBuffer(), cover.type)
    if (!updated) return item
    showItem(updated)
    return updated
  } catch {
    return item
  }
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms)
    signal.addEventListener('abort', () => { clearTimeout(timer); reject(new DOMException('Stopped', 'AbortError')) }, { once: true })
  })
}

// ── Keep the screen on while downloading ────────────────────
// iPhones pause the app when the screen locks, which stops downloads.

async function keepScreenOn() {
  if (wakeLock || document.hidden) return
  try {
    const lock = await (navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<WakeLock> } })
      .wakeLock?.request('screen')
    if (!lock) return
    if (workers === 0) { void lock.release(); return }
    wakeLock = lock
    // The phone lets go of it when the app is hidden; ask again on return
    lock.addEventListener?.('release', () => { if (wakeLock === lock) wakeLock = null })
  } catch { /* not allowed or not supported */ }
}

async function letScreenSleep() {
  const lock = wakeLock
  wakeLock = null
  try { await lock?.release() } catch { /* already released */ }
}

/** Tests only */
export const testing = {
  run,
  refreshSegments,
  repairCovers,
  isConnectionProblem,
  busy: () => workers > 0,
  stop: () => {
    clearTimeout(retryTimer)
    for (const abort of working.values()) abort.abort()
    links.clear()
    refusals.clear()
    listRefusals = 0
  },
}
