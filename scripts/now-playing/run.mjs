// Reads the browser's own Play/Pause state while the app plays, in WebKitGTK (#279). See README.md.
//   node scripts/now-playing/run.mjs [--dist frontend/dist] [--runs 5] [scenario ...]
// Prints PASS or FAIL per step. NOT RUN (exit 2) when something it needs is missing.
import { execFile, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { judge } from './judge.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const args = process.argv.slice(2)
const option = (name, fallback) => {
  const i = args.indexOf(name)
  return i < 0 ? fallback : args.splice(i, 2)[1]
}
const dist = path.resolve(option('--dist', path.join(here, '../../frontend/dist')))
const lockRuns = Number(option('--runs', 5))
const out = path.resolve(option('--out', path.join(here, '../../logs/now-playing')))

const works = (command, commandArgs) => {
  try { execFileSync(command, commandArgs, { stdio: 'ignore' }); return true } catch { return false }
}
const notRun = why => { console.log(`NOT RUN now-playing: ${why}`); process.exit(2) }
const python = ['/usr/bin/python3', '/usr/bin/python3.12'].find(p => works(p, ['-c',
  "import gi; gi.require_version('Gtk','3.0'); gi.require_version('WebKit2','4.1'); from gi.repository import WebKit2"]))
if (!python) notRun('WebKitGTK with its Python bindings is missing (see README.md)')
for (const tool of ['xvfb-run', 'dbus-run-session', 'ffmpeg']) if (!works('which', [tool])) notRun(`${tool} is missing`)
if (!fs.existsSync(path.join(dist, 'index.html'))) notRun(`no built frontend at ${dist} (run "pnpm build" in frontend/)`)

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'now-playing-'))
const media = path.join(work, 'media')
fs.mkdirSync(media)
const ffmpeg = a => execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...a])
const tone = ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=90']
ffmpeg([...tone, '-c:a', 'libopus', path.join(media, 'a90.webm')])
ffmpeg(['-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=25:duration=90', ...tone,
  '-c:v', 'libvpx', '-b:v', '200k', '-deadline', 'realtime', '-cpu-used', '8', '-c:a', 'libopus', path.join(media, 'v90.webm')])
ffmpeg(['-f', 'lavfi', '-i', 'color=c=red:size=64x64', '-frames:v', '1', path.join(media, 'cov.png')])

// The built app, with the recorder put in front of it and no service worker
function site(noHold) {
  const dir = path.join(work, noHold ? 'site-nohold' : 'site-hold')
  if (fs.existsSync(dir)) return dir
  fs.cpSync(dist, dir, { recursive: true })
  fs.rmSync(path.join(dir, 'sw.js'), { force: true })
  const index = path.join(dir, 'index.html')
  const recorder = `window.__noHold=${noHold};` + fs.readFileSync(path.join(here, 'record.js'), 'utf8')
  fs.writeFileSync(index, fs.readFileSync(index, 'utf8').replace('<head>', () => `<head><script>${recorder}</script>`))
  return dir
}

const all = fs.readdirSync(path.join(here, 'scenarios')).map(f => f.replace(/\.json$/, ''))
const wanted = args.length ? args : all
// Whether the phone's own pause makes a later pause() do nothing is not known, so the locks run both ways.
// The lock on a song is random on 2.82.6, so it runs several times.
const jobs = wanted.flatMap(name => {
  const steps = JSON.parse(fs.readFileSync(path.join(here, 'scenarios', `${name}.json`), 'utf8')).steps
  const locks = steps.some(s => s.js?.includes('__lock'))
  const ways = locks ? [false, true] : [false]
  const runs = name === 'locked-song' ? lockRuns : 1
  return ways.flatMap(noHold => Array.from({ length: runs }, (_, i) =>
    ({ name, steps, noHold, tag: `${name}${noHold ? '-nohold' : ''}${runs > 1 ? `-${i + 1}` : ''}` })))
})

fs.mkdirSync(out, { recursive: true })
let port = 5300 + (process.pid % 500)
function play(job) {
  const prefix = path.join(out, job.tag)
  for (const ext of ['.trace', '.mpris']) fs.rmSync(prefix + ext, { force: true })
  const env = {
    ...process.env, WEBKIT_DISABLE_COMPOSITING_MODE: '1', LIBGL_ALWAYS_SOFTWARE: '1', NO_AT_BRIDGE: '1',
    no_proxy: '127.0.0.1', XDG_RUNTIME_DIR: fs.mkdtempSync(path.join(work, 'run-')),
  }
  const command = ['--', 'xvfb-run', '-a', python, path.join(here, 'drive.py'),
    site(job.noHold), String(port++), path.join(here, 'scenarios', `${job.name}.json`), prefix, media]
  return new Promise(done => execFile('dbus-run-session', command, { env, timeout: 150_000 }, () => done()))
}

const queue = [...jobs]
const parallel = Math.max(1, Math.min(6, Math.floor(os.cpus().length / 2)))
await Promise.all(Array.from({ length: parallel }, async () => {
  for (let job = queue.shift(); job; job = queue.shift()) await play(job)
}))

let failed = 0
for (const job of jobs) {
  const prefix = path.join(out, job.tag)
  if (!fs.existsSync(`${prefix}.trace`)) { console.log(`FAIL ${job.tag}: the run did not finish`); failed++; continue }
  for (const step of judge(job.steps, prefix)) {
    if (step.problems.length) failed++
    console.log(`${step.problems.length ? 'FAIL' : 'PASS'} ${job.tag}: ${step.name}${step.problems.length ? ` (${step.problems.join('; ')})` : ''}`)
  }
}
fs.rmSync(work, { recursive: true, force: true })
console.log(failed ? `FAIL now-playing: ${failed} steps. Traces in ${out}` : `PASS now-playing: ${jobs.length} runs`)
process.exit(failed ? 1 : 0)
