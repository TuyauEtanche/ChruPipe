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
 * Files arrive in pieces (see db.ts). iPhones pause web apps that aren't on
 * screen, so a download only moves while ChruPipe is open; it carries on from
 * the last piece when the app comes back or the connection returns.
 */
import { downloadApi, extractorApi } from '../api/client'
import type { MusicTrack } from '../types'
import { pickAudioStream, proxyMediaUrl } from '../utils/playback'
import { deleteItem, getItem, listItems, putItem, resetItem, savePiece } from './db'
import { exactLength, fitsOnPhone, pickPhoneStreams, pieceRange, totalSize } from './helpers'
import { hideItem, refreshEstimate, refreshOffline, showItem, useOfflineStore } from './useOfflineStore'
import { isActive, offlineKey, type OfflineItem, type VideoQuality } from './types'

/** Songs come from YouTube, which answers small ranges right away */
const SONG_PIECE_BYTES = 1024 * 1024
/** Videos come from ChruPipe's own server */
const VIDEO_PIECE_BYTES = 4 * 1024 * 1024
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

let running = false
let current: { key: string; abort: AbortController } | null = null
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
    current?.abort.abort()
    useOfflineStore.setState({ items: {}, loaded: false })
  }
  if (!user) return
  listen()
  void refreshOffline().then(kick)
}

function listen() {
  if (listening) return
  listening = true
  window.addEventListener('online', kick)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return
    void refreshEstimate()
    if (running) void keepScreenOn()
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

/** Saves these songs on the phone (songs already there or on their way are skipped) */
export async function saveSongs(tracks: MusicTrack[]): Promise<number> {
  const { owner, items } = useOfflineStore.getState()
  if (owner == null) return 0
  let added = 0
  let at = Date.now()
  for (const track of tracks) {
    const existing = items[offlineKey(owner, 'song', track.id)]
    if (existing && existing.status !== 'failed') continue
    const item = newItem({
      kind: 'song', id: track.id, title: track.title, artist: track.artist,
      duration: track.duration, thumbnailUrl: track.thumbnailUrl, track,
      addedAt: at++, // keeps the list's order
    }, owner)
    await resetItem(item)
    showItem(item)
    added++
  }
  if (added > 0) {
    void askToKeep()
    kick()
  }
  return added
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
  showItem(item)
  void askToKeep()
  kick()
}

/** Removes from the phone (or stops downloading) */
export async function removeSaved(key: string): Promise<void> {
  if (current?.key === key) current.abort.abort()
  const item = await getItem(key).catch(() => undefined)
  if (item?.serverDownloadId) void downloadApi.delete(item.serverDownloadId).catch(() => {})
  await deleteItem(key)
  hideItem(key)
  void refreshEstimate()
}

/** Tries a failed download again */
export async function retrySaved(key: string): Promise<void> {
  const item = await getItem(key)
  if (!item || item.status !== 'failed') return
  const fresh: OfflineItem = { ...item, status: 'queued', error: undefined, attempts: 0 }
  await putItem(fresh)
  showItem(fresh)
  kick()
}

// ── The work ────────────────────────────────────────────────

/** Starts working through the list, unless already at it */
export function kick() {
  clearTimeout(retryTimer)
  if (!running) void run()
}

async function run() {
  running = true
  try {
    for (;;) {
      const owner = useOfflineStore.getState().owner
      if (owner == null || navigator.onLine === false) break
      const next = (await listItems(owner)).find(i => isActive(i.status))
      if (!next) break
      void keepScreenOn()
      const keepGoing = await work(next)
      if (!keepGoing) {
        retryTimer = setTimeout(kick, RETRY_AFTER_MS)
        break
      }
    }
  } catch {
    retryTimer = setTimeout(kick, RETRY_AFTER_MS)
  } finally {
    running = false
    void letScreenSleep()
    void refreshEstimate()
  }
}

/** Saves one item; false means stop for now (no connection) */
async function work(start: OfflineItem): Promise<boolean> {
  const abort = new AbortController()
  current = { key: start.key, abort }
  let item = start
  try {
    item = start.kind === 'song' ? await fetchSong(item, abort.signal) : await fetchVideo(item, abort.signal)
    const done: OfflineItem = { ...item, status: 'done', error: undefined, attempts: 0, finishedAt: Date.now() }
    await putItem(done)
    showItem(done)
    if (done.serverDownloadId) void downloadApi.delete(done.serverDownloadId).catch(() => {})
    return true
  } catch (e) {
    if (abort.signal.aborted) return true // removed, or the profile changed
    console.warn(`Couldn't save ${start.key} on this phone:`, e)
    // Removed while a request was on its way
    const latest = await getItem(item.key).catch(() => undefined)
    if (!latest) return true
    item = latest
    if (e instanceof GiveUp) {
      await fail(item, e.message)
      return true
    }
    if (isConnectionProblem(e)) return false
    // The server's copy of a video went away: make it again
    if (e instanceof HttpError && e.status === 404 && item.kind === 'video') {
      item = { ...item, serverDownloadId: undefined, preparedBytes: 0, bytes: 0, total: 0, pieces: 0, status: 'queued' }
    }
    const attempts = item.attempts + 1
    if (attempts >= MAX_ATTEMPTS) {
      await fail(item, item.kind === 'song' ? "Couldn't download this song" : "Couldn't download this video")
      return true
    }
    const again: OfflineItem = { ...item, attempts }
    if (again.pieces === 0) await resetItem(again)
    else await putItem(again)
    showItem(again)
    return true
  } finally {
    if (current?.abort === abort) current = null
  }
}

async function fail(item: OfflineItem, error: string) {
  if (item.serverDownloadId) void downloadApi.delete(item.serverDownloadId).catch(() => {})
  // Keep nothing half-saved: a retry starts over
  const failed: OfflineItem = {
    ...item, status: 'failed', error, bytes: 0, total: 0, pieces: 0, serverDownloadId: undefined, preparedBytes: 0,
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

async function fetchSong(item: OfflineItem, signal: AbortSignal): Promise<OfflineItem> {
  const link = async () => {
    const stream = await extractorApi.getStreamById(item.id)
    const audio = pickAudioStream(stream)
    if (!audio) throw new GiveUp('This song has no sound to save')
    const exact = exactLength(audio.url)
    if (exact > 0) item = { ...item, duration: exact }
    return proxyMediaUrl(audio.url)
  }
  item = await saveCover(item)
  const url = await link() // also sets the exact length
  return fetchPieces(item, url, SONG_PIECE_BYTES, signal, link)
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
    item = { ...item, serverDownloadId: started.id, status: 'preparing', preparedBytes: 0 }
    await putItem(item)
    showItem(item)
  }

  // Wait for the server to make the file
  for (;;) {
    if (signal.aborted) throw new DOMException('Stopped', 'AbortError')
    let status
    try {
      status = await downloadApi.getById(item.serverDownloadId!)
    } catch (e) {
      const code = (e as { response?: { status?: number } })?.response?.status
      if (code === 404) throw new HttpError(404)
      throw e
    }
    if (status.status === 'COMPLETED') break
    if (status.status === 'FAILED' || status.status === 'PAUSED') {
      throw new GiveUp("The server couldn't get this video from YouTube")
    }
    if (status.downloadedBytes !== item.preparedBytes) {
      item = { ...item, preparedBytes: status.downloadedBytes }
      showItem(item)
    }
    await sleep(PREPARE_POLL_MS, signal)
  }
  return fetchPieces(item, downloadApi.getPlayUrl(item.serverDownloadId!), VIDEO_PIECE_BYTES, signal)
}

/** Copies the file piece by piece, starting after the pieces already saved */
async function fetchPieces(
  start: OfflineItem,
  firstUrl: string,
  pieceBytes: number,
  signal: AbortSignal,
  freshLink?: () => Promise<string>,
): Promise<OfflineItem> {
  let item: OfflineItem = { ...start, status: 'downloading' }
  await putItem(item)
  showItem(item)
  let url = firstUrl
  let refreshed = false
  while (item.total === 0 || item.bytes < item.total) {
    const response = await fetch(url, { headers: { Range: pieceRange(item.bytes, pieceBytes) }, signal })
    // Song links expire after a few hours: get a new one once
    if ((response.status === 403 || response.status === 410) && freshLink && !refreshed) {
      refreshed = true
      url = await freshLink()
      continue
    }
    if (response.status === 416 && item.total > 0) break // already whole
    if (!response.ok) throw new HttpError(response.status)
    if (response.status === 200 && item.bytes > 0) {
      // The server sent the whole file again instead of the next piece
      throw new Error('Range not supported')
    }
    const total = totalSize(response.status, response.headers.get('content-range'), Number(response.headers.get('content-length')) || 0)
    if (item.total === 0 && total > 0) {
      const estimate = await navigator.storage?.estimate?.().catch(() => null)
      if (!fitsOnPhone(total - item.bytes, estimate ?? null)) {
        throw new GiveUp('Not enough space on this phone. Remove some downloads and try again.')
      }
    }
    const data = await response.blob()
    if (data.size === 0) break
    item = await savePiece({
      ...item,
      total: total || item.total,
      mimeType: item.mimeType || data.type || response.headers.get('content-type') || '',
    }, data)
    showItem(item)
    if (response.status === 200) break // the whole file came at once
  }
  if (item.bytes < 16_000) throw new Error('Too small to be a real file')
  return item
}

/** Keeps a copy of the cover so it shows with no connection */
async function saveCover(item: OfflineItem): Promise<OfflineItem> {
  if (item.cover || !item.thumbnailUrl) return item
  try {
    const response = await fetch(proxyMediaUrl(item.thumbnailUrl))
    if (!response.ok) return item
    const cover = await response.blob()
    if (!cover.type.startsWith('image/') || cover.size > 2_000_000) return item
    const updated = { ...item, cover }
    await putItem(updated)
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
    if (!running) { void lock.release(); return }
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
  isConnectionProblem,
  busy: () => running,
  stop: () => { clearTimeout(retryTimer); current?.abort.abort() },
}
