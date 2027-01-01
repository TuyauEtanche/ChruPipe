/**
 * Tells your other devices what song or episode this one plays, and carries out what they ask (#162).
 *
 * A phone can lose its live connection while locked, or keep one that looks open and is dead, while its ordinary
 * requests still go out. So every answer to a report carries the pending commands, and a connection that shows no
 * sign of life is opened again.
 *
 * One report is out at a time: two can arrive in the wrong order, and a late "playing" after "paused" would stay.
 */
import { connectApi } from '../api/client'
import { onAudioCommands, onSnapshot, onStreamOpen, requestReconnect } from '../connect/registry'
import { useConnectStore } from '../connect/useConnectStore'
import type { AudioCommand, AudioState } from '../connect/types'
import { kindOf } from './playbackKind'
import { nowPlayingHere, onPlayerEvent, pauseFromAnotherDevice, playFromAnotherDevice, seek } from './player'
import { selectCurrentTrack, useMusicStore } from './useMusicStore'

/** Reports are at least this far apart */
export const REPORT_GAP_MS = 300
/** While playing, a report at least this often */
export const REPORT_EVERY_MS = 5000
/** A report that isn't followed by a snapshot within this long went out on a dead connection */
export const SNAPSHOT_MS = 5000
export const RECONNECT_GAP_MS = 30_000
/** Coming back after this long, say something even with nothing playing: it tests the connection */
export const AWAY_MS = 20_000
/** A track that ran out and is followed by another within this long is one queue going on, not a new start */
export const NEXT_TRACK_MS = 10_000

export function startAudioConnect(): () => void {
  let done = 0
  let busy = false
  let again = false
  /** The server may hold a song or episode of ours */
  let shown = false
  /** The next report goes out even with nothing to say */
  let owed = false
  let lastSent = -Infinity
  let lastReconnect = -Infinity
  let hiddenAt: number | null = null
  let snapshots = 0
  /** Whether the last state we wanted to send was playing */
  let wasPlaying = false
  /** When a track ran out, if that is why it no longer plays */
  let ranOutAt: number | null = null
  /** Playing was started here, and no report saying so has been answered yet */
  let started = false
  let later: ReturnType<typeof setTimeout> | undefined
  let laterDue = 0
  let watchdog: ReturnType<typeof setTimeout> | undefined
  let stopped = false

  const current = (): Omit<AudioState, 'updatedAt'> | null => {
    const now = nowPlayingHere()
    if (!now) return null
    const { track } = now
    return {
      item: {
        kind: kindOf(track) === 'podcast' ? 'episode' : 'song',
        id: track.id, title: track.title, artist: track.artist,
        thumbnailUrl: track.thumbnailUrl, duration: now.duration,
      },
      position: now.position, playing: now.playing, speed: now.rate, blocked: now.blocked,
    }
  }

  const reconnect = () => {
    if (Date.now() - lastReconnect < RECONNECT_GAP_MS) return
    lastReconnect = Date.now()
    requestReconnect()
  }

  /** Sends a report soon, at least REPORT_GAP_MS after the last one */
  const report = () => {
    if (stopped) return
    // A locked phone may stop timers: one that is past its time no longer holds the others back
    if (later !== undefined) {
      if (Date.now() < laterDue) return
      clearTimeout(later)
      later = undefined
    }
    const wait = lastSent + REPORT_GAP_MS - Date.now()
    if (wait <= 0) { void post(); return }
    laterDue = Date.now() + wait
    later = setTimeout(() => { later = undefined; void post() }, wait)
  }

  const post = async () => {
    const { enabled, deviceId } = useConnectStore.getState()
    if (stopped || !enabled) return
    if (busy) { again = true; return }
    const audio = current()
    noticeStart(audio)
    if (!audio && !shown && !owed) return
    busy = true
    lastSent = Date.now()
    if (audio) shown = true
    const seen = snapshots
    try {
      const takeOver = started
      const answer = await connectApi.audio(deviceId, audio, done, ...(takeOver ? [true] : []))
      if (takeOver) started = false
      owed = false
      if (!audio) shown = false
      if (!answer.connected) reconnect()
      else if (snapshots === seen && watchdog === undefined) {
        watchdog = setTimeout(() => { watchdog = undefined; reconnect() }, SNAPSHOT_MS)
      }
      carryOut(answer.commands)
    } catch (error) {
      // Kept: the next event, stream opening, "online" or return to the page sends the newest state
      if ((error as { response?: { status?: number } }).response?.status === 404) reconnect()
    } finally {
      busy = false
      if (again) { again = false; report() }
    }
  }

  // The next song in a queue, a reconnect and the 5 s report are not starts
  const noticeStart = (audio: ReturnType<typeof current>) => {
    if (audio?.playing) {
      if (!wasPlaying || (ranOutAt !== null && Date.now() - ranOutAt > NEXT_TRACK_MS)) started = true
      wasPlaying = true
      ranOutAt = null
    } else if (wasPlaying && audio && audio.item.duration > 0 && audio.position >= audio.item.duration - 1.5) {
      ranOutAt ??= Date.now()
    } else {
      wasPlaying = false
      started = false
      ranOutAt = null
    }
  }

  const carryOut = (commands: AudioCommand[]) => {
    if (!useConnectStore.getState().enabled) return
    const fresh = commands.filter(c => c.n > done).sort((a, b) => a.n - b.n)
    if (fresh.length === 0) return
    for (const command of fresh) {
      done = command.n
      // Nothing heard since the page opened: a queue from an earlier visit is not started from elsewhere
      if (!nowPlayingHere()) continue
      if (command.type === 'play') void playFromAnotherDevice().then(report)
      else if (command.type === 'pause') pauseFromAnotherDevice()
      else if (command.type === 'seek' && command.position != null) seek(command.position)
    }
    owed = true
    report()
  }

  const periodic = () => {
    if (Date.now() - lastSent >= REPORT_EVERY_MS && nowPlayingHere()?.playing) report()
  }
  // From the player's own time updates and a timer: a locked phone may stop timers
  const timer = setInterval(periodic, 1000)

  const onVisibility = () => {
    if (document.visibilityState !== 'visible') { hiddenAt = Date.now(); return }
    if (hiddenAt !== null && Date.now() - hiddenAt >= AWAY_MS) {
      owed = true
      lastReconnect = -Infinity
    }
    hiddenAt = null
    report()
  }
  document.addEventListener('visibilitychange', onVisibility)
  window.addEventListener('online', report)

  const undo = [
    onPlayerEvent(event => { if (event === 'timeupdate') periodic(); else report() }),
    useMusicStore.subscribe((s, before) => {
      if (selectCurrentTrack(s)?.id !== selectCurrentTrack(before)?.id || s.needsTap !== before.needsTap ||
          s.playing !== before.playing || s.rate !== before.rate || s.error !== before.error) report()
    }),
    onAudioCommands(carryOut),
    onStreamOpen(report),
    onSnapshot(snapshot => {
      snapshots++
      clearTimeout(watchdog)
      watchdog = undefined
      // The server keeps what a reloaded page reported before: it has heard nothing since, and says so
      const { deviceId } = useConnectStore.getState()
      if (!busy && !nowPlayingHere() && snapshot.devices.some(d => d.id === deviceId && d.audio)) {
        owed = true
        report()
      }
    }),
  ]

  return () => {
    stopped = true
    clearInterval(timer)
    clearTimeout(later)
    clearTimeout(watchdog)
    document.removeEventListener('visibilitychange', onVisibility)
    window.removeEventListener('online', report)
    undo.forEach(off => off())
  }
}
