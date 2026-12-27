/*
 * Dev only: which way of playing a sound makes an iPhone show Pause on its lock screen (#279)? Songs play there with
 * the button showing Play. Each test plays the same clip on an element of its own, one step closer to what the music
 * player does. The first one that shows Play names the step that breaks it.
 * Nothing here is used by the player. The answers go to the player's log, which a guided check sends.
 */

import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { musicLog } from '../../player/diagnostics'
import { silentWavDataUrl } from '../../player/silentWav'

const CLIP = '/dev-tests/lock-sound.m4a'
const CLIP_S = 180
/** About what looking up a song takes */
export const LOOKUP_MS = 1500

interface Way {
  name: string
  /** Title and buttons for the lock screen, as the player sets them */
  info: boolean
  /** A silent clip in the tap, the real one after a wait */
  late: boolean
  /** Also says in words that it plays */
  state?: boolean
  /** The element is on the page */
  onPage?: boolean
}

export const WAYS: Way[] = [
  { name: 'Test 1: only the sound', info: false, late: false },
  { name: 'Test 2: with a title', info: true, late: false },
  { name: 'Test 3: like a song', info: true, late: true },
  { name: 'Test 4: like a song, state set', info: true, late: true, state: true },
  { name: 'Test 5: like a song, on the page', info: true, late: true, onPage: true },
]

const ANSWERS = ['Pause', 'Play', 'Nothing'] as const
type Answer = typeof ANSWERS[number]
const ACTIONS = ['play', 'pause', 'nexttrack', 'previoustrack', 'seekto'] as const

function showInfo(way: Way, audio: HTMLAudioElement) {
  const session = navigator.mediaSession
  if (!session) return
  const handlers: Partial<Record<typeof ACTIONS[number], MediaSessionActionHandler>> = way.info ? {
    play: () => { void audio.play().catch(() => {}) },
    pause: () => audio.pause(),
    nexttrack: () => {},
    previoustrack: () => {},
    seekto: d => { if (d.seekTime != null) audio.currentTime = d.seekTime },
  } : {}
  for (const action of ACTIONS) {
    try { session.setActionHandler(action, handlers[action] ?? null) } catch { /* not offered here */ }
  }
  try {
    session.metadata = way.info ? new MediaMetadata({ title: way.name, artist: 'StaveCast' }) : null
    if (way.info) session.setPositionState?.({ duration: CLIP_S, position: 0, playbackRate: 1 })
    else session.setPositionState?.()
  } catch { /* old browsers */ }
}

function clearInfo() {
  const session = navigator.mediaSession
  if (!session) return
  for (const action of ACTIONS) { try { session.setActionHandler(action, null) } catch { /* not offered here */ } }
  try {
    session.metadata = null
    session.playbackState = 'none'
    session.setPositionState?.()
  } catch { /* old browsers */ }
}

export default function LockButtonTest() {
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const wait = useRef<ReturnType<typeof setTimeout>>()
  const [running, setRunning] = useState<number | null>(null)
  const [answers, setAnswers] = useState<Record<number, Answer>>({})

  function stop() {
    clearTimeout(wait.current)
    const audio = audioRef.current
    audioRef.current = null
    if (audio) {
      audio.pause()
      // iPhone never shows a muted element, so an earlier test can't stand in for the next one
      audio.muted = true
      audio.removeAttribute('src')
      audio.remove()
    }
    clearInfo()
    setRunning(null)
  }

  function start(index: number) {
    stop()
    const way = WAYS[index]
    const audio = audioRef.current = new Audio()
    audio.preload = 'auto'
    if (way.onPage) document.body.appendChild(audio)
    for (const event of ['play', 'playing', 'pause', 'waiting'] as const) {
      audio.addEventListener(event, () => musicLog(`lock button test ${index + 1}: ${event}`, { t: audio.currentTime, hidden: document.hidden }))
    }
    const play = () => audio.play().catch((e: Error) => musicLog(`lock button test ${index + 1}: refused`, e.name))
    if (way.state) {
      audio.addEventListener('play', () => { navigator.mediaSession.playbackState = 'playing' })
      audio.addEventListener('pause', () => { navigator.mediaSession.playbackState = 'paused' })
    }
    showInfo(way, audio)
    audio.src = way.late ? silentWavDataUrl() : CLIP
    void play()
    if (way.late) {
      wait.current = setTimeout(() => {
        audio.src = CLIP
        void play()
      }, LOOKUP_MS)
    }
    setRunning(index)
  }

  function answer(index: number, shown: Answer) {
    musicLog(`lock button test ${index + 1}: lock screen showed`, shown)
    setAnswers(before => ({ ...before, [index]: shown }))
    if (running === index) stop()
  }

  useEffect(() => () => {
    clearTimeout(wait.current)
    if (!audioRef.current) return
    audioRef.current.pause()
    audioRef.current.remove()
    clearInfo()
  }, [])

  return (
    <div className="mx-auto max-w-md space-y-4 p-4 text-sm text-neutral-300">
      <h1 className="text-lg font-semibold text-neutral-100">Play or Pause on the lock screen</h1>
      <ol className="list-decimal space-y-1 pl-5">
        <li>Tap a test. You hear low beeps after a moment.</li>
        <li>Lock the phone, wait about 3 seconds and look at the button.</li>
        <li>Unlock and tap what it showed while you heard the beeps.</li>
      </ol>
      {WAYS.map((way, index) => (
        <section key={way.name} className="space-y-2 rounded-xl bg-neutral-900 p-4">
          <button type="button" onClick={() => start(index)}
            className="w-full rounded-lg bg-red-600 px-4 py-3 text-base font-medium text-white">
            {running === index ? 'Playing: lock the phone now' : way.name}
          </button>
          {(running === index || answers[index]) && (
            <div className="flex items-center gap-2">
              <span className="flex-1">The button showed</span>
              {ANSWERS.map(shown => (
                <button key={shown} type="button" aria-pressed={answers[index] === shown} onClick={() => answer(index, shown)}
                  className="rounded-lg bg-neutral-800 px-3 py-2 aria-pressed:bg-red-600">{shown}</button>
              ))}
            </div>
          )}
        </section>
      ))}
      <Link to="/" className="block text-center text-red-400">Back to StaveCast</Link>
    </div>
  )
}
