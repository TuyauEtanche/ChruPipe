/*
 * Dev only: can an iPhone start or keep sound at the moment the screen locks
 * while a video plays (#245)? A made-up clip with high beeps plays, and a
 * separate sound with low beeps takes over when the page is hidden. The sound
 * is HLS with short segments, as the real one would be; the plain file is for
 * browsers without it. Each test has its own element, so that one test's tap
 * can't unlock the other's.
 * Nothing here is the real feature, and no video screen uses it.
 */

import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { versionLabel } from '../../version'
import { describe, METHOD_NAMES, type Method, type Run } from './lockSound'

const KEY = 'devtest.lockSound'
/** How long after coming back the picture is checked */
export const PICTURE_CHECK_MS = 3000

type Saved = Partial<Record<Method, Run>>

function load(): Saved {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Saved } catch { return {} }
}

function appKind(): Run['app'] {
  const standalone = (navigator as Navigator & { standalone?: boolean }).standalone
  return standalone || window.matchMedia?.('(display-mode: standalone)').matches ? 'Home Screen app' : 'Safari'
}

export default function LockSoundTest() {
  const videoRef = useRef<HTMLVideoElement>(null)
  const soundARef = useRef<HTMLAudioElement>(null)
  const soundBRef = useRef<HTMLAudioElement>(null)
  const soundRefs = { A: soundARef, B: soundBRef }
  const runRef = useRef<Run | null>(null)
  const startedAt = useRef(0)
  const check = useRef<ReturnType<typeof setTimeout>>()
  const [results, setResults] = useState<Saved>(load)
  const [running, setRunning] = useState<Method | null>(null)

  const elapsed = () => Date.now() - startedAt.current

  /** Kept on the phone at once: it may close the page while it is locked */
  function save(run: Run) {
    setResults(previous => {
      const next = { ...previous, [run.method]: { ...run } }
      try { localStorage.setItem(KEY, JSON.stringify(next)) } catch { /* shown on screen anyway */ }
      return next
    })
  }

  function note(what: string) {
    const run = runRef.current
    if (!run || run.log.length >= 200) return
    run.log.push({ ms: elapsed(), what })
    save(run)
  }

  /** The sound element of the running test */
  const soundOf = (method: Method) => soundRefs[method].current!

  function playSound(method: Method) {
    soundOf(method).play()?.catch((e: Error) => {
      if (runRef.current) runRef.current.refused = e.name
      note(`sound: refused ${e.name}`)
    })
  }

  function stop() {
    clearTimeout(check.current)
    videoRef.current?.pause()
    soundARef.current?.pause()
    soundBRef.current?.pause()
    runRef.current = null
    setRunning(null)
  }

  /** Both elements have to be touched during the tap, or iOS won't let them start later */
  function start(method: Method) {
    stop()
    const video = videoRef.current!
    const sound = soundOf(method)
    startedAt.current = Date.now()
    runRef.current = { method, date: new Date().toLocaleString(), app: appKind(), version: versionLabel, device: navigator.userAgent, log: [] }
    setRunning(method)
    video.currentTime = 0
    void video.play()?.catch((e: Error) => note(`video: refused ${e.name}`))
    if (method === 'A') {
      sound.muted = false
      sound.load()
    } else {
      sound.muted = true
      sound.currentTime = 0
      playSound(method)
    }
    note('start')
  }

  function onHidden() {
    const run = runRef.current!
    const video = videoRef.current!
    const sound = soundOf(run.method)
    if (run.hidden) return
    run.hidden = { ms: elapsed(), videoAt: video.currentTime, videoWasPaused: video.paused }
    // B only counts as "already running" if the phone had left the muted sound alone
    if (run.method === 'B' && sound.paused) run.mutedSoundStopped = true
    note(`page hidden, sound ${sound.paused ? 'paused' : 'playing'}: ${sound.currentSrc}`)
    if (run.method === 'B') sound.muted = false
    if (run.method === 'A' || Math.abs(sound.currentTime - video.currentTime) > 0.5) sound.currentTime = video.currentTime
    if (run.method === 'A' || sound.paused) playSound(run.method)
    video.pause()
  }

  function onShown() {
    const run = runRef.current!
    const video = videoRef.current!
    const sound = soundOf(run.method)
    if (!run.hidden || run.back) return
    const hiddenMs = run.hidden.ms
    // How far the sound got says more than any event: a frozen page hears nothing until it wakes
    const reached = sound.currentTime
    run.back = {
      awaySeconds: (elapsed() - hiddenMs) / 1000,
      soundSeconds: run.refused ? 0 : Math.max(0, reached - run.hidden.videoAt),
      soundStillPlaying: !sound.paused,
      videoResumedByItself: run.log.some(l => l.ms > hiddenMs && l.what === 'video: play'),
    }
    note('page shown')
    sound.pause()
    const target = run.back.soundSeconds >= 1 ? reached : run.hidden.videoAt
    video.currentTime = target
    void video.play()?.catch((e: Error) => note(`video: refused ${e.name}`))
    check.current = setTimeout(() => {
      const moved = video.currentTime - target
      run.pictureOk = !video.paused && moved > 0.5 && moved < PICTURE_CHECK_MS / 1000 + 2
      note(`picture check: ${moved.toFixed(1)} s on`)
      stop()
    }, PICTURE_CHECK_MS)
  }

  useEffect(() => {
    const onVisibility = () => {
      if (!runRef.current) return
      if (document.visibilityState === 'hidden') onHidden()
      else onShown()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      clearTimeout(check.current)
    }
  // The handlers only use refs and state setters
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function onSoundEvent(method: Method, event: 'play' | 'pause' | 'playing') {
    const run = runRef.current
    if (run?.method !== method) return
    if (event === 'playing' && run.hidden && run.startedAfterMs === undefined) run.startedAfterMs = elapsed() - run.hidden.ms
    note(`sound: ${event}`)
  }

  function answer(method: Method, heard: boolean) {
    const run = results[method]
    if (run) save({ ...run, heard })
  }

  const button = 'w-full rounded-lg bg-red-600 px-4 py-3 text-base font-medium text-white disabled:opacity-40'

  return (
    <div className="mx-auto max-w-md space-y-4 p-4 text-sm text-neutral-300">
      <h1 className="text-lg font-semibold text-neutral-100">Sound when the phone is locked</h1>
      <ol className="list-decimal space-y-1 pl-5">
        <li>Pause any music and turn the volume up.</li>
        <li>Tap a test below. The clip plays with high beeps.</li>
        <li>After a few seconds, lock the phone with the side button.</li>
        <li>Wait one minute. Low beeps mean the sound took over.</li>
        <li>Unlock, come back here and answer the question.</li>
      </ol>

      <video ref={videoRef} data-dev-test src="/dev-tests/lock-video.mp4" playsInline preload="auto" className="w-full rounded-lg bg-black"
        data-testid="video"
        onPlay={() => note('video: play')} onPause={() => note('video: pause')} onPlaying={() => note('video: playing')} />
      {(['A', 'B'] as const).map(method => (
        <audio key={method} ref={soundRefs[method]} preload="auto" data-testid={`sound-${method}`}
          onPlay={() => onSoundEvent(method, 'play')} onPause={() => onSoundEvent(method, 'pause')}
          onPlaying={() => onSoundEvent(method, 'playing')}>
          <source src="/dev-tests/hls/sound.m3u8" type="application/vnd.apple.mpegurl" />
          <source src="/dev-tests/lock-sound.m4a" type="audio/mp4" />
        </audio>
      ))}

      {(['A', 'B'] as const).map(method => {
        const run = results[method]
        return (
          <section key={method} className="space-y-2 rounded-xl bg-neutral-900 p-4">
            <button type="button" className={button} onClick={() => start(method)} disabled={running === method}>
              {running === method ? 'Running: lock the phone now' : METHOD_NAMES[method]}
            </button>
            {run && (
              <>
                <p className="text-xs text-neutral-500">{run.app} · {run.date} · {run.version}</p>
                <ul className="space-y-1 text-neutral-100">
                  {describe(run).map(line => <li key={line}>{line}</li>)}
                </ul>
                {run.back && (
                  <div className="flex items-center gap-2">
                    <span className="flex-1">Did you hear low beeps while locked?</span>
                    {([['Yes', true], ['No', false]] as const).map(([label, value]) => (
                      <button key={label} type="button" aria-pressed={run.heard === value} onClick={() => answer(method, value)}
                        className="rounded-lg bg-neutral-800 px-4 py-2 aria-pressed:bg-red-600">{label}</button>
                    ))}
                  </div>
                )}
                <details className="text-xs text-neutral-500">
                  <summary>Details</summary>
                  <p className="break-words">{run.device}</p>
                  <ul>{run.log.map((l, i) => <li key={i}>{(l.ms / 1000).toFixed(2)} s {l.what}</li>)}</ul>
                </details>
              </>
            )}
          </section>
        )
      })}

      <Link to="/" className="block text-center text-red-400">Back to StaveCast</Link>
    </div>
  )
}
