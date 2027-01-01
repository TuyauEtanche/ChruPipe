/**
 * Keeps the watch page's player in the party (#323): every half second, on each new state and on the player's own
 * events it compares with where it should be and corrects (sync/keepInStep). The viewer's play, pause and seek go to
 * the server. A pause nobody here asked for (phone locked, a call) only takes this device out until it comes back.
 */
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { useNavigate } from 'react-router-dom'
import { useConnectStore } from '../connect/useConnectStore'
import { playOrMute } from '../connect/playOrMute'
import { showMessage } from '../components/ui/snackbarStore'
import { expectedPosition, isReady, keepInStep, RATE_STEP } from '../sync/keepInStep'
import { startPlaying, stopPlaying } from '../utils/leader'
import { onViewerIntent } from '../utils/viewerIntent'
import { partyClock } from './clock'
import { itemPath } from './items'
import { partyApi, type PartyAction, type PartyReport } from './partyApi'
import { usePartyStore } from './partyStore'
import { joinParty, leaveParty, notFound, partyGone, timed } from './session'
import type { PartyView } from './types'

const TICK_MS = 500
const REPORT_EVERY_MS = 5_000
/** A change of status is told at once, but not more often than this */
const REPORT_GAP_MS = 500
/** A source being replaced also pauses: only a pause that lasts is the phone's */
const OUTSIDE_PAUSE_MS = 1_000
/** A paused player that still has nothing loaded by then is started again */
const GIVE_UP_MS = 8_000
/** Arrow keys come in bursts, and the server counts them */
const SEEK_GAP_MS = 250
/** Put in place twice and still a little off: that is in place, or it would never be ready */
const PLACED_WITHIN_S = 1
/** A jump of our own makes the player load: for this long that is not a stall, and it isn't playing yet either */
const JUMP_LANDS_WITHIN_MS = 3_000
const RATES = [1 - RATE_STEP, 1, 1 + RATE_STEP]

/** Pages holding each party: the last one to go leaves it */
const holders = new Map<string, number>()

interface Options {
  /** The player that sounds: the <video>, or a locked video's sound */
  leaderRef: RefObject<HTMLMediaElement>
  leaderKey: string
  /** The party this page's video belongs to, or null */
  party: PartyView | null
  safari: boolean
}

const fresh = () => ({
  rev: -1, places: 0, factor: 1,
  lastJump: null as { at: number; took: number } | null, jumpStarted: null as number | null,
  dataSince: null as number | null,
  pausedByUs: false, outsideSince: null as number | null, away: false,
  /** Requests under way: until they are answered, the last state is not to be obeyed */
  pending: 0,
  sent: { key: '', at: 0 },
})

export function usePartyPlayer({ leaderRef, leaderKey, party, safari }: Options) {
  const navigate = useNavigate()
  const id = party?.id ?? null
  const partyRef = useRef(party)
  partyRef.current = party
  const memory = useRef(fresh())
  const [away, setAwayState] = useState(false)
  /** Play was pressed and the party hasn't answered yet */
  const [asking, setAsking] = useState(false)
  const startTimer = useRef<number>()
  const seekTimer = useRef<number>()
  // The player can appear after the party does (a reload) or be replaced, without its key changing
  const [player, setPlayer] = useState<HTMLMediaElement | null>(null)
  useEffect(() => { if (leaderRef.current !== player) setPlayer(leaderRef.current) })

  const send = useCallback((status: PartyReport['status'], position: number) => {
    const now = partyRef.current
    if (!now) return
    const key = `${now.rev}:${status}`
    const { sent } = memory.current
    const since = Date.now() - sent.at
    if (since < (key === sent.key ? REPORT_EVERY_MS : REPORT_GAP_MS)) return
    memory.current.sent = { key, at: Date.now() }
    timed(() => partyApi.report(now.id, useConnectStore.getState().deviceId, { rev: now.rev, status, position }))
      .then(usePartyStore.getState().applyView)
      .catch(error => { if (notFound(error)) partyGone(now.id) /* offline: the next one catches up */ })
  }, [])

  const setAway = useCallback((value: boolean) => {
    memory.current.away = value
    memory.current.sent = { key: '', at: 0 }
    setAwayState(value)
  }, [])

  const stopHere = useCallback((element: HTMLMediaElement) => {
    if (element.paused) return
    memory.current.pausedByUs = true
    stopPlaying(element, { meant: true })
  }, [])

  const run = useCallback(() => {
    const now = partyRef.current
    const element = leaderRef.current
    const m = memory.current
    if (!now) return
    const { playback } = now
    const position = element?.currentTime ?? 0
    if (now.rev !== m.rev) {
      m.rev = now.rev
      m.places = 0
      if (playback.phase === 'gathering') { m.lastJump = null; m.factor = 1 }
    }
    if (m.away) { send('away', position); return }
    if (!element || element.readyState < HTMLMediaElement.HAVE_METADATA) { m.dataSince = null; send('loading', position); return }
    if (element.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) m.dataSince = null
    else m.dataSince ??= Date.now()

    if (m.outsideSince !== null) {
      const paused = Date.now() - m.outsideSince
      const loaded = element.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA
      if (!element.paused || (!loaded && paused > GIVE_UP_MS)) m.outsideSince = null
      else {
        if (loaded && paused >= OUTSIDE_PAUSE_MS) { m.outsideSince = null; setAway(true); send('away', position) }
        else if (!loaded) send('loading', position)
        return
      }
    }
    if (m.pending > 0) return

    const serverNow = partyClock.now()
    const duration = now.item.duration || (Number.isFinite(element.duration) ? element.duration : 0)
    const canPlay = element.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA
      || (safari && m.dataSince !== null && Date.now() - m.dataSince >= 1000)
    const step = keepInStep({
      now: serverNow, playback, duration, position, paused: element.paused, ended: element.ended,
      canPlay, seeking: element.seeking, safari, rate: m.factor, lastJump: m.lastJump,
    })
    window.clearTimeout(startTimer.current)
    switch (step.type) {
      case 'place':
        if (m.places < 2) { m.places++; element.currentTime = step.position }
        // Given up on the exact place: the common start is still to be kept
        else if (playback.phase === 'playing') startTimer.current = window.setTimeout(run, Math.max(0, playback.at - serverNow))
        break
      case 'startAt':
        startTimer.current = window.setTimeout(run, Math.max(0, step.time - serverNow))
        break
      case 'start':
        playOrMute(element, () => setAway(true))
        break
      case 'stop':
        stopHere(element)
        break
      case 'rate':
        m.factor = step.value
        break
      case 'jump':
        m.factor = 1
        m.lastJump = { at: serverNow, took: 0 }
        m.jumpStarted = Date.now()
        element.currentTime = step.position
        break
    }
    const rate = playback.speed * (playback.phase === 'playing' ? m.factor : 1)
    // The rate first: each of the two fires ratechange, and a default that doesn't match the rate looks like a choice
    if (Math.abs(element.playbackRate - rate) > 0.001) element.playbackRate = rate
    if (element.defaultPlaybackRate !== playback.speed) element.defaultPlaybackRate = playback.speed

    if (m.jumpStarted !== null && Date.now() - m.jumpStarted >= JUMP_LANDS_WITHIN_MS) m.jumpStarted = null
    if (!element.paused && !element.ended) {
      if (m.jumpStarted !== null) return
      const playing = !element.seeking && element.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA
      send(playing ? 'playing' : 'loading', element.currentTime)
      return
    }
    const close = m.places >= 2 && Math.abs(element.currentTime - playback.position) <= PLACED_WITHIN_S
    const ready = element.ended || isReady({
      target: close ? element.currentTime : expectedPosition(playback, duration, serverNow),
      position: element.currentTime, seeking: element.seeking, readyState: element.readyState, safari,
      currentDataSince: m.dataSince, now: Date.now(),
    })
    send(ready ? 'ready' : 'loading', element.currentTime)
  }, [leaderRef, safari, send, setAway, stopHere])

  /** Asks the party to do it for everyone; the answer is the new state */
  const act = useCallback((action: PartyAction, extra: { position?: number; speed?: number }) => {
    const now = partyRef.current
    if (!now) return
    // Kept: the answer may come after this device changed party
    const m = memory.current
    m.pending++
    timed(() => partyApi.do(now.id, useConnectStore.getState().deviceId, action, extra))
      .then(usePartyStore.getState().applyView)
      .catch(error => {
        if (notFound(error)) partyGone(now.id)
        else showMessage("Couldn't reach the party. Try again.")
      })
      .finally(() => {
        m.pending--
        if (action === 'play') setAsking(false)
        run()
      })
  }, [run])

  /** Back in with the others. In a tap, this is what lets an iPhone start with sound */
  const back = useCallback(() => {
    const element = leaderRef.current
    const now = partyRef.current
    setAway(false)
    Object.assign(memory.current, { outsideSince: null, factor: 1, lastJump: null })
    if (!element || !now) return
    const { playback } = now
    const serverNow = partyClock.now()
    if (playback.phase === 'playing' && playback.at <= serverNow) {
      memory.current.jumpStarted = Date.now()
      element.currentTime = expectedPosition(playback, now.item.duration, serverNow)
      playOrMute(element, () => setAway(true))
    }
    run()
  }, [leaderRef, run, setAway])

  // Another party, or none: nothing remembered carries over
  useEffect(() => {
    memory.current = fresh()
    setAwayState(false)
    setAsking(false)
    return () => {
      window.clearTimeout(startTimer.current)
      window.clearTimeout(seekTimer.current)
      seekTimer.current = undefined
    }
  }, [id])

  // Each new state
  useEffect(() => { run() }, [party?.rev, party?.playback.phase, run])

  useEffect(() => {
    if (!id) return
    const element = player
    const playingNow = () => {
      const now = partyRef.current
      return Boolean(now && now.playback.phase === 'playing' && now.playback.at <= partyClock.now())
    }
    const landed = () => {
      const m = memory.current
      if (m.jumpStarted === null) return
      if (m.lastJump) m.lastJump.took = (Date.now() - m.jumpStarted) / 1000
      m.jumpStarted = null
    }
    const onPause = () => {
      const m = memory.current
      if (m.pausedByUs) { m.pausedByUs = false; return }
      if (!element || element.ended || m.away || m.pending > 0 || !playingNow()) return
      m.outsideSince = Date.now()
    }
    const onPlay = () => {
      memory.current.outsideSince = null
      if (memory.current.away) setAway(false)
      run()
    }
    const onEmptied = () => { Object.assign(memory.current, { outsideSince: null, pausedByUs: false, dataSince: null, places: 0 }) }
    // A jump into what is already loaded may bring no `playing`
    const onSeeked = () => {
      if (element && (element.paused || element.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA)) landed()
      run()
    }
    const onPlaying = () => { landed(); run() }
    const onRate = () => {
      const now = partyRef.current
      if (!element || !now) return
      const { speed } = now.playback
      const rate = element.playbackRate
      // Ours, or a new source going back to its default
      if (RATES.some(factor => Math.abs(rate - speed * factor) < 0.001)) return
      if (Math.abs(rate - element.defaultPlaybackRate) < 0.001) return
      act('speed', { speed: rate })
    }
    const listeners: [string, () => void][] = [
      ['pause', onPause], ['play', onPlay], ['emptied', onEmptied], ['seeked', onSeeked], ['playing', onPlaying],
      ['ratechange', onRate], ['canplay', run], ['waiting', run], ['ended', run], ['loadedmetadata', run],
    ]
    listeners.forEach(([name, listener]) => element?.addEventListener(name, listener))
    // The phone was unlocked, or the call is over: come back without being asked
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return
      if (memory.current.away || memory.current.outsideSince !== null) back()
    }
    document.addEventListener('visibilitychange', onVisible)
    const unwatch = partyClock.watchVisibility(partyApi.time)
    const timer = window.setInterval(run, TICK_MS)
    run()
    return () => {
      listeners.forEach(([name, listener]) => element?.removeEventListener(name, listener))
      document.removeEventListener('visibilitychange', onVisible)
      unwatch()
      window.clearInterval(timer)
    }
  }, [id, leaderKey, player, run, act, back, setAway])

  // The viewer's own play, pause and seek
  useEffect(() => {
    if (!id) return
    const mine = (media: HTMLMediaElement) => media === leaderRef.current
    return onViewerIntent({
      play: media => {
        const now = partyRef.current
        if (!mine(media) || !now) { void startPlaying(media).catch(() => {}); return }
        const m = memory.current
        const { playback } = now
        const underWay = playback.phase === 'playing' && playback.at <= partyClock.now()
        // Back in. A party that is paused (everyone had stepped away) is started by the same press
        if (m.away || m.outsideSince !== null || (underWay && media.paused)) back()
        if (playback.phase !== 'paused') return
        setAsking(true)
        act('play', { position: media.currentTime })
      },
      pause: media => {
        if (!mine(media)) { stopPlaying(media, { meant: true }); return }
        stopHere(media)
        act('pause', { position: media.currentTime })
      },
      seek: (media, seconds) => {
        media.currentTime = seconds
        if (!mine(media)) return
        const m = memory.current
        m.places = 0
        // A burst of seeks counts as one request under way
        if (seekTimer.current === undefined) m.pending++
        else window.clearTimeout(seekTimer.current)
        seekTimer.current = window.setTimeout(() => {
          seekTimer.current = undefined
          act('seek', { position: seconds })
          m.pending--
        }, SEEK_GAP_MS)
      },
    })
  }, [id, leaderRef, act, back, stopHere])

  // The page closed, or shows another video: that is leaving
  useEffect(() => {
    if (!id) return
    holders.set(id, (holders.get(id) ?? 0) + 1)
    return () => {
      holders.set(id, holders.get(id)! - 1)
      // A moment later: the same page may be taking hold again
      window.setTimeout(() => {
        if (holders.get(id) || usePartyStore.getState().mine?.id !== id) return
        leaveParty(id)
        showMessage('You left the party', {
          action: {
            label: 'Rejoin',
            run: () => void joinParty(id).then(view => { if (view) navigate(itemPath(view.item)!) }),
          },
        })
      }, 0)
    }
  }, [id, navigate])

  // The server no longer has this device in it
  const previous = useRef(id)
  useEffect(() => {
    const before = previous.current
    previous.current = id
    if (before && !id && !usePartyStore.getState().mine) partyGone(before)
  }, [id])

  return { away: Boolean(id) && away, asking, back }
}
