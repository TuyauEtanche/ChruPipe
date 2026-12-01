/**
 * The Music player engine: one <audio> element for the whole app, so music
 * keeps playing while you browse, plus lock-screen controls (Media Session).
 *
 * iPhone notes: Safari only lets a page start sound from a tap, and loading a
 * song's link takes a moment, after which the tap no longer counts. So the
 * first tap "primes" the audio element by starting it right away (on a tiny
 * silent sound); from then on the element may play songs by itself,
 * including the next song in the queue with the screen locked.
 *
 * With the screen locked, iOS keeps playing what the audio element already
 * has but often won't fetch more, so a seek or the next song would hang in
 * silence. So each song is downloaded whole into memory and played from
 * there, and the next one is downloaded while the current one plays.
 *
 * Songs saved on the phone (src/offline) play from there instead, with no
 * connection needed.
 */
import { extractorApi, musicApi } from '../api/client'
import { fetchSponsorSegments } from '../api/sponsorblock'
import { useAppStore } from '../store/useAppStore'
import { pickAudioStream, proxyMediaUrl } from '../utils/playback'
import type { MusicTrack } from '../types'
import { selectCurrentTrack, useMusicStore, type SidePanel } from './useMusicStore'
import { clampVolume, nextPanel } from './desktop'
import { musicLog } from './diagnostics'
import { savedSongFile } from '../offline/files'
import {
  addRecent, insertAfter, nextIndex, previousIndex, QUEUE_LIMIT,
  radioAdditions, removeAt, shuffleUpcoming, songsToKeep,
} from './queue'

/** 44-byte silent WAV, used to unlock the audio element on the first tap */
const SILENT = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA='
/** Song links stop working after a while; fetch a fresh one after this */
const LINK_MAX_AGE_MS = 10 * 60_000
/** "Previous" restarts the song instead after this many seconds */
const RESTART_AFTER_S = 3
/** Wait this long for a song's download before streaming it instead */
const DOWNLOAD_WAIT_MS = 6000

const get = useMusicStore.getState
const set = useMusicStore.setState

let audio: HTMLAudioElement | null = null
let primed = false
let loadedId: string | null = null
let loadToken = 0
let retried = false
let skipSegments: { start: number; end: number }[] = []
let lastPositionUpdate = 0
let lastResumeSave = 0
const links = new Map<string, { url: string; at: number }>()
/** Songs downloaded into memory: song id → blob: link */
const downloaded = new Map<string, string>()
const downloading = new Map<string, Promise<string>>()
/** Each song's exact length from YouTube (seconds), see realDuration() */
const lengths = new Map<string, number>()
/** The song whose real end was already handled (see onTimeUpdate) */
let endedAtRealEnd: string | null = null

/** A seek happened while the page was hidden (screen locked) */
let seekedWhileHidden = false
let lastTick = 0

/** Short description of the audio element's state, for the diagnostics log */
function state(a: HTMLAudioElement): Record<string, unknown> {
  const src = a.src.startsWith('blob:') ? 'memory' : a.src === SILENT ? 'silent' : a.src ? 'stream' : 'none'
  return {
    t: a.currentTime, d: a.duration, paused: a.paused, rs: a.readyState, ns: a.networkState,
    src, hidden: document.hidden,
  }
}

function el(): HTMLAudioElement {
  if (audio) return audio
  const a = new Audio()
  a.preload = 'auto'
  a.setAttribute('playsinline', '')
  for (const name of ['play', 'playing', 'pause', 'waiting', 'stalled', 'seeking', 'seeked', 'ended',
    'emptied', 'loadedmetadata', 'canplaythrough', 'abort'] as const) {
    a.addEventListener(name, () => musicLog(name, state(a)))
  }
  a.addEventListener('error', () => musicLog('error', { code: a.error?.code ?? '?', message: a.error?.message ?? '', ...state(a) }))
  a.addEventListener('play', () => {
    if (a.src === SILENT) return
    set({ playing: true, needsTap: false })
    registerLockScreenButtons()
    // One thing at a time: pause any video that's playing
    document.querySelectorAll('video').forEach(v => { if (!v.paused) v.pause() })
    updatePositionState()
  })
  a.addEventListener('pause', () => {
    if (a.src === SILENT) return
    set({ playing: false, resumeAt: a.currentTime })
    updatePositionState()
  })
  a.addEventListener('waiting', () => set({ loading: true }))
  a.addEventListener('playing', () => set({ loading: false }))
  a.addEventListener('canplay', () => set({ loading: false }))
  a.addEventListener('durationchange', () => {
    const real = realDuration()
    if (real > 0) set({ duration: real })
    updatePositionState()
  })
  a.addEventListener('seeked', updatePositionState)
  a.addEventListener('timeupdate', onTimeUpdate)
  a.addEventListener('ended', () => { if (a.src !== SILENT) void next(true) })
  a.addEventListener('error', onError)
  a.volume = clampVolume(get().volume)
  audio = a
  return a
}

/** Call at the very start of a tap that should start sound (see the iPhone notes) */
function prime() {
  if (primed) return
  primed = true
  const a = el()
  if (!a.src) {
    a.src = SILENT
    a.play().catch(() => {})
  }
}

function onTimeUpdate() {
  const a = el()
  const now = Date.now()
  // Skip non-music parts of music videos (SponsorBlock "music_offtopic")
  const t = a.currentTime
  const real = realDuration()
  // The file says it's longer than the song really is (Safari doubles the
  // length of YouTube's audio files): end the song at its real length
  if (loadedId && real > 0 && Number.isFinite(a.duration) && a.duration > real + 2 && t >= real - 0.15) {
    if (endedAtRealEnd !== loadedId) {
      endedAtRealEnd = loadedId
      musicLog('reached real end', { real, fileSays: a.duration })
      void next(true)
    }
    return
  }
  const segment = skipSegments.find(s => t >= s.start && t < s.end - 0.5)
  if (segment) {
    if (segment.end >= real - 1) { void next(true); return }
    a.currentTime = segment.end
  }
  if (now - lastPositionUpdate > 250) {
    lastPositionUpdate = now
    set({ position: t })
  }
  if (now - lastResumeSave > 5000) {
    lastResumeSave = now
    set({ resumeAt: t })
  }
  if (now - lastTick > 15_000) {
    lastTick = now
    musicLog('tick', state(a))
  }
}

function onError() {
  const a = el()
  if (!a.src || a.src === SILENT || !loadedId) return
  const track = selectCurrentTrack(get())
  if (!track || track.id !== loadedId) return
  // Most often an expired link: try once more with a fresh one
  if (!retried) {
    retried = true
    links.delete(track.id)
    const bad = downloaded.get(track.id)
    if (bad) { URL.revokeObjectURL(bad); downloaded.delete(track.id) }
    void load(track, true, a.currentTime || get().resumeAt)
    return
  }
  set({ error: "Couldn't play this song", loading: false, playing: false })
  // Move on after a moment, like other music apps
  setTimeout(() => {
    if (selectCurrentTrack(get())?.id === track.id && get().error) void next(true)
  }, 2500)
}

async function songLink(id: string): Promise<string> {
  const cached = links.get(id)
  if (cached && Date.now() - cached.at < LINK_MAX_AGE_MS) return cached.url
  const stream = await extractorApi.getStreamById(id)
  const audioStream = pickAudioStream(stream)
  if (!audioStream) throw new Error('No audio')
  // YouTube's links carry the exact length (dur=226.413)
  const exact = Number(new URL(audioStream.url, location.href).searchParams.get('dur'))
  lengths.set(id, exact > 0 ? exact : stream.duration)
  const url = proxyMediaUrl(audioStream.url)
  links.set(id, { url, at: Date.now() })
  return url
}

/** Size of each piece a song is downloaded in */
const PIECE_BYTES = 1024 * 1024

/**
 * Downloads a file in 1 MB pieces. YouTube answers requests for a range of
 * bytes right away, but can leave a request for the whole file hanging.
 */
async function fetchInPieces(url: string): Promise<Blob> {
  const parts: ArrayBuffer[] = []
  let type = ''
  let position = 0
  let total = Infinity
  while (position < total) {
    const response = await fetch(url, { headers: { Range: `bytes=${position}-${position + PIECE_BYTES - 1}` } })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const part = await response.arrayBuffer()
    type ||= response.headers.get('content-type') ?? ''
    const range = response.headers.get('content-range')
    // A server that ignores ranges sends everything at once
    total = response.status === 206 && range ? Number(range.split('/')[1]) : part.byteLength
    if (!Number.isFinite(total) || part.byteLength === 0) {
      if (part.byteLength > 0) parts.push(part)
      break
    }
    parts.push(part)
    position += part.byteLength
  }
  return new Blob(parts, type ? { type } : undefined)
}

/** Downloads the whole song into memory; resolves to a blob: link */
function download(id: string): Promise<string> {
  const ready = downloaded.get(id)
  if (ready) return Promise.resolve(ready)
  const pending = downloading.get(id)
  if (pending) return pending
  const job = (async () => {
    const saved = await savedSongFile(id).catch(() => null)
    if (saved) {
      if (saved.duration > 0) lengths.set(id, saved.duration)
      musicLog('from phone', { song: id })
      downloaded.set(id, saved.url)
      freeOldSongs()
      return saved.url
    }
    let lastError: unknown
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        if (attempt > 0) links.delete(id) // maybe an expired link
        const started = Date.now()
        const blob = await fetchInPieces(await songLink(id))
        if (blob.size < 16_000) throw new Error('Too small to be a song')
        musicLog('downloaded', { song: id, MB: blob.size / 1e6, ms: Date.now() - started, type: blob.type })
        const url = URL.createObjectURL(blob)
        downloaded.set(id, url)
        freeOldSongs()
        return url
      } catch (e) {
        lastError = e
        musicLog('download failed', { song: id, error: String(e) })
      }
    }
    throw lastError
  })()
  downloading.set(id, job)
  job.then(() => downloading.delete(id), () => downloading.delete(id))
  return job
}

/** Frees downloaded songs that aren't playing, next or previous */
function freeOldSongs() {
  const { queue, index, repeat } = get()
  const keep = songsToKeep(queue, index, repeat, loadedId)
  for (const [id, url] of downloaded) {
    if (keep.has(id) || audio?.src === url) continue
    URL.revokeObjectURL(url)
    downloaded.delete(id)
  }
}

/**
 * Where to play a song from: its download when ready (or within a few
 * seconds), otherwise straight from the server while the download goes on.
 */
async function songSource(id: string): Promise<string> {
  const ready = downloaded.get(id)
  if (ready) return ready
  const job = download(id)
  const timeout = new Promise<null>(resolve => setTimeout(() => resolve(null), DOWNLOAD_WAIT_MS))
  const url = await Promise.race([job.catch(() => null), timeout])
  return url ?? songLink(id)
}

/** Loads the song into the audio element, and starts it when `play` */
async function load(track: MusicTrack, play: boolean, startAt = 0) {
  const token = ++loadToken
  loadedId = track.id
  endedAtRealEnd = null
  if (startAt === 0) retried = false
  skipSegments = []
  set({ loading: true, error: null, position: startAt, duration: track.duration || 0, needsTap: false })
  setMetadata(track)
  // Restart the lock screen's timer now; otherwise it keeps counting on from
  // the previous song until the new one has loaded
  resetPositionState(track, startAt)
  if (play) set(s => ({ recent: addRecent(s.recent, track) }))
  musicLog('load', { song: track.id, play, startAt, hidden: document.hidden })
  try {
    const started = Date.now()
    const url = retried ? await songLink(track.id) : await songSource(track.id)
    musicLog('source', { song: track.id, from: url.startsWith('blob:') ? 'memory' : 'stream', ms: Date.now() - started })
    if (token !== loadToken) return
    const a = el()
    a.src = url
    if (startAt > 0) {
      a.addEventListener('loadedmetadata', () => { a.currentTime = startAt }, { once: true })
    }
    if (play) await tryPlay()
    else set({ loading: false })
  } catch {
    if (token !== loadToken) return
    set({ error: "Couldn't load this song", loading: false, playing: false })
    if (play) setTimeout(() => { if (loadToken === token) void next(true) }, 2500)
    return
  }
  void loadSkipSegments(track.id, token)
  void prefetchNext()
  void extendWithRadioIfLast()
}

async function tryPlay() {
  try {
    await el().play()
  } catch (e) {
    musicLog('play refused', { name: (e as DOMException)?.name ?? '?', message: (e as Error)?.message ?? '', hidden: document.hidden })
    // iPhone: no tap behind this play; wait for one
    if ((e as DOMException)?.name === 'NotAllowedError') set({ needsTap: true, playing: false, loading: false })
  }
}

async function loadSkipSegments(id: string, token: number) {
  const prefs = useAppStore.getState()
  if (!prefs.musicSkipNonMusic) return
  const segments = await fetchSponsorSegments(id, ['music_offtopic'])
  if (token !== loadToken) return
  skipSegments = segments.map(s => ({ start: s.startTime, end: s.endTime }))
}

/** Fetches the next song's link ahead of time, so it starts right away */
async function prefetchNext() {
  const { queue, index, repeat } = get()
  const n = nextIndex(queue.length, index, repeat, false)
  if (n >= 0 && n !== index) await download(queue[n].id).catch(() => {})
  freeOldSongs()
}

/**
 * With autoplay on (Settings → Player), when the last song of the queue
 * starts, similar songs are added after it so the music never stops.
 */
async function extendWithRadioIfLast() {
  const { queue, index, repeat, radioLoading } = get()
  if (!useAppStore.getState().autoplay || repeat !== 'off' || radioLoading) return
  if (index < 0 || index !== queue.length - 1) return
  await addRadio(queue[index].id)
}

async function addRadio(seedId: string, replaceUpcoming = false): Promise<number> {
  set({ radioLoading: true })
  try {
    const radio = await musicApi.radio(seedId)
    let added = 0
    set(s => {
      const base = replaceUpcoming ? s.queue.slice(0, s.index + 1) : s.queue
      const additions = radioAdditions(base, s.index, radio)
      added = additions.length
      return { queue: [...base, ...additions].slice(0, QUEUE_LIMIT) }
    })
    void prefetchNext()
    return added
  } catch {
    return 0
  } finally {
    set({ radioLoading: false })
  }
}

// ── Lock screen and Control Center ──────────────────────────

function setMetadata(track: MusicTrack) {
  if (!('mediaSession' in navigator)) return
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: track.artist,
      artwork: track.thumbnailUrl ? [{ src: track.thumbnailUrl, sizes: '544x544' }] : [],
    })
  } catch { /* old browsers */ }
}

function resetPositionState(track: MusicTrack, position: number) {
  if (!('mediaSession' in navigator) || !navigator.mediaSession.setPositionState) return
  try {
    if (track.duration > 0) {
      navigator.mediaSession.setPositionState({ duration: track.duration, position: Math.min(position, track.duration), playbackRate: 1 })
    } else {
      navigator.mediaSession.setPositionState()
    }
  } catch { /* ignore */ }
}

/**
 * How long the playing song really is. YouTube's own length wins when the
 * audio file reports something much longer: Safari reads YouTube's audio
 * files as twice their length, then plays silence for the second half.
 */
function realDuration(): number {
  const track = selectCurrentTrack(get())
  const known = (loadedId && lengths.get(loadedId)) || (track && track.id === loadedId ? track.duration : 0) || 0
  const reported = audio && Number.isFinite(audio.duration) ? audio.duration : 0
  if (known > 0 && (reported <= 0 || reported > known + 2)) return known
  return reported || known
}

function updatePositionState() {
  if (!audio || !('mediaSession' in navigator) || !navigator.mediaSession.setPositionState) return
  const duration = realDuration()
  if (!Number.isFinite(duration) || duration <= 0) return
  try {
    navigator.mediaSession.setPositionState({
      duration,
      position: Math.min(audio.currentTime, duration),
      playbackRate: audio.playbackRate || 1,
    })
  } catch { /* ignore */ }
}

/**
 * Safety net: after a seek with the screen locked, iPhones have been seen to
 * keep the time running with no sound, even once unlocked. Coming back to
 * the page then reloads the song at the same spot.
 */
function healAfterHiddenSeek() {
  if (!seekedWhileHidden || !audio || !loadedId) return
  seekedWhileHidden = false
  const a = audio
  if (a.paused || !a.src || a.src === SILENT) return
  const at = a.currentTime
  const src = a.src
  musicLog('reload after locked seek', { at })
  a.addEventListener('loadedmetadata', () => { a.currentTime = at }, { once: true })
  a.src = src
  void tryPlay()
}

let initialized = false

/** Sets up the lock-screen buttons and the music/video hand-off; call once */
export function initMusicPlayer() {
  if (initialized) return
  initialized = true
  musicLog('start', { ua: navigator.userAgent.slice(0, 120) })
  document.addEventListener('visibilitychange', () => {
    musicLog(document.hidden ? 'screen hidden' : 'screen visible', audio ? state(audio) : undefined)
    if (!document.hidden) healAfterHiddenSeek()
  })
  window.addEventListener('pagehide', () => musicLog('pagehide'))
  window.addEventListener('pageshow', () => musicLog('pageshow'))
  document.addEventListener('freeze', () => musicLog('freeze'))
  document.addEventListener('resume', () => musicLog('resume'))
  // A video started playing: pause the music
  document.addEventListener('play', e => {
    if (audio && e.target !== audio && e.target instanceof HTMLVideoElement && !audio.paused) audio.pause()
  }, true)
  registerLockScreenButtons()
}

let buttonsLogged = false

/**
 * The lock screen's buttons. Registered again each time a song starts:
 * some iPhones forget them when the audio changes and fall back to their
 * own ±10 s buttons.
 */
function registerLockScreenButtons() {
  if (!('mediaSession' in navigator)) {
    if (!buttonsLogged) musicLog('lock screen: not supported')
    buttonsLogged = true
    return
  }
  const handlers: [MediaSessionAction, MediaSessionActionHandler | null][] = [
    ['play', () => { void toggle(true) }],
    ['pause', () => { el().pause() }],
    ['nexttrack', () => { void next(false) }],
    ['previoustrack', () => { void previous() }],
    ['seekto', d => { if (d.seekTime != null) seek(d.seekTime) }],
    // No ±10 s: iPhones show those instead of previous/next song when offered
    ['seekforward', null],
    ['seekbackward', null],
  ]
  const refused: string[] = []
  for (const [action, handler] of handlers) {
    const logged: MediaSessionActionHandler | null = handler && (d => {
      musicLog(`lock screen: ${action}`, d.seekTime != null ? { to: d.seekTime, fast: d.fastSeek ?? false } : undefined)
      handler(d)
    })
    try { navigator.mediaSession.setActionHandler(action, logged) } catch { refused.push(action) }
  }
  if (!buttonsLogged) {
    buttonsLogged = true
    musicLog('lock screen buttons set', refused.length ? { refused: refused.join(',') } : undefined)
  }
}

// ── What the buttons call ───────────────────────────────────

/** Plays these songs, starting at `start`; the queue becomes this list */
export function playTracks(tracks: MusicTrack[], start = 0) {
  if (tracks.length === 0) return
  prime()
  const index = Math.min(Math.max(start, 0), tracks.length - 1)
  let queue = tracks.slice(0, QUEUE_LIMIT)
  if (get().shuffle) queue = shuffleUpcoming(queue, index)
  set({ queue, index, resumeAt: 0 })
  void load(queue[index], true)
}

/** Plays one song (from search) followed by similar songs, like YouTube Music */
export function playSong(track: MusicTrack) {
  playTracks([track])
  void addRadio(track.id, true)
}

/** Starts a radio from this song: it plays now, similar songs follow */
export function startRadio(track: MusicTrack) {
  const current = selectCurrentTrack(get())
  if (current?.id === track.id) {
    void addRadio(track.id, true)
    return
  }
  playSong(track)
}

export function playNext(track: MusicTrack) {
  const { queue, index } = get()
  if (queue.length === 0 || index < 0) return playTracks([track])
  set({ queue: insertAfter(queue, index, [track]) })
  void prefetchNext()
}

export function addToQueue(track: MusicTrack) {
  const { queue, index } = get()
  if (queue.length === 0 || index < 0) return playTracks([track])
  set({ queue: [...queue, track].slice(0, QUEUE_LIMIT) })
}

/** Play/pause; `forcePlay` only plays */
export async function toggle(forcePlay = false) {
  const track = selectCurrentTrack(get())
  if (!track) return
  prime()
  const a = el()
  if (loadedId !== track.id || !a.src || a.src === SILENT) {
    await load(track, true, get().resumeAt)
    return
  }
  if (a.paused || forcePlay) {
    set({ error: null })
    await tryPlay()
  } else {
    a.pause()
  }
}

export async function next(auto = false) {
  const { queue, index, repeat } = get()
  let n = nextIndex(queue.length, index, repeat, auto)
  musicLog('next', { auto, from: index, to: n, length: queue.length, hidden: document.hidden })
  if (n < 0 && auto && useAppStore.getState().autoplay && queue.length > 0) {
    // Out of songs: add similar ones and keep going
    const added = await addRadio(queue[queue.length - 1].id)
    if (added > 0) n = index + 1
  }
  if (n < 0) {
    // End of the queue: stop at the start of the last song
    const a = el()
    a.pause()
    a.currentTime = 0
    set({ playing: false, resumeAt: 0, position: 0 })
    return
  }
  if (!auto) prime()
  set({ index: n, resumeAt: 0 })
  const track = get().queue[n]
  if (n === index && loadedId === track.id) {
    // Repeat one
    endedAtRealEnd = null
    el().currentTime = 0
    await tryPlay()
    return
  }
  await load(track, true)
}

export async function previous() {
  const a = el()
  if (loadedId && a.currentTime > RESTART_AFTER_S) {
    seek(0)
    return
  }
  const { queue, index, repeat } = get()
  const p = previousIndex(queue.length, index, repeat)
  if (p < 0) { seek(0); return }
  prime()
  set({ index: p, resumeAt: 0 })
  await load(queue[p], true)
}

export function jumpTo(i: number) {
  const { queue } = get()
  if (i < 0 || i >= queue.length) return
  prime()
  set({ index: i, resumeAt: 0 })
  void load(queue[i], true)
}

export function removeFromQueue(i: number) {
  const { queue, index, playing } = get()
  const removingCurrent = i === index
  const result = removeAt(queue, index, i)
  set({ queue: result.queue, index: result.index })
  if (!removingCurrent) return
  const track = selectCurrentTrack(get())
  if (track) void load(track, playing)
  else clearQueue()
}

export function clearQueue() {
  loadToken++
  loadedId = null
  if (audio) {
    audio.pause()
    audio.removeAttribute('src')
    audio.load()
  }
  set({ queue: [], index: -1, playing: false, position: 0, duration: 0, resumeAt: 0, error: null, loading: false })
  for (const url of downloaded.values()) URL.revokeObjectURL(url)
  downloaded.clear()
  if ('mediaSession' in navigator) navigator.mediaSession.metadata = null
}

export function seek(seconds: number) {
  const a = el()
  if (!loadedId) { set({ resumeAt: Math.max(0, seconds), position: Math.max(0, seconds) }); return }
  const duration = realDuration() || get().duration
  if (document.hidden) seekedWhileHidden = true
  musicLog('seek', { to: seconds, hidden: document.hidden })
  a.currentTime = Math.min(Math.max(0, seconds), Math.max(0, duration - 0.25))
  set({ position: a.currentTime })
}

export function toggleShuffle() {
  const { shuffle, queue, index } = get()
  set(shuffle ? { shuffle: false } : { shuffle: true, queue: shuffleUpcoming(queue, index) })
  void prefetchNext()
}

export function cycleRepeat() {
  const order = { off: 'all', all: 'one', one: 'off' } as const
  set(s => ({ repeat: order[s.repeat] }))
}

export function setNowPlayingOpen(open: boolean) {
  set({ nowPlayingOpen: open })
}

/** Computers: the sound level, 0–1 */
export function setVolume(volume: number) {
  const v = clampVolume(volume)
  set({ volume: v })
  if (audio) audio.volume = v
}

/** Computers: show the song, the queue, or nothing in the panel on the right */
export function showPanel(panel: SidePanel) {
  set(s => ({ panel: nextPanel(s.panel, panel) }))
}

export function setConnectOpen(open: boolean) {
  set({ connectOpen: open })
}

type AirPlayAudio = HTMLAudioElement & { webkitShowPlaybackTargetPicker?: () => void }

/** Safari (iPhone, Mac) can send sound to AirPlay and Bluetooth speakers */
export function canPickSpeaker(): boolean {
  return typeof window !== 'undefined' && 'WebKitPlaybackTargetAvailabilityEvent' in window
}

/** Opens Safari's own speaker list (AirPlay, Bluetooth) for the music */
export function pickSpeaker() {
  const a = audio as AirPlayAudio | null
  a?.webkitShowPlaybackTargetPicker?.()
}
