// M2(b) smoke: streaming a 2 hour episode (57.6 MB), seeking, dropped connections, offline, no-range server
import { launch, open, engine, ep, until, sleep, check, failed, ctl, serverLog, clearLog } from './harness.mjs'

const HOUR2 = ep('long', 'podcast', 7200)
const BPS = 8000
const reset = () => ctl({ norange: false, dropAfterBytes: 0, bytesPerSecond: 0, offline: false })
/** Playing for real: the clock moves by at least `sec` seconds within `ms` (a seek sets the time at once, which proves nothing) */
async function advancing(from, sec = 3, ms = 40000) {
  return until(async () => { const x = await e.state(); return x.playing && !x.paused && x.error === null && x.t >= from + sec && x.t < from + sec + 60 && x }, ms)
}
const heapMB = page => page.evaluate(() => Math.round(performance.memory.usedJSHeapSize / 1e6))

await reset()
const browser = await launch()
let { page, ctx, errors } = await open(browser)
let e = engine(page)

// 1. plain streaming
await clearLog()
const heap0 = await heapMB(page)
await e.play([HOUR2])
let s = await until(async () => { const x = await e.state(); return x.playing && x.t > 3 && x })
check('2 h episode starts', !!s, s && `t=${s.t.toFixed(1)}`)
check('plays from the server link, not a memory blob', !!s && !s.src.startsWith('blob:'), s?.src)
await sleep(3000)
let log = await serverLog()
const sentMB = log.reduce((n, r) => n + r.sent, 0) / 1e6
const pieces = log.filter(r => r.range && /bytes=\d+-\d+$/.test(r.range) && Number(r.range.split('-')[1]) - Number(r.range.split('=')[1].split('-')[0]) === 1048575)
check('no 1 MB download-in-pieces requests (the music path)', pieces.length === 0, `${log.length} requests`)
console.log(`INFO  after ${log.length} requests the server sent ${sentMB.toFixed(1)} MB of 57.6 MB; ranges seen: ${log.map(r => r.range).slice(0, 4).join(' | ')}`)
const heap1 = await heapMB(page)
check('JS heap did not grow by anything like the file size', heap1 - heap0 < 25, `${heap0} → ${heap1} MB`)
check('server supports ranges (probe)', (await e.state()).streamRanges === true)

// 2. seek far into the unbuffered part
await clearLog()
await e.call('seek', 5400)
s = await advancing(5400)
check('seek to 1:30:00 plays on from there', !!s, s && `t=${s.t.toFixed(1)}`)
log = await serverLog()
const target = 5400 * BPS + 44
check('the browser asked the server for that byte range', log.some(r => r.range && Math.abs(Number(/bytes=(\d+)/.exec(r.range)[1]) - target) < 400_000), log.map(r => r.range).join(' | '))
await e.call('seek', 20)
s = await advancing(20)
check('and back near the start', !!s)

// 3. connection dropped mid-stream (server kills the socket after 20 KB = 2.5 s of audio)
await clearLog()
await ctl({ dropAfterBytes: 20_000 })
await e.call('seek', 3000)
const pos0 = 3000
s = await advancing(pos0, 10, 60000)
check('a dropped connection is recovered; playback goes on past it', !!s, s && `t=${s.t.toFixed(1)} error=${s.error}`)
check('no error shown, did not skip', s?.error === null && s?.index === 0)
log = await serverLog()
console.log(`INFO  requests after the drop: ${log.length} (${log.map(r => `${r.range ?? 'full'}:${(r.sent / 1e3) | 0}K`).slice(0, 6).join(' ')})`)

// 4. server unreachable for a while, then back
await clearLog()
await e.call('seek', 6500); await advancing(6500)
await e.call('toggle'); await sleep(300)
await ctl({ offline: true })
await e.call('seek', 2000) // nowhere near anything buffered: needs the network
await e.call('toggle', true)
await sleep(8000)
s = await e.state()
console.log(`INFO  while offline (8 s): t=${s.t?.toFixed(1)} playing=${s.playing} loading=${s.loading} error=${s.error}`)
check('while the server is down it does not advance or fail', s.error === null && s.t < 2003, `t=${s.t?.toFixed(1)}`)
await ctl({ offline: false })
s = await advancing(2000, 5, 90000)
check('after the server comes back, playback resumes at the same place', !!s, s && `t=${s.t.toFixed(1)}`)

// 5. a server that ignores ranges
await reset()
await e.call('clearQueue')
await clearLog()
await ctl({ norange: true })
await e.play([ep('ep1', 'podcast', 300)])
s = await until(async () => { const x = await e.state(); return x.playing && x.t > 2 && x.streamRanges === false && x })
check('no-range server: playback works and the engine knows it cannot seek', !!s, s && `streamRanges=${s.streamRanges}`)
await e.call('seek', 200); await sleep(2500)
s = await e.state()
console.log(`INFO  no-range server, seek to 200 s: browser is at t=${s.t?.toFixed(1)} playing=${s.playing} error=${s.error}`)
await reset()

// 6. music is unchanged: downloaded in 1 MB pieces into memory
await e.call('clearQueue')
await clearLog()
await e.play([ep('song', 'music', 200)])
s = await until(async () => { const x = await e.state(); return x.src?.startsWith('blob:') && x.playing && x.t > 1 && x })
check('music still plays from memory (blob:)', !!s)
log = await serverLog()
check('music still downloads in 1 MB pieces', log.some(r => r.range === 'bytes=0-1048575'), log.map(r => r.range).join(' | '))
check('music: streamRanges unused', (await e.state()).streamRanges === null)
await e.call('seek', 120); await sleep(1500)
check('music seek works', (await e.state()).t > 120.5 && (await e.state()).t < 125)

// 7. page reload mid-episode resumes the streamed episode
await e.call('clearQueue')
await e.play([HOUR2]); await until(async () => (await e.state()).t > 2)
await e.call('seek', 4000); await until(async () => (await e.state()).t >= 4000); await sleep(1500)
await e.call('toggle'); await page.reload({ waitUntil: 'networkidle' })
await e.call('toggle', true)
s = await until(async () => { const x = await e.state(); return x.playing && x.t > 3990 && x }, 20000)
check('reload then play: resumes the streamed episode at ~1:06:40', !!s && s.t < 4010, s && `t=${s.t.toFixed(1)}`)

check('no page errors', errors.length === 0, errors.join(' | '))
await ctx.close(); await browser.close()
console.log(failed() ? `${failed()} FAILED` : 'ALL PASSED')
process.exit(failed() ? 1 : 0)
