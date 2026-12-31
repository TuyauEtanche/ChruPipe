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
 * Songs and episodes saved on the phone (src/offline) play from there instead,
 * with no connection needed.
 */
import { holdLockScreen, onLockScreenFree, releaseIfVideoGone, takeLockScreenForMusic, videoHoldsLockScreen } from './lockScreen'
import { ALL_SESSION_ACTIONS, plannedActions, plannedMetadata, type SessionAction } from './mediaSessionPlan'
import { extractorApi, musicApi } from '../api/client'
import { fetchSponsorSegments } from '../api/sponsorblock'
import { backTarget, mergeSkips, skipCategories, skippedText, sponsorSkips, type SkipRange } from './skipRules'
import { showMessage, useSnackbar } from '../components/ui/snackbarStore'
import { useAppStore } from '../store/useAppStore'
import { pickAudioStream, proxyMediaUrl } from '../utils/playback'
import type { MusicTrack } from '../types'
import { selectCurrentTrack, useMusicStore, type SidePanel } from './useMusicStore'
import { clampVolume, nextPanel } from './desktop'
import { musicLog } from './diagnostics'
import { keepPaused } from '../utils/pauseOnPurpose'
import { clear, onStateSent, register, startPlaying, stopPlaying, tookOver, unlock } from '../utils/leader'
import { savedSegments, savedSongFile } from '../offline/files'
import { onSavedSongRemoved } from '../offline/removed'
import {
  clampRate, effectiveRate, FORWARD_S, kindOf, nextRate, REWIND_S, skipTarget, type PlaybackKind, publisherAudioUrl, youtubeIdOf } from './playbackKind'
import {
  idleInterruption, interruptionEnded, interruptionStarted, intentChanged, pausedBySystem, type InterruptionState,
} from './interruption'
import { createSleepController } from './sleepTimer'
import { playbackProgress } from './playbackProgress'
import {
  freshRecovery, recordFailure, recovered, retryDelayMs, STALL_MS, type RecoveryState,
} from './streamRecovery'
import { audioPlaylistUrl, wantsAudioPlaylist } from './audioPlaylist'
import { probeRangeSupport } from './rangeProbe'
import { silentWavDataUrl } from './silentWav'
import { fetchInPieces } from './pieces'
import {
  addRecent, insertAfter, nextIndex, previousIndex, QUEUE_LIMIT,
  radioAdditions, removeAt, shuffleUpcoming, songsToKeep,
} from './queue'
import type { PlayFrom } from './playingFrom'

/**
 * A quarter second of silence as a WAV (used to unlock the audio element on the first tap). It has real
 * samples: the old 44-byte file with an empty data chunk was refused by Firefox ("Failed to open media",
 * error 4) and by Safari ("Media failed to decode", error 3).
 */
const SILENT = silentWavDataUrl()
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
/** The song the user just started: the first 'playing' event reports tap-to-sound time (P1) */
let firstPlay: { token: number; song: string; at: number; from: string; wait: string } | null = null
let retried = false
/** The parts the listener asked to hear in one track: kept while that track is loaded again (recovery, retry, Play) */
let heard: { trackId: string; ranges: { start: number; end: number }[] } = { trackId: '', ranges: [] }
/** The last message about a skip: only that one may be replaced by the next while it shows its button */
let skipMessageId = 0
let lastPositionUpdate = 0
let lastResumeSave = 0
const links = new Map<string, { url: string; at: number }>()
/** Songs downloaded into memory: song id → blob: link */
const downloaded = new Map<string, string>()
const downloading = new Map<string, Promise<string>>()
/** The way to stop each song download that is under way */
const downloadStops = new Map<string, AbortController>()
/**
 * A tapped song playing from the stream while its memory copy downloads. It
 * moves to the memory copy (same spot) only when needed: the stream stalls,
 * a seek happens with the screen locked, or the screen locks before the
 * stream has buffered to the end. `want` is the reason a switch is waiting
 * for the download to finish.
 */
let streamMusic: { id: string; token: number; want: string | null; failed?: boolean } | null = null
/** The element says it plays, from this time on; null once the time has really moved */
let movingFrom: number | null = null
let notMovingTimer: ReturnType<typeof setTimeout> | null = null
/** What was already tried to get this load's time moving: 0 nothing, 1 a pause and play, 2 a fresh link */
let startTries = 0
/** The element is changing over to the memory copy: its time is not the listener's position yet */
let swapping = false
/** How long a music stream may buffer before the memory copy takes over */
const MUSIC_STALL_MS = 2500
/** An iPhone can say it plays while the time stays put; after this long that is no longer a slow start */
const NOT_MOVING_MS = 2500
/** The same over AirPlay, where a start can take longer */
const NOT_MOVING_WIRELESS_MS = 10_000
/** Each song's exact length from YouTube (seconds), see realDuration() */
const lengths = new Map<string, number>()
/** Memory copies made from a publisher's file, see fromPublisher() */
const publisherCopies = new Set<string>()
/** Links made from a file saved on this device: they stop working when it is removed */
const deviceCopies = new Set<string>()
/** Times each saved file was removed, so a read that was under way isn't used */
const removals = new Map<string, number>()
/**
 * The source is a publisher's own file. The feed's length often leaves out the ads put into it, so only the file's
 * length counts.
 */
function fromPublisher(src: string): boolean {
  return publisherCopies.has(src) || src.includes('/api/podcasts/episodes/')
}
/** The song whose real end was already handled (see onTimeUpdate) */
let endedAtRealEnd: string | null = null

/**
 * What's really inside the audio element, for saving episode progress. Unlike
 * loadedId it only changes once the new source is attached (and, when
 * resuming, positioned), so a leftover time from the previous song is never
 * saved against the new one.
 */
let attached: { id: string; kind: PlaybackKind } | null = null
/** Marked as played by hand: its time is not recorded again until it is played, sought or loaded again */
let finished: string | null = null
let lastProgressRecord = 0

/**
 * Podcasts that aren't saved on the phone stream: the audio element plays the
 * server's link directly (the browser fetches ranges as needed) instead of the whole file being
 * downloaded into memory like songs. These track dropped-connection recovery.
 */
let recovery: RecoveryState = freshRecovery()
let recoveringId: string | null = null
let recoveryInFlight = false
/** +1 when a waiting recovery is called off */
let recoveryGen = 0
/** The load a recovery started (its token), while it may still start playing */
let recoveryLoad = -1
/** Episodes whose copy on the phone failed once: streamed instead while the server can be reached */
const badSaved = new Set<string>()
/** How long the phone's storage may take to hand over a saved episode before it is streamed instead */
const SAVED_WAIT_MS = 4000
/** Where the listener is in a streamed episode: browsers can reset currentTime to 0 when a seek's request fails */
let streamPos = 0
let stallTimer: ReturnType<typeof setTimeout> | null = null
let streamResolver: ((track: MusicTrack) => Promise<string>) | null = null

/** Audio interruptions (phone call etc.), see interruption.ts */
let interruption: InterruptionState = idleInterruption()
/** pause() was called on purpose and its 'pause' event hasn't arrived yet */
let pauseOnPurpose = false
let resuming = false
let interruptionSession: EventTarget | null = null
/** Something was really heard since the page opened: a queue left from an earlier visit is nobody else's business */
let heardSinceOpen = false
const playerListeners = new Set<(event: PlayerEvent) => void>()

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

/**
 * Whether the person wants sound. A deliberate pause clears it, and anything that would start sound after a wait
 * (a lookup, a recovery, a retry) reads it first.
 */
let wantPlay = false
/** The load that is still looking for its source, or -1 */
let loadingToken = -1

/** Pauses because the user (or the app: sleep timer, end of queue, video) asked to; never auto-resumed after an interruption */
function pauseDeliberately() {
  const a = el()
  interruption = intentChanged(interruption)
  wantPlay = false
  if (!a.paused) pauseOnPurpose = true
  stopPlaying(a, { meant: false })
}

/** Another player is about to start: also holds back sound still on its way (a lookup, a recovery) */
function yieldToAnother() {
  if (audio && (!audio.paused || loadingToken === loadToken || recoveryInFlight)) pauseDeliberately()
}

onStateSent(() => { if (audio && !videoHoldsLockScreen()) updatePositionState() })

function el(): HTMLAudioElement {
  if (audio) return audio
  const a = new Audio()
  a.preload = 'auto'
  a.setAttribute('playsinline', '')
  register(a, { onYield: yieldToAnother })
  for (const name of ['play', 'playing', 'pause', 'waiting', 'stalled', 'seeking', 'seeked', 'ended',
    'emptied', 'loadedmetadata', 'canplaythrough', 'abort'] as const) {
    a.addEventListener(name, () => musicLog(name, state(a)))
  }
  a.addEventListener('playing', () => {
    if (a.src === SILENT) return
    heardSinceOpen = true
    // Sound is back: a switch that waited only for a stall before anything was heard is no longer needed.
    // Hidden-screen and seek reasons stay; a new stall asks again.
    if (streamMusic?.want === 'stream stalled' && streamMusic.token === loadToken) {
      musicLog('switch to memory dropped', { song: streamMusic.id, reason: 'playing' })
      streamMusic.want = null
    }
    if (!firstPlay || firstPlay.token !== loadToken) return
    musicLog('first playing', { song: firstPlay.song, msSinceLoad: Date.now() - firstPlay.at, from: firstPlay.from, wait: firstPlay.wait })
    firstPlay = null
    void prefetchNext() // held back until the tapped song was audible
  })
  a.addEventListener('error', () => musicLog('error', { code: a.error?.code ?? '?', message: a.error?.message ?? '', ...state(a) }))
  a.addEventListener('play', () => {
    if (a.src === SILENT) return
    tookOver(a) // a start from outside the app; after our own, nothing is left to do
    pauseOnPurpose = false
    // Started from outside the app. Not when a pause has already followed: this event arrives late.
    if (!a.paused) wantPlay = true
    finished = null
    interruption = intentChanged(interruption)
    set({ playing: true, needsTap: false })
    if (videoHoldsLockScreen()) {
      takeLockScreenForMusic()
      const track = selectCurrentTrack(get())
      if (track) setMetadata(track)
    }
    registerLockScreenButtons()
    // A locked video's sound that hasn't started is marked too, so coming back doesn't start the video over the song
    document.querySelectorAll<HTMLMediaElement>('audio[data-video-sound]').forEach(media => {
      if (media.paused) keepPaused(media)
    })
    updatePositionState()
  })
  a.addEventListener('pause', () => {
    if (a.src === SILENT) return
    if (pauseOnPurpose) pauseOnPurpose = false
    else interruption = pausedBySystem(interruption, Date.now())
    // While the next track is looked up the element still holds the last one: its time is not the new one's
    set({ playing: false, ...(attached && attached.id === selectCurrentTrack(get())?.id ? { resumeAt: a.currentTime } : {}) })
    saveProgress(true)
    updatePositionState()
  })
  a.addEventListener('waiting', () => { if (a.src !== SILENT) set({ loading: true }) })
  // Not sound yet: the loading circle stays until the time moves (see watchMoving)
  a.addEventListener('playing', () => { if (a.src !== SILENT && loadingToken !== loadToken) watchMoving() })
  // Sound can also go on after a wait with only this event
  a.addEventListener('canplay', () => { if (a.src !== SILENT && loadingToken !== loadToken && !a.paused && movingFrom === null) watchMoving() })
  a.addEventListener('seeking', () => { if (movingFrom !== null) movingFrom = a.currentTime })
  a.addEventListener('timeupdate', checkMoving)
  for (const name of ['waiting', 'emptied'] as const) a.addEventListener(name, stopWatchingMoving)
  // Not for the pause of startAgain(), whose event comes after it plays again
  a.addEventListener('pause', () => { if (a.paused) stopWatchingMoving() })
  // Paused, there is nothing more to wait for
  for (const name of ['canplay', 'pause'] as const) a.addEventListener(name, () => {
    if (a.src !== SILENT && loadingToken !== loadToken && a.paused && a.readyState >= 3) set({ loading: false })
  })
  a.addEventListener('durationchange', () => {
    const real = realDuration()
    if (real > 0) set({ duration: real })
    updatePositionState()
  })
  a.addEventListener('seeked', updatePositionState)
  a.addEventListener('ratechange', updatePositionState)
  a.addEventListener('timeupdate', onTimeUpdate)
  a.addEventListener('ended', () => { if (a.src !== SILENT) void onEnded() })
  // A stream that buffers for too long has probably lost its connection
  a.addEventListener('waiting', watchStall)
  for (const name of ['playing', 'canplay', 'pause', 'emptied'] as const) a.addEventListener(name, clearStall)
  a.addEventListener('error', onError)
  // Last, so that who listens finds the store already updated
  for (const name of PLAYER_EVENTS) a.addEventListener(name, () => {
    if (a.src !== SILENT) playerListeners.forEach(listener => listener(name))
  })
  a.volume = clampVolume(get().volume)
  audio = a
  return a
}

function stopWatchingMoving() {
  if (notMovingTimer !== null) { clearTimeout(notMovingTimer); notMovingTimer = null }
  movingFrom = null
}

/**
 * The element says it plays. An iPhone has said so with the time stuck at 0:00 for minutes, until a pause and a play
 * by hand (#281). So playing is only believed once the time moves.
 */
function watchMoving() {
  const a = el() as AirPlayAudio
  stopWatchingMoving()
  const token = loadToken
  movingFrom = a.currentTime
  const buffered = bufferedEnd(a)
  notMovingTimer = setTimeout(() => {
    notMovingTimer = null
    if (token !== loadToken || movingFrom === null || a.paused || a.ended) return
    if (a.seeking) { watchMoving(); return }
    if (a.currentTime > movingFrom) { checkMoving(); return }
    // A slow connection: a pause and play costs nothing, but a fresh link would throw away what has arrived
    if (startTries > 0 && bufferedEnd(a) > buffered) { watchMoving(); return }
    startAgain()
  }, a.webkitCurrentPlaybackTargetIsWireless ? NOT_MOVING_WIRELESS_MS : NOT_MOVING_MS)
}

const bufferedEnd = (a: HTMLAudioElement) => (a.buffered.length ? a.buffered.end(a.buffered.length - 1) : 0)

function checkMoving() {
  const a = el()
  if (movingFrom === null || a.paused || a.seeking || a.currentTime <= movingFrom) return
  stopWatchingMoving()
  startTries = 0
  set({ loading: false })
  updatePositionState() // the lock screen counted on from the moment play was asked
}

/** Playing in name only: the memory copy, else what the listener would do, else a fresh link, else ask for a tap */
function startAgain() {
  const a = el()
  const track = selectCurrentTrack(get())
  if (!track || track.id !== loadedId) return
  const tried = startTries++
  musicLog('playing but not moving', { song: track.id, tried, ...state(a) })
  set({ loading: true })
  if (streamMusic && downloaded.has(track.id)) { swapToMemory('not moving'); return }
  if (tried === 0) {
    pauseOnPurpose = true // not the system's pause
    stopPlaying(a, { meant: false })
    set({ loading: true }) // the pause may have taken the circle away
    void tryPlay()
    watchMoving() // in case no 'playing' follows
    return
  }
  if (tried === 1 && navigator.onLine !== false) {
    if (kindOf(track) === 'podcast') { void recoverStream(track, true); return }
    reloadSong(track)
    return
  }
  // Not on to the next song: when the phone itself holds the sound back, that would run through the whole list
  pauseDeliberately()
  set({ playing: false, loading: false, needsTap: true })
}

/** Once more from the same spot, with a fresh link */
function reloadSong(track: MusicTrack) {
  retried = true
  links.delete(track.id)
  const bad = downloaded.get(track.id)
  if (bad) { URL.revokeObjectURL(bad); downloaded.delete(track.id) }
  const tries = startTries
  void load(track, wantPlay, el().currentTime || get().resumeAt, true)
  startTries = tries
}

/** Call at the very start of a tap that should start sound (see the iPhone notes) */
function prime() {
  const a = el()
  if (primed) return
  primed = true
  if (!a.src) {
    a.src = SILENT
    unlock(a)
  }
}

function onTimeUpdate() {
  const a = el()
  if (swapping) return
  const now = Date.now()
  sleep.check()
  // A new track is still being looked up: the element plays the last one, whose time says nothing about the new one.
  // Judged by the new one's length it would look finished, and the queue would run through to its end.
  if (!attached) return
  // Jump over sponsor parts and the like (SponsorBlock)
  let t = a.currentTime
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
  const segment = get().skips.find(s => !s.allowed && t >= s.start && t < s.end - 0.5)
  if (segment) {
    if (segment.end >= real - 1) { void next(true); return }
    a.currentTime = segment.end
    announceSkip(segment, t)
    // Show and remember where playback is now, not where it was
    t = segment.end
    streamPos = t
    lastPositionUpdate = 0
  }
  if (now - lastPositionUpdate > 250) {
    lastPositionUpdate = now
    set({ position: t })
  }
  if (now - lastResumeSave > 5000) {
    lastResumeSave = now
    set({ resumeAt: t })
  }
  if (recovered(recovery, t)) recovery = freshRecovery()
  if (!a.seeking && a.readyState >= 2) streamPos = t
  if (now - lastProgressRecord > 1000) {
    lastProgressRecord = now
    saveProgress(false)
  }
  if (now - lastTick > 15_000) {
    lastTick = now
    musicLog('tick', state(a))
  }
}

function onError() {
  const a = el()
  if (!a.src || a.src === SILENT || !loadedId) return
  if (loadingToken === loadToken) return // the last track broke while the new one is being looked up
  const track = selectCurrentTrack(get())
  if (!track || track.id !== loadedId) return
  if (kindOf(track) === 'podcast') { void recoverStream(track); return }
  // Most often an expired link: try once more with a fresh one
  if (!retried) {
    reloadSong(track)
    return
  }
  set({ error: "Couldn't play this song", loading: false, playing: false })
  // Move on after a moment, like other music apps
  setTimeout(() => {
    if (wantPlay && selectCurrentTrack(get())?.id === track.id && get().error) void next(true)
  }, 2500)
}

// ── Speed, episode progress and sleep timer (see their own modules) ──

/** Where an episode streams from: the app's own link (or the resolver M5 plugs in) */
function streamSource(track: MusicTrack): Promise<string> {
  if (streamResolver) return streamResolver(track)
  const youtubeId = youtubeIdOf(track)
  if (youtubeId === null) return Promise.resolve(publisherAudioUrl(track.id))
  if (youtubeId === track.id) return songLink(track.id)
  // A feed episode paired with a video: keep the exact length under the episode's own id
  return songLink(youtubeId).then(url => {
    const exact = lengths.get(youtubeId)
    if (exact) lengths.set(track.id, exact)
    return url
  })
}

/** The episode as saved on this phone, or null when it has to be streamed */
async function savedEpisode(id: string): Promise<string | null> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return localCopy(id) // nothing else to play from
  if (badSaved.has(id)) return null
  let timer: ReturnType<typeof setTimeout> | undefined
  const tooSlow = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), SAVED_WAIT_MS) })
  try { return await Promise.race([localCopy(id), tooSlow]) } finally { clearTimeout(timer) }
}

/** Where an episode plays from: this phone, else the stream, else (server out of reach) the phone's copy after all */
async function episodeSource(track: MusicTrack): Promise<string> {
  const saved = await savedEpisode(track.id)
  if (saved) return saved
  try {
    return await streamSource(track)
  } catch (e) {
    const lastResort = await localCopy(track.id)
    if (lastResort) return lastResort
    throw e
  }
}

/** The copy on the phone broke while playing: prefer the stream from now on. False when it wasn't playing from the phone. */
function dropBadSaved(id: string): boolean {
  const url = downloaded.get(id)
  if (!url || audio?.src !== url) return false
  musicLog('saved copy failed', { song: id })
  badSaved.add(id)
  downloaded.delete(id)
  URL.revokeObjectURL(url)
  return true
}

/**
 * Safari gets a streamed episode as a playlist (see audioPlaylist.ts). Every
 * third try in a row uses the plain file instead, in case the playlist is
 * what fails.
 */
function playlistFor(url: string): string | null {
  if (recovery.attempts % 3 === 2 || !wantsAudioPlaylist(el())) return null
  return audioPlaylistUrl(url)
}

/** For podcast sources that aren't looked up like songs (M5 sets this) */
export function setStreamSourceResolver(resolver: ((track: MusicTrack) => Promise<string>) | null) {
  streamResolver = resolver
}

/** Learns whether the server lets us seek (HTTP ranges); only logged and kept for the UI */
async function probeStream(url: string, id: string, token: number) {
  const found = await probeRangeSupport(url)
  if (token !== loadToken || !found) return
  musicLog('stream ranges', { song: id, ranges: found.ranges, MB: found.size ? found.size / 1e6 : '?' })
  set({ streamRanges: found.ranges })
  registerLockScreenButtons() // seeking is offered only when ranges work
}

function clearStall() {
  if (stallTimer !== null) { clearTimeout(stallTimer); stallTimer = null }
}

/** True when the stream has already buffered to (nearly) the end, so nothing more is needed from the network */
function streamFullyBuffered(a: HTMLAudioElement): boolean {
  const end = bufferedEnd(a)
  const length = realDuration() || (Number.isFinite(a.duration) ? a.duration : 0)
  return length > 0 && end >= length - 1
}

/**
 * A tapped song that started from the stream moves to its memory copy, at the
 * same spot. Without the copy yet, the switch waits for the download.
 */
function swapToMemory(reason: string) {
  const s = streamMusic
  if (!s || s.token !== loadToken || !audio) return
  const url = downloaded.get(s.id)
  if (!url) {
    if (!s.want) musicLog('switch to memory waits for the download', { song: s.id, reason, failed: s.failed ?? false })
    s.want = reason
    if (s.failed) freshLinkForStall(s)
    return
  }
  streamMusic = null
  clearStall()
  const a = audio
  const at = a.currentTime
  const wasPlaying = !a.paused
  const began = Date.now()
  musicLog('switch to memory', { song: s.id, reason, at, hidden: document.hidden })
  swapping = true
  a.addEventListener('loadedmetadata', () => {
    if (loadToken !== s.token) return
    a.currentTime = at
    swapping = false
  }, { once: true })
  if (wasPlaying) a.addEventListener('playing', () => musicLog('switched to memory', { song: s.id, reason, gapMs: Date.now() - began }), { once: true })
  a.src = url
  if (wasPlaying) void tryPlay()
}

/** The stream stalled and its download failed too: there is no memory copy to wait for */
function freshLinkForStall(s: NonNullable<typeof streamMusic>) {
  const track = selectCurrentTrack(get())
  if (s.want !== 'stream stalled' || s.token !== loadToken || !track || track.id !== s.id || retried) return
  musicLog('stream stalled and the download failed: fresh link', { song: s.id })
  reloadSong(track)
}

/** Music playing from the stream: buffering for too long hands over to the memory copy */
function watchMusicStall() {
  const s = streamMusic
  if (!s || s.token !== loadToken || !audio) return
  stallTimer = setTimeout(() => {
    stallTimer = null
    if (!audio || audio.paused || streamMusic?.token !== s.token) return
    swapToMemory('stream stalled')
  }, MUSIC_STALL_MS)
}

function watchStall() {
  clearStall()
  if (streamMusic) { watchMusicStall(); return }
  const track = selectCurrentTrack(get())
  if (!audio || !track || kindOf(track) !== 'podcast' || track.id !== loadedId) return
  const token = loadToken
  stallTimer = setTimeout(() => {
    stallTimer = null
    if (token !== loadToken || !audio || audio.paused) return
    musicLog('stream stalled', state(audio))
    void recoverStream(track)
  }, STALL_MS)
}

/**
 * The stream broke (network error or a long stall): wait, then load the
 * episode again at the same spot with a fresh link. Gives up after a few
 * tries in a row; it does NOT skip to the next episode on its own.
 */
async function recoverStream(track: MusicTrack, playAfter?: boolean) {
  if (recoveryInFlight) return
  const a = el()
  const token = loadToken
  const position = streamPos
  if (!(playAfter ?? (!a.paused || get().playing))) wantPlay = false
  const wasSaved = dropBadSaved(track.id)
  const result = recordFailure(recovery, position)
  recovery = result.state
  musicLog('stream recovery', { song: track.id, attempt: recovery.attempts, at: position, giveUp: result.giveUp })
  if (result.giveUp) {
    recovery = freshRecovery()
    set({ error: "Couldn't keep playing this episode", loading: false, playing: false })
    return
  }
  recoveryInFlight = true
  const gen = recoveryGen
  try {
    set({ loading: true, error: null })
    links.delete(youtubeIdOf(track) ?? track.id)
    await new Promise(resolve => setTimeout(resolve, retryDelayMs(recovery.attempts)))
    // A copy on the phone needs no network to be tried again
    if (!wasSaved && typeof window !== 'undefined' && navigator.onLine === false) {
      await new Promise<void>(resolve => window.addEventListener('online', () => resolve(), { once: true }))
    }
    if (gen !== recoveryGen || token !== loadToken || loadedId !== track.id) return
    recoveringId = track.id
    recoveryInFlight = false // load() may need to start another round if it fails
    void load(track, wantPlay, position)
    recoveryLoad = loadToken
  } finally {
    if (gen === recoveryGen) recoveryInFlight = false
  }
}

/**
 * Playback was stopped on purpose (end of the queue, sleep timer) while a broken stream was being reloaded:
 * call the reload off, or it would start playing again. The stream is broken, so the next Play loads the
 * episode afresh, from `resumeAt`.
 */
function cancelRecovery(resumeAt: number) {
  if (!recoveryInFlight && !(recoveryLoad === loadToken && get().loading)) return
  saveProgress(true)
  recoveryGen++
  recoveryInFlight = false
  recovery = freshRecovery()
  clearStall()
  loadToken++
  loadedId = null
  attached = null
  set({ loading: false, playing: false, resumeAt, position: resumeAt })
}

/**
 * The audio element says it ended. A stream cut off early can look like an
 * ending, so an episode that stops well short of its length is reloaded once
 * instead of moving on; the second time at the same spot it's accepted.
 */
async function onEnded() {
  if (!attached) return // the last track ran out while the new one is being looked up
  const track = selectCurrentTrack(get())
  if (track && kindOf(track) === 'podcast' && track.id === loadedId && audio) {
    const file = fromPublisher(audio.src) && Number.isFinite(audio.duration) ? audio.duration : 0
    const known = file || lengths.get(track.id) || track.duration || 0
    const t = audio.currentTime
    const justRetried = recovery.attempts > 0 && t - recovery.failedAt < 5
    // A copy on the phone can't be cut off: its end is the end
    if (!audio.src.startsWith('blob:') && known > 0 && known - t > 30 && !justRetried) { void recoverStream(track, wantPlay); return }
  }
  await next(true)
}

/** Sets the audio element's speed for `track` (podcasts: the chosen speed, music: 1x) */
function applyRate(track: MusicTrack | null = selectCurrentTrack(get())) {
  if (!audio) return
  const rate = effectiveRate(kindOf(track), get().rate)
  // A new source resets playbackRate to defaultPlaybackRate, so set both
  audio.defaultPlaybackRate = rate
  audio.playbackRate = rate
}

/** Remembers how far a podcast episode got; `now` also writes it to storage */
function saveProgress(now: boolean) {
  if (!audio || !attached || attached.kind !== 'podcast') return
  if (attached.id !== loadedId && !now) return
  if (attached.id === finished) return
  // No metadata yet, or mid-seek: the time isn't the listener's position
  if (audio.readyState < 1 || audio.seeking || audio.src === SILENT) return
  const duration = attached.id === loadedId ? realDuration() : (Number.isFinite(audio.duration) ? audio.duration : 0)
  playbackProgress().record(attached.id, audio.currentTime, duration)
  if (now) playbackProgress().flush()
  else playbackProgress().flushIfDue()
}

/** The episode played to its end by itself */
function markEpisodeDone() {
  if (attached?.kind === 'podcast') {
    playbackProgress().markDone(attached.id)
    playbackProgress().flush()
  }
}

/** Sleep timer ran out, or the song it waited for ended: stay on a paused, ready next song */
async function stopAtBoundary(n: number, index: number) {
  const a = el()
  pauseDeliberately()
  if (n < 0 || n === index) {
    a.currentTime = 0
    set({ playing: false, resumeAt: 0, position: 0 })
    cancelRecovery(0)
    return
  }
  set({ index: n, resumeAt: 0, playing: false })
  await load(get().queue[n], false)
}

const sleep = createSleepController({
  now: Date.now,
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: h => clearTimeout(h as ReturnType<typeof setTimeout>),
  onFire: () => {
    musicLog('sleep timer: stop')
    if (!audio) return
    pauseDeliberately()
    cancelRecovery(streamPos)
  },
  onChange: timer => set({ sleep: timer }),
})

const linkJobs = new Map<string, Promise<string>>()

/** One lookup at a time per song: the stream and the download of a tapped song ask together */
function songLink(id: string): Promise<string> {
  const cached = links.get(id)
  if (cached && Date.now() - cached.at < LINK_MAX_AGE_MS) return Promise.resolve(cached.url)
  const running = linkJobs.get(id)
  if (running) return running
  const job = lookUpLink(id)
  linkJobs.set(id, job)
  const done = () => { if (linkJobs.get(id) === job) linkJobs.delete(id) }
  job.then(done, done)
  return job
}

async function lookUpLink(id: string): Promise<string> {
  const linkStarted = Date.now()
  const stream = await extractorApi.getStreamById(id, true)
  musicLog('link', { song: id, ms: Date.now() - linkStarted })
  const audioStream = pickAudioStream(stream)
  if (!audioStream) throw new Error('No audio')
  // YouTube's links carry the exact length (dur=226.413)
  const exact = Number(new URL(audioStream.url, location.href).searchParams.get('dur'))
  lengths.set(id, exact > 0 ? exact : stream.duration)
  const url = proxyMediaUrl(audioStream.url)
  links.set(id, { url, at: Date.now() })
  return url
}

/** The song's memory copy when it is ready, or the one saved on this phone; null when it has to come from the network */
async function localCopy(id: string): Promise<string | null> {
  const ready = downloaded.get(id)
  if (ready) return ready
  return fromDevice(id)
}

/** Reads the song saved on this phone and keeps its link; null when there is none */
async function fromDevice(id: string): Promise<string | null> {
  const before = removals.get(id)
  const saved = await savedSongFile(id).catch(() => null)
  if (!saved) return null
  if (removals.get(id) !== before) { URL.revokeObjectURL(saved.url); return null } // removed while being read
  if (saved.publisher) publisherCopies.add(saved.url)
  else if (saved.duration > 0) lengths.set(id, saved.duration)
  deviceCopies.add(saved.url)
  musicLog('from phone', { song: id })
  downloaded.set(id, saved.url)
  freeOldSongs()
  return saved.url
}

/**
 * The saved copy was removed: forget its link. When the player holds it, stop using it at once (it would play
 * silence), and carry on from the stream at the same spot, or say why not.
 */
function onCopyRemoved(id: string) {
  removals.set(id, (removals.get(id) ?? 0) + 1)
  badSaved.delete(id)
  const url = downloaded.get(id)
  if (!url || !deviceCopies.has(url)) return
  downloaded.delete(id)
  const a = audio
  const track = selectCurrentTrack(get())
  if (a && a.src === url && loadedId === id && track?.id === id) {
    const playing = wantPlay && !a.paused
    const at = attached?.id === id ? a.currentTime : get().resumeAt
    const offline = navigator.onLine === false
    musicLog('saved copy removed', { song: id, at, playing, offline })
    // Paused, the position is already saved; at the end of the queue it reads 0:00 and would undo "played"
    if (!a.paused) saveProgress(true)
    pauseDeliberately()
    clearStall()
    a.removeAttribute('src')
    a.load()
    loadToken++
    loadedId = null
    attached = null
    set({
      playing: false, loading: false, position: at, resumeAt: at,
      error: offline ? 'Removed from this device. Connect to the internet to play it.' : null,
    })
    if (playing && !offline) void load(track, true, at)
  }
  URL.revokeObjectURL(url)
  publisherCopies.delete(url)
  deviceCopies.delete(url)
}

/** Downloads the whole song into memory; resolves to a blob: link */
function download(id: string): Promise<string> {
  const ready = downloaded.get(id)
  if (ready) return Promise.resolve(ready)
  const pending = downloading.get(id)
  if (pending) return pending
  const controller = new AbortController()
  downloadStops.set(id, controller)
  const job = (async () => {
    const saved = await fromDevice(id)
    if (saved) return saved
    if (controller.signal.aborted) throw new Error('Stopped') // skipped already: don't even look it up
    let lastError: unknown
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        if (attempt > 0) links.delete(id) // maybe an expired link
        const started = Date.now()
        const link = await songLink(id)
        const linkMs = Date.now() - started
        const { blob, pieces, firstPieceMs } = await fetchInPieces(link, controller.signal)
        if (blob.size < 16_000) throw new Error('Too small to be a song')
        musicLog('downloaded', { song: id, MB: blob.size / 1e6, ms: Date.now() - started, linkMs, pieces, firstPieceMs, type: blob.type })
        const url = URL.createObjectURL(blob)
        downloaded.set(id, url)
        freeOldSongs()
        return url
      } catch (e) {
        lastError = e
        if (controller.signal.aborted) { musicLog('download cancelled', { song: id }); break }
        musicLog('download failed', { song: id, error: String(e) })
      }
    }
    throw lastError
  })()
  downloading.set(id, job)
  const finished = () => { if (downloading.get(id) === job) downloading.delete(id); if (downloadStops.get(id) === controller) downloadStops.delete(id) }
  job.then(finished, finished)
  return job
}

/**
 * A song that was just started gets the whole connection: the download of any
 * other song is stopped, both one fetched ahead (the right one is fetched
 * again afterwards) and one that was started and then skipped.
 */
function cancelDownloadsExcept(id: string) {
  for (const [other, controller] of downloadStops) {
    if (other === id) continue
    musicLog('download stopped', { song: other, for: id })
    controller.abort()
    downloadStops.delete(other)
    downloading.delete(other) // coming back to it starts afresh
  }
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
async function songSource(id: string): Promise<{ url: string; wait: 'ready' | 'downloaded' | 'timeout' | 'failed' }> {
  const ready = downloaded.get(id)
  if (ready) return { url: ready, wait: 'ready' }
  const job = download(id)
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<'timeout'>(resolve => { timer = setTimeout(() => resolve('timeout'), DOWNLOAD_WAIT_MS) })
  const result = await Promise.race([job.catch(() => null), timeout])
  clearTimeout(timer)
  if (result === 'timeout') return { url: await songLink(id), wait: 'timeout' }
  if (result === null) return { url: await songLink(id), wait: 'failed' }
  return { url: result, wait: 'downloaded' }
}

/** A jump this close to the saved position worked */
const JUMP_SLACK_S = 3
/** A refused jump is tried again, at least this far apart: the stream may not be ready yet */
const JUMP_RETRY_MS = 1000
/** Counted in tries, not in time, so a pause or a slow seek uses none up */
const JUMP_REPEATS = 10
/** Stops waiting for the jump to a saved position: the listener moved by themselves */
let settleJump: (() => void) | null = null

/**
 * Jumps to where the track was left. Safari can drop a jump made this early and
 * play from the start, so the time is checked once it plays, and nothing is saved
 * until then: the start must not overwrite the saved position.
 */
function jumpToSaved(a: HTMLAudioElement, startAt: number, track: MusicTrack, token: number) {
  let repeats = 0
  let lastJump = 0
  const settle = () => {
    a.removeEventListener('timeupdate', check)
    if (settleJump === settle) settleJump = null
    if (token === loadToken) attached = { id: track.id, kind: kindOf(track) }
  }
  const check = () => {
    if (token !== loadToken) { settle(); return }
    if ((a.paused && !a.ended) || a.seeking || a.readyState < 1) return
    // A file shorter than the saved position: the jump lands at its end
    const target = a.duration > 0 ? Math.min(startAt, a.duration) : startAt
    if (a.currentTime >= target - JUMP_SLACK_S) { settle(); return }
    const now = Date.now()
    const lost = { song: track.id, startAt, at: a.currentTime }
    if (now - lastJump < JUMP_RETRY_MS) return
    if (repeats >= JUMP_REPEATS) { musicLog('resume jump failed', lost); settle(); return }
    repeats++
    lastJump = now
    musicLog('resume jump lost', lost)
    a.currentTime = startAt
  }
  a.addEventListener('loadedmetadata', () => {
    if (token !== loadToken) return
    a.currentTime = startAt
    settleJump = settle
    a.addEventListener('timeupdate', check)
  }, { once: true })
}

/** Loads the song into the audio element, and starts it when `play` */
async function load(track: MusicTrack, play: boolean, startAt = 0, isRetry = false) {
  // The same song is already loading for play and nothing was heard yet: a second request changes nothing
  if (play && startAt === 0 && !retried && firstPlay && firstPlay.song === track.id && firstPlay.token === loadToken
    && loadedId === track.id && kindOf(track) !== 'podcast' && recoveringId !== track.id
    && !get().error && !get().needsTap) {
    musicLog('load ignored', { song: track.id, reason: 'already loading' })
    wantPlay = true
    return
  }
  const token = ++loadToken
  loadingToken = token
  wantPlay = play
  interruption = intentChanged(interruption) // a new song: nothing left to resume
  saveProgress(true) // the song being left, before loadedId moves on
  finished = null
  attached = null
  clearStall()
  stopWatchingMoving()
  if (recoveringId !== track.id) startTries = 0
  streamMusic = null
  swapping = false
  if (recoveringId !== track.id) recovery = freshRecovery() // a new episode, not a reload of the same one
  recoveringId = null
  loadedId = track.id
  endedAtRealEnd = null
  // Not for the retry itself, or a song failing at its start would be retried for ever
  if (startAt === 0 && !isRetry) retried = false
  // Podcasts pick up where that episode was left (0 when new or finished)
  if (startAt === 0 && kindOf(track) === 'podcast') startAt = playbackProgress().resumePosition(track.id)
  sleep.trackChanged(track.id)
  if (heard.trackId !== track.id) heard = { trackId: track.id, ranges: [] }
  streamPos = startAt
  set({ skips: [], loading: true, error: null, streamRanges: null, position: startAt, duration: track.duration || 0, needsTap: false })
  setMetadata(track)
  registerLockScreenButtons() // buttons differ per kind
  // Restart the lock screen's timer now; otherwise it keeps counting on from
  // the previous song until the new one has loaded
  resetPositionState(track, startAt)
  // Recent songs feed Music home and radio seeds: episodes stay out of them
  if (play && kindOf(track) === 'music') set(s => ({ recent: addRecent(s.recent, track) }))
  const started = Date.now()
  firstPlay = play ? { token, song: track.id, at: started, from: 'unknown', wait: 'n/a' } : null
  musicLog('load', { song: track.id, play, startAt, hidden: document.hidden })
  try {
    const streaming = kindOf(track) === 'podcast'
    let wait = 'n/a'
    let url: string
    if (streaming) url = await episodeSource(track)
    else if (retried) { url = await songLink(track.id); wait = 'retry' }
    else if (play) {
      // Playing now: the memory copy when there is one, otherwise the stream right away while the copy downloads
      cancelDownloadsExcept(track.id)
      const local = await localCopy(track.id)
      if (token !== loadToken) return // skipped already: don't even look it up
      if (local) { url = local; wait = 'ready' }
      else {
        const copy = download(track.id)
        url = await songLink(track.id)
        if (token !== loadToken) return
        wait = 'stream'
        streamMusic = { id: track.id, token, want: null }
        copy.then(() => { if (streamMusic?.token === token && streamMusic.want) swapToMemory(streamMusic.want) }, () => {
          if (streamMusic?.token !== token) return
          streamMusic.failed = true
          freshLinkForStall(streamMusic)
        })
      }
    }
    else { cancelDownloadsExcept(track.id); const source = await songSource(track.id); url = source.url; wait = source.wait }
    const from = url.startsWith('blob:') ? 'memory' : 'stream'
    // wait: ready (already downloaded), downloaded (waited for it), timeout (the DOWNLOAD_WAIT_MS wait ran out), failed
    musicLog('source', { song: track.id, from, wait, timeoutFired: wait === 'timeout', ms: Date.now() - started })
    if (firstPlay?.token === token) { firstPlay.from = from; firstPlay.wait = wait }
    if (token !== loadToken) return
    const a = el()
    swapping = false
    const playlist = streaming && from === 'stream' ? playlistFor(url) : null
    if (playlist) musicLog('as playlist', { song: track.id })
    a.src = playlist ?? url
    applyRate(track)
    if (streaming && (from === 'memory' || playlist)) {
      set({ streamRanges: true }) // a file on the phone, or a playlist, can always seek
      registerLockScreenButtons()
    } else if (streaming) void probeStream(url, track.id, token)
    if (startAt > 0) {
      jumpToSaved(a, startAt, track, token)
    } else {
      attached = { id: track.id, kind: kindOf(track) }
    }
    loadingToken = -1
    if (wantPlay) await tryPlay()
    else set({ loading: false })
  } catch {
    if (token !== loadToken) return
    loadingToken = -1
    // An episode that can't be reached is retried (offline, expired link), never skipped
    if (kindOf(track) === 'podcast') { void recoverStream(track, wantPlay); return }
    set({ error: "Couldn't load this song", loading: false, playing: false })
    if (play) setTimeout(() => { if (wantPlay && loadToken === token) void next(true) }, 2500)
    return
  }
  void loadSkipSegments(track, token)
  void prefetchNext()
  void extendWithRadioIfLast()
}

async function tryPlay() {
  try {
    await startPlaying(el())
  } catch (e) {
    musicLog('play refused', { name: (e as DOMException)?.name ?? '?', message: (e as Error)?.message ?? '', hidden: document.hidden })
    // iPhone: no tap behind this play; wait for one
    if ((e as DOMException)?.name === 'NotAllowedError') set({ needsTap: true, playing: false, loading: false })
  }
}

async function loadSkipSegments(track: MusicTrack, token: number) {
  const prefs = useAppStore.getState()
  const kind = kindOf(track) === 'podcast' ? 'podcast' : 'song'
  const wanted = skipCategories(kind, prefs)
  if (wanted.length === 0) return
  // Saved on this phone: use what was kept with it (works with no connection)
  const kept = await savedSegments('song', track.id).catch(() => undefined)
  if (token !== loadToken) return
  if (kept) { setSkips(track.id, sponsorSkips(kind, prefs, kept)); return }
  const youtubeId = youtubeIdOf(track)
  if (youtubeId === null || navigator.onLine === false) return
  const found = await fetchSponsorSegments(youtubeId, wanted)
  if (token !== loadToken) return
  setSkips(track.id, sponsorSkips(kind, prefs, found.map(s => ({ start: s.startTime, end: s.endTime, category: s.category }))))
}

function setSkips(trackId: string, ranges: ReturnType<typeof sponsorSkips>) {
  const wanted = heard.trackId === trackId ? heard.ranges : []
  set({ skips: mergeSkips(ranges).map(r => ({ ...r, allowed: wanted.some(h => h.start < r.end && h.end > r.start) })) })
}

/** Says what was jumped over, with a way back */
function announceSkip(range: SkipRange, from: number) {
  const trackId = loadedId
  // Nobody to tell, or too short to be worth it
  if (!trackId || document.hidden || range.end - from < 3) return
  const showing = useSnackbar.getState().message
  // Another feature's button (the Undo after hiding a video) is not pushed away
  if (showing?.action && showing.id !== skipMessageId) return
  showMessage(skippedText(range.categories, range.end - from), { undo: () => undoSkip(trackId, range, from) })
  skipMessageId = useSnackbar.getState().message?.id ?? 0
}

/** Hear a skipped part after all: allow it until the track changes, and go back to where it was jumped from */
export function undoSkip(trackId: string, range: { start: number; end: number }, from: number) {
  if (selectCurrentTrack(get())?.id !== trackId || heard.trackId !== trackId) return
  heard.ranges.push({ start: range.start, end: range.end })
  set({ skips: get().skips.map(r => r.start < range.end && r.end > range.start ? { ...r, allowed: true } : r) })
  seek(from)
}

/** Fetches the next song's link ahead of time, so it starts right away */
async function prefetchNext() {
  // The tapped song gets the whole connection until it is audible (the 'playing' handler calls this again)
  if (firstPlay && firstPlay.token === loadToken) return
  const { queue, index, repeat } = get()
  const n = nextIndex(queue.length, index, repeat, false)
  // Episodes are never downloaded whole: only their link is made ready (not even that when saved on the phone)
  if (n >= 0 && n !== index && kindOf(queue[n]) === 'podcast') {
    const episode = queue[n]
    void savedEpisode(episode.id).then(saved => saved ?? streamSource(episode)).catch(() => {})
  }
  else if (n >= 0 && n !== index) await download(queue[n].id).catch(() => {})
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
  if (kindOf(queue[index]) !== 'music') return // an episode is not followed by similar songs
  await extendWithRadio(queue[index].id)
}

/** The request for similar songs after the last one, shared by everyone who waits for it */
let extending: { seedId: string; job: Promise<number> } | null = null

function extendWithRadio(seedId: string): Promise<number> {
  if (extending?.seedId === seedId) return extending.job
  const mine = { seedId, job: addRadio(seedId) }
  extending = mine
  void mine.job.finally(() => { if (extending === mine) extending = null })
  return mine.job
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
      // Nothing similar found: keep what is up next rather than replace it with nothing
      if (added === 0) return {}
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
  if (!('mediaSession' in navigator) || videoHoldsLockScreen()) return
  try {
    navigator.mediaSession.metadata = new MediaMetadata(plannedMetadata(track))
  } catch { /* old browsers */ }
}

/** A video let go of the lock screen: back to the song or episode, if one is loaded */
function restoreLockScreen() {
  const track = selectCurrentTrack(get())
  if (!track || loadedId !== track.id) { clearMediaSession(); return }
  setMetadata(track)
  registerLockScreenButtons()
  updatePositionState()
}

function resetPositionState(track: MusicTrack, position: number) {
  if (videoHoldsLockScreen() || !('mediaSession' in navigator) || !navigator.mediaSession.setPositionState) return
  try {
    if (track.duration > 0) {
      navigator.mediaSession.setPositionState({ duration: track.duration, position: Math.min(position, track.duration), playbackRate: effectiveRate(kindOf(track), get().rate) })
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
  if (audio && reported > 0 && fromPublisher(audio.src)) return reported
  if (known > 0 && (reported <= 0 || reported > known + 2)) return known
  return reported || known
}

function updatePositionState() {
  if (!audio || videoHoldsLockScreen() || !('mediaSession' in navigator) || !navigator.mediaSession.setPositionState) return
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

/** Keeps the UI's playing flag equal to the real element */
function syncPlaying() {
  if (!audio || audio.src === SILENT || !audio.src) return
  if (get().playing === audio.paused) set({ playing: !audio.paused, ...(audio.paused ? { resumeAt: audio.currentTime } : {}) })
}

/** The system took the audio session away (or gave it back). Only on browsers with navigator.audioSession. */
function onAudioSessionChange() {
  const session = interruptionSession as (EventTarget & { state?: string }) | null
  const interrupted = session?.state === 'interrupted'
  if (interrupted) {
    const playing = !!audio && !audio.paused
    interruption = interruptionStarted(interruption, playing, Date.now())
    musicLog('interrupted', { willResume: interruption.resume, ...(audio ? state(audio) : {}) })
    saveProgress(true) // the position survives whatever happens next
    syncPlaying()
    return
  }
  // "inactive" (no audio session right now) is not proof the interruption is over: keep waiting for "active"
  if (session?.state !== 'active') { musicLog('audio session', { state: session?.state ?? '?' }); return }
  const ended = interruptionEnded(interruption)
  interruption = ended.state
  if (!ended.resume) { syncPlaying(); return }
  musicLog('interruption over: resuming')
  void resumeAfterInterruption()
}

async function resumeAfterInterruption() {
  if (resuming) return // one attempt at a time
  resuming = true
  try {
    const a = audio
    const track = selectCurrentTrack(get())
    if (!a || !track || track.id !== loadedId || get().queue.length === 0) return
    if (!a.paused) { syncPlaying(); return } // already playing again
    if (a.error || !a.src || a.src === SILENT) {
      await load(track, true, get().resumeAt) // the element lost its source: same spot, fresh load
      return
    }
    wantPlay = true
    await tryPlay()
    if (a.paused && !get().needsTap) {
      musicLog('interruption: could not resume')
      set({ playing: false, loading: false })
    }
  } finally {
    resuming = false
  }
}

let initialized = false

/** Sets up the lock-screen buttons and the music/video hand-off; call once */
export function initMusicPlayer() {
  if (initialized) return
  initialized = true
  onSavedSongRemoved(onCopyRemoved)
  onLockScreenFree(restoreLockScreen)
  musicLog('start', { ua: navigator.userAgent.slice(0, 120) })
  document.addEventListener('visibilitychange', () => {
    musicLog(document.hidden ? 'screen hidden' : 'screen visible', audio ? state(audio) : undefined)
    releaseIfVideoGone()
    if (document.hidden) {
      saveProgress(true)
      // The screen locked before the stream was fully buffered: it may starve in the background
      if (streamMusic && audio && !streamFullyBuffered(audio)) swapToMemory('screen hidden before the stream was buffered')
    } else { healAfterHiddenSeek(); sleep.check() }
  })
  window.addEventListener('pagehide', () => { musicLog('pagehide'); saveProgress(true) })
  window.addEventListener('pageshow', () => { musicLog('pageshow'); sleep.check() })
  document.addEventListener('freeze', () => musicLog('freeze'))
  document.addEventListener('resume', () => musicLog('resume'))
  // A video (or its sound, when locked) started playing: pause the music
  document.addEventListener('play', e => {
    const media = e.target
    const isVideo = media instanceof HTMLVideoElement || (media instanceof HTMLAudioElement
      && (media.hasAttribute('data-video-sound') || media.hasAttribute('data-local-player')))
    // The episode's own muted picture is this player, not another one; the dev test page runs by itself
    if (!isVideo || media.hasAttribute('data-episode-picture') || media.hasAttribute('data-dev-test')) return
    tookOver(media)
    holdLockScreen(media)
  }, true)
  const session = (navigator as Navigator & { audioSession?: EventTarget }).audioSession
  // Safari has navigator.audioSession but may lack `state`/`statechange`: only listen when state is really there
  if (session && typeof (session as { state?: unknown }).state === 'string') {
    if (!interruptionSession) {
      interruptionSession = session
      session.addEventListener('statechange', onAudioSessionChange)
    }
  } else {
    musicLog('interruptions: audioSession state not supported (no automatic resume)')
  }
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
  if (videoHoldsLockScreen()) return
  const wanted = plannedActions(selectCurrentTrack(get()), get().streamRanges)
  const handlers: Record<SessionAction, MediaSessionActionHandler> = {
    play: () => { void toggle(true) },
    pause: () => { pauseDeliberately() },
    nexttrack: () => { void next(false) },
    previoustrack: () => { void previous() },
    seekto: d => { if (d.seekTime != null) seek(d.seekTime) },
    seekforward: () => skip(FORWARD_S),
    seekbackward: () => skip(-REWIND_S),
  }
  const refused: string[] = []
  for (const action of ALL_SESSION_ACTIONS) {
    const handler = wanted.has(action) ? handlers[action] : null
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

/** Plays these songs, starting at `start`; the queue becomes this list, named `from` in the player */
export function playTracks(tracks: MusicTrack[], start = 0, from?: PlayFrom) {
  if (tracks.length === 0) return
  prime()
  const index = Math.min(Math.max(start, 0), tracks.length - 1)
  let queue = tracks.slice(0, QUEUE_LIMIT)
  if (get().shuffle) queue = shuffleUpcoming(queue, index)
  const playingFrom = from ? { ...from, ids: queue.map(t => t.id) } : null
  set({ queue, index, resumeAt: 0, playingFrom })
  void load(queue[index], true)
}

/** Plays one song (from search) followed by similar songs, like YouTube Music */
export function playSong(track: MusicTrack) {
  playTracks([track])
  void addRadio(track.id, true)
}

/** Puts songs like the current one at the end of the queue, keeping what is queued; returns how many */
export async function addSimilarSongs(): Promise<number> {
  const current = selectCurrentTrack(get())
  return current ? addRadio(current.id) : 0
}

/** Starts a radio from this song: it plays now, similar songs follow; returns how many were added after the current one */
export function startRadio(track: MusicTrack): Promise<number> {
  const current = selectCurrentTrack(get())
  if (current?.id === track.id) return addRadio(track.id, true)
  playSong(track)
  return Promise.resolve(0)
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
  if (!selectCurrentTrack(get())) return
  prime()
  await playOrPause(forcePlay)
}

async function playOrPause(forcePlay: boolean) {
  const track = selectCurrentTrack(get())
  if (!track) return
  const a = el()
  // Nothing to play or pause yet: the tap says what to do when the source arrives
  if (loadedId === track.id && (loadingToken === loadToken || recoveryInFlight)) {
    if (!forcePlay && wantPlay) pauseDeliberately()
    else wantPlay = true
    return
  }
  if (loadedId !== track.id || !a.src || a.src === SILENT) {
    await load(track, true, get().resumeAt)
    return
  }
  if (a.paused || forcePlay) {
    wantPlay = true
    startTries = 0
    set({ error: null })
    await tryPlay()
  } else {
    pauseDeliberately()
  }
}

// ── Seen and controlled from your other devices (audioConnect.ts) ──

const PLAYER_EVENTS = ['play', 'pause', 'seeked', 'ratechange', 'ended', 'timeupdate'] as const
export type PlayerEvent = typeof PLAYER_EVENTS[number]

export function onPlayerEvent(listener: (event: PlayerEvent) => void): () => void {
  playerListeners.add(listener)
  return () => { playerListeners.delete(listener) }
}

export interface PlayingHere {
  track: MusicTrack
  position: number
  duration: number
  playing: boolean
  rate: number
  /** The browser wouldn't start sound without a tap here */
  blocked: boolean
}

/** The song or episode of this device, or null when nothing was heard since the page opened */
export function nowPlayingHere(): PlayingHere | null {
  const track = selectCurrentTrack(get())
  if (!heardSinceOpen || !track) return null
  const here = !!audio && attached?.id === track.id
  const { needsTap, error, position, resumeAt, rate } = get()
  return {
    track,
    // Before the element is there, the store has where this one starts (an episode's comes from its progress)
    position: here ? audio!.currentTime : loadedId === track.id ? position : resumeAt,
    duration: (here ? realDuration() : track.duration) || 0,
    // While the next one is looked up, the element says nothing about it: what was asked for does
    // A broken stream can leave the element saying it plays
    playing: !needsTap && !error && (here ? !audio!.paused : wantPlay),
    rate: effectiveRate(kindOf(track), rate),
    blocked: needsTap,
  }
}

/**
 * Play asked from another device. No prime(): it works once and must be spent in a real tap, or the next tap
 * could not unlock the player.
 */
export async function playFromAnotherDevice() {
  await playOrPause(true)
}

export function pauseFromAnotherDevice() {
  if (audio && (!audio.paused || wantPlay)) pauseDeliberately()
}

export async function next(auto = false) {
  const { queue, index, repeat } = get()
  let n = nextIndex(queue.length, index, repeat, auto)
  musicLog('next', { auto, from: index, to: n, length: queue.length, hidden: document.hidden })
  if (auto) markEpisodeDone()
  // "End of track" sleep timer: stop here, with the next song ready but paused
  if (auto && sleep.trackEnded()) {
    await stopAtBoundary(n, index)
    return
  }
  let waited = false
  if (n < 0 && useAppStore.getState().autoplay && queue.length > 0 && kindOf(queue[queue.length - 1]) === 'music') {
    // Out of songs: add similar ones and keep going (never songs after an episode). A tap waits for them too:
    // quick taps reach the end before the last song has loaded and asked for them.
    if (!auto) { prime(); wantPlay = true; set({ loading: true }) }
    const last = queue[index]
    const token = loadToken
    await extendWithRadio(queue[queue.length - 1].id)
    const stillLoading = loadingToken === loadToken
    // Something else was started meanwhile: that is what plays now
    if (selectCurrentTrack(get()) !== last || (!auto && token !== loadToken)) {
      if (!auto && !stillLoading) set({ loading: false })
      return
    }
    // The last song may have moved, when others were removed or reordered
    n = nextIndex(get().queue.length, get().index, get().repeat, auto)
    waited = true
    if (!auto && n < 0) {
      // Nowhere to go: the last song carries on, rather than be stopped for a request that found nothing
      if (!stillLoading) {
        if (el().paused) wantPlay = false
        set({ loading: false })
      }
      return
    }
  }
  if (n < 0) {
    // End of the queue: stop at the start of the last song
    const a = el()
    pauseDeliberately()
    settleJump?.()
    a.currentTime = 0
    set({ playing: false, resumeAt: 0, position: 0 })
    return
  }
  if (!auto) prime()
  set({ index: n, resumeAt: 0 })
  const track = get().queue[n]
  if (!waited && n === index && loadedId === track.id) {
    // Repeat one
    endedAtRealEnd = null
    settleJump?.()
    el().currentTime = 0
    if (!auto) wantPlay = true
    if (wantPlay) await tryPlay()
    return
  }
  // Moving on by itself must not undo a pause made while similar songs were being fetched
  await load(track, auto || waited ? wantPlay : true)
}

/**
 * "Mark as played" on the episode in the player: marks it done, stops recording it (or the next time update
 * would write "not finished" over the mark) and goes on as at its natural end, except that "repeat one"
 * does not start it again, and a paused player stays paused.
 */
export async function finishEpisode() {
  const { queue, index, duration, playing } = get()
  const track = selectCurrentTrack(get())
  if (!track || kindOf(track) !== 'podcast') return
  saveProgress(true)
  if (!playbackProgress().get(track.id)) playbackProgress().record(track.id, duration || track.duration, duration || track.duration)
  playbackProgress().markDone(track.id)
  playbackProgress().flush()
  finished = track.id
  const n = nextIndex(queue.length, index, 'off', false)
  // An "end of episode" timer stops here, as does the end of the queue
  if (sleep.trackEnded() || n < 0) {
    await stopAtBoundary(n, index)
    return
  }
  prime()
  set({ index: n, resumeAt: 0 })
  await load(get().queue[n], playing)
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
  if (removingCurrent && playing) prime()
  const result = removeAt(queue, index, i)
  set({ queue: result.queue, index: result.index })
  if (!removingCurrent) return
  const track = selectCurrentTrack(get())
  if (track) void load(track, playing)
  else clearQueue()
}

export function clearQueue() {
  saveProgress(true)
  attached = null
  clearStall()
  recovery = freshRecovery()
  sleep.cancel()
  loadToken++
  loadedId = null
  heardSinceOpen = false
  heard = { trackId: '', ranges: [] }
  interruption = idleInterruption()
  if (audio) {
    pauseDeliberately()
    audio.removeAttribute('src')
    audio.load()
  }
  set({ queue: [], index: -1, playingFrom: null, playing: false, position: 0, duration: 0, resumeAt: 0, error: null, loading: false, skips: [] })
  for (const url of downloaded.values()) URL.revokeObjectURL(url)
  downloaded.clear()
  clearMediaSession()
}

/** Nothing is playing any more: no metadata, no buttons, no stale position */
function clearMediaSession() {
  if (!('mediaSession' in navigator) || videoHoldsLockScreen()) return
  const ms = navigator.mediaSession
  try { ms.metadata = null } catch { /* ignore */ }
  registerLockScreenButtons() // no current track: every action is removed
  try { ms.setPositionState?.() } catch { /* ignore */ }
  clear()
}

export function seek(seconds: number) {
  const a = el()
  if (!loadedId) { set({ resumeAt: Math.max(0, seconds), position: Math.max(0, seconds) }); return }
  const duration = realDuration() || get().duration
  finished = null
  if (document.hidden) seekedWhileHidden = true
  musicLog('seek', { to: seconds, hidden: document.hidden })
  settleJump?.()
  a.currentTime = Math.min(Math.max(0, seconds), Math.max(0, duration - 0.25))
  streamPos = a.currentTime
  set({ position: a.currentTime })
  // A seek on a locked screen can't be served by a stream the lock froze: use the memory copy
  if (document.hidden && streamMusic) {
    swapToMemory('seek while hidden')
    if (!streamMusic) seekedWhileHidden = false
  }
}

/** Podcast speed (music stays at 1x); remembered on this device */
export function setRate(rate: number) {
  set({ rate: clampRate(rate) })
  applyRate()
}

/** Next speed in the list, wrapping around */
export function cycleRate() {
  setRate(nextRate(get().rate))
}

/** Moves the playing song/episode by `seconds` (negative goes back) */
export function skip(seconds: number) {
  if (!loadedId) return
  const target = skipTarget(el().currentTime, seconds, realDuration() || get().duration)
  seek(seconds < 0 ? backTarget(target, get().skips) : target)
}

/** Where the audio really is (seconds), for things that follow it, like the episode video */
export function audioTime(): number {
  return audio && Number.isFinite(audio.currentTime) ? audio.currentTime : 0
}

export const rewind = () => skip(-REWIND_S)
export const forward = () => skip(FORWARD_S)

/** Pauses after this many minutes */
export function startSleepTimer(minutes: number) {
  sleep.startIn(minutes)
}

/** Pauses when the playing song/episode ends, leaving the next one ready */
export function sleepAtEndOfTrack() {
  sleep.startAtTrackEnd(selectCurrentTrack(get())?.id ?? null)
}

export function cancelSleepTimer() {
  sleep.cancel()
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

type AirPlayAudio = HTMLAudioElement & { webkitShowPlaybackTargetPicker?: () => void; webkitCurrentPlaybackTargetIsWireless?: boolean }

/** Safari (iPhone, Mac) can send sound to AirPlay and Bluetooth speakers */
export function canPickSpeaker(): boolean {
  return typeof window !== 'undefined' && 'WebKitPlaybackTargetAvailabilityEvent' in window
}

/** Opens Safari's own speaker list (AirPlay, Bluetooth) for the music */
export function pickSpeaker() {
  const a = audio as AirPlayAudio | null
  a?.webkitShowPlaybackTargetPicker?.()
}
