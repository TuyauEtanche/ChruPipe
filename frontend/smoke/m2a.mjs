// M2(a) smoke: speed, skip, sleep timer, end-of-track, progress after reload (real <audio>, WAV fixtures)
import { launch, open, engine, ep, until, sleep, check, failed, ctl } from './harness.mjs'

await ctl({ norange: false, dropAfterBytes: 0, bytesPerSecond: 0, offline: false })
const browser = await launch()
const { page, ctx, errors } = await open(browser)
const e = engine(page)

await e.play([ep('ep1'), ep('ep2')])
let s = await until(async () => { const x = await e.state(); return x.playing && x.t > 0.5 && x });
check('podcast plays from the real fixture', !!s, JSON.stringify(s))

// speed
await e.call('setRate', 2)
const t0 = (await e.state()).t; await sleep(2000); const t1 = (await e.state()).t
check('speed 2x: ~4 s of audio in 2 s', t1 - t0 > 3.5 && t1 - t0 < 4.6, `advanced ${(t1 - t0).toFixed(2)} s`)
check('audio element playbackRate is 2', (await e.state()).pr === 2)

// speed survives the source change
await e.call('next', false)
s = await until(async () => { const x = await e.state(); return x.index === 1 && x.playing && x.t > 0.3 && x })
check('next episode plays', !!s)
check('speed persists across the source change', s?.pr === 2, `playbackRate=${s?.pr}`)

// music is never sped up
await e.play([ep('song', 'music', 200)])
// (songs are downloaded and played from memory: a blob: source)
s = await until(async () => { const x = await e.state(); return x.src?.startsWith('blob:') && x.playing && x.t > 0.3 && x })
check('music at 1x while the podcast speed is 2x', s?.pr === 1, `playbackRate=${s?.pr}`)
await e.play([ep('ep1'), ep('ep2')])
s = await until(async () => { const x = await e.state(); return !x.src?.startsWith('blob:') && x.playing && x.t > 0.3 && x })
check('back to a podcast: 2x again', s?.pr === 2)
await e.call('setRate', 1)

// skip
await e.call('seek', 100); await sleep(500)
const a = (await e.state()).t
await e.call('forward'); await sleep(300)
const b = (await e.state()).t
await e.call('rewind'); await sleep(300)
const c = (await e.state()).t
check('forward skips +30 s', Math.abs(b - a - 30) < 1.5, `${a.toFixed(1)} → ${b.toFixed(1)}`)
check('rewind skips -15 s', Math.abs(b - c - 15) < 1.5, `${b.toFixed(1)} → ${c.toFixed(1)}`)
await e.call('seek', 3); await e.call('rewind'); await sleep(200)
check('rewind near the start stops at 0', (await e.state()).t < 1)

// sleep timer while playing
await e.call('startSleepTimer', 0.05) // 3 s
check('timer is set', (await e.state()).sleep?.mode === 'time')
await sleep(1500)
check('still playing before the time is up', (await e.state()).playing)
s = await until(async () => { const x = await e.state(); return x.paused && x })
check('paused when time is up (while playing)', !!s && (await e.state()).sleep === null)

// sleep timer while paused
await e.call('toggle', true); await until(async () => (await e.state()).playing)
await e.call('toggle'); await until(async () => (await e.state()).paused)
await e.call('startSleepTimer', 0.05)
await sleep(3800)
s = await e.state()
check('timer expiring while paused: clears itself, stays paused, no sound', s.paused && s.sleep === null && !s.playing)
await e.call('toggle', true)
s = await until(async () => { const x = await e.state(); return x.playing && x })
check('playback can resume after the timer expired', !!s)

// cancel
await e.call('startSleepTimer', 0.05); await e.call('cancelSleepTimer'); await sleep(3500)
check('a cancelled timer never pauses', (await e.state()).playing)

// end-of-track
await e.play([ep('ep1'), ep('ep2')])
await until(async () => (await e.state()).playing)
await e.call('sleepAtEndOfTrack')
await e.call('seek', 296)
s = await until(async () => { const x = await e.state(); return x.index === 1 && x.paused && x }, 12000)
check('end-of-episode: stops, next episode loaded but paused', !!s, JSON.stringify(s))
check('end-of-episode timer is cleared', (await e.state()).sleep === null)
await e.call('toggle', true)
s = await until(async () => { const x = await e.state(); return x.playing && x.index === 1 && x })
check('pressing play then plays the NEXT episode', !!s)

// progress and reload
await e.call('seek', 42); await sleep(1500)
await e.call('toggle'); await until(async () => (await e.state()).paused)
const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('chrupipe-episode-progress') ?? '{}'))
check('progress saved for ep2 only (ep1 finished)', saved.ep2?.position > 40 && saved.ep2?.position < 46, JSON.stringify(saved))
await page.reload({ waitUntil: 'networkidle' })
const s2 = await e.state()
check('after reload: queue restored paused at the saved spot', s2.index === 1 && s2.playing === false, JSON.stringify(s2))
await e.call('toggle', true)
s = await until(async () => { const x = await e.state(); return x.playing && x.t > 40 && x })
check('after reload, play resumes at ~42 s', !!s && s.t < 50, `t=${s?.t}`)
// another episode keeps its own progress
await e.call('jumpTo', 0)
s = await until(async () => { const x = await e.state(); return x.index === 0 && x.playing && x })
check('a finished episode restarts from the beginning', !!s && s.t < 5, `t=${s?.t}`)
await e.call('jumpTo', 1)
s = await until(async () => { const x = await e.state(); return x.index === 1 && x.playing && x.t > 30 && x })
check('and ep2 resumes where it was left', !!s && s.t > 40 && s.t < 60, `t=${s?.t}`)

check('no page errors', errors.length === 0, errors.join(' | '))
await ctx.close(); await browser.close()
console.log(failed() ? `${failed()} FAILED` : 'ALL PASSED')
process.exit(failed() ? 1 : 0)
