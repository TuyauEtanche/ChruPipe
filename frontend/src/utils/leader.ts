/**
 * The one place that decides which player plays (#279).
 *
 * The browser keeps ONE play or pause state for the whole page and shows ONE player on the lock screen, while the app
 * has several: the song's element, the watch page's <video>, a locked video's sound. So:
 *  1. The others are stopped before a player starts. pause() is never called on a player that is paused already.
 *  2. Only the leader is unmuted: the others are muted once it is really heard, and unmuted again before they play.
 *  3. The page's state follows the leader only.
 */
import { keepPaused } from './pauseOnPurpose'

interface Options {
  /** Runs before another player starts */
  onYield?: () => void
  /** A start from outside the app was stopped by the browser when we unmuted it */
  onBlocked?: () => void
}

const players = new Map<HTMLMediaElement, Options>()
const listening = new WeakSet<HTMLMediaElement>()
/** Muted by this module, not by the viewer */
const ours = new WeakSet<HTMLMediaElement>()
const stateListeners = new Set<() => void>()
let leader: HTMLMediaElement | null = null

/** The browser doesn't refresh what it shows from the state alone, so whoever knows the position sends it again */
export function onStateSent(callback: () => void) {
  stateListeners.add(callback)
  return () => { stateListeners.delete(callback) }
}

function send(state: MediaSessionPlaybackState) {
  if (!('mediaSession' in navigator) || !navigator.mediaSession) return
  try {
    if (navigator.mediaSession.playbackState === state) return
    navigator.mediaSession.playbackState = state
  } catch { return }
  if (state !== 'none') stateListeners.forEach(callback => callback())
}

function sync() {
  if (leader) send(leader.paused ? 'paused' : 'playing')
}

/** Safe to call again; the options add to the ones given before */
export function register(media: HTMLMediaElement, options: Options = {}) {
  players.set(media, { ...players.get(media), ...options })
  if (listening.has(media)) return
  listening.add(media)
  media.addEventListener('playing', () => { if (media === leader) settle() })
  media.addEventListener('play', sync)
  media.addEventListener('pause', sync)
  media.addEventListener('volumechange', () => { if (!media.muted) ours.delete(media) })
}

/** The other players, without the ones that left the page */
function others(than: HTMLMediaElement) {
  for (const [media, options] of players) {
    if (media !== than && !media.isConnected && media.paused && !options.onYield) players.delete(media)
  }
  return [...players].filter(([media]) => media !== than)
}

export function silence(media: HTMLMediaElement) {
  register(media)
  if (media.muted) return
  ours.add(media)
  media.muted = true
}

function settle() {
  if (!leader) return
  for (const [media] of others(leader)) silence(media)
  sync()
}

function takeLead(media: HTMLMediaElement) {
  register(media)
  for (const [other, options] of others(media)) {
    options.onYield?.()
    stopPlaying(other, { meant: true })
  }
  leader = media
}

function unmute(media: HTMLMediaElement) {
  if (!ours.delete(media)) return false
  media.muted = false
  return true
}

/** Plays [media] in place of whatever plays. Returns play()'s own promise. No await before it: iOS may freeze the page. */
export function startPlaying(media: HTMLMediaElement): Promise<void> {
  takeLead(media)
  unmute(media)
  const started = media.play()
  sync()
  started?.catch(sync)
  return started ?? Promise.resolve()
}

/** [meant]: someone wanted this pause, so it is not taken for the phone's */
export function stopPlaying(media: HTMLMediaElement, { meant }: { meant: boolean }) {
  register(media)
  if (meant) keepPaused(media)
  if (media.paused) return
  media.pause()
  sync()
}

/** For the silent clip that unlocks an element in a tap: it plays without taking the lead */
export function unlock(media: HTMLMediaElement) {
  media.play()?.catch(() => {})
}

/** A player was started outside our code: the browser's own controls, or autoplay */
export function tookOver(media: HTMLMediaElement) {
  // A late event: something else has stopped it since
  if (media.paused) return
  takeLead(media)
  // iPhone pauses a player that is unmuted outside a tap
  if (unmute(media) && media.paused) players.get(media)?.onBlocked?.()
  sync()
}

export const leaderIs = (media: HTMLMediaElement) => leader === media
export const mutedByApp = (media: HTMLMediaElement) => ours.has(media) && media.muted
/** The viewer chose this player's mute: it is theirs from now on */
export const viewerOwnsMute = (media: HTMLMediaElement) => { ours.delete(media) }

/** Nothing is playing any more */
export function clear() {
  leader = null
  send('none')
}
