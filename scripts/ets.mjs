#!/usr/bin/env node
// ETS CLI (issue #3): `status [--hook]`, `floor tight|critical|off`. Never throws; always exits 0.
// Log: --log <path>, else env ETS_LOG, else ~/.claude/ets/ets-probe.jsonl. Only the tail of the log is read.
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { fetchRemote, PUBLISH_DEFAULTS } from './lib/ets-publish.mjs'
import { ALWAYS, DEFAULTS, RULES, applyFloor, evaluate, formatStatus } from './lib/ets.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const readJson = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')) } catch { return null } }

/** Last valid JSON line within the final 64 KB of the log, or null. */
export function lastSample(file) {
  let fd
  try {
    if (!existsSync(file)) return null
    fd = openSync(file, 'r')
    const size = fstatSync(fd).size
    const len = Math.min(size, 65536)
    const buf = Buffer.alloc(len)
    readSync(fd, buf, 0, len, size - len)
    const lines = buf.toString('utf8').split('\n').filter(Boolean)
    for (let i = lines.length - 1; i >= 0; i--) {
      try { const o = JSON.parse(lines[i]); if (o && typeof o === 'object') return o } catch { /* corrupt: try the previous line */ }
    }
  } catch { /* fall through */ } finally { if (fd !== undefined) try { closeSync(fd) } catch { /* ignore */ } }
  return null
}

export function logPath(args, env = process.env) {
  const i = args.indexOf('--log')
  if (i >= 0 && args[i + 1]) return args[i + 1]
  return env.ETS_LOG || join(homedir(), '.claude', 'ets', 'ets-probe.jsonl')
}

export function status(args, now = Date.now(), env = process.env, remote = fetchRemote) {
  const config = { ...DEFAULTS, ...(readJson(join(root, '.claude', 'ets.json')) || {}) }
  const file = logPath(args, env)
  const sample = lastSample(file)
  let r
  let fromRemote = false
  if (sample) r = evaluate(sample, config, now)
  else {
    // No local log (cloud thread): use the PC's published state. Older than remote_stale_hours counts as stale.
    let rs = null
    try { rs = remote(config) } catch { /* gh missing or failing: fall back */ }
    const hours = config.remote_stale_hours ?? PUBLISH_DEFAULTS.remote_stale_hours
    r = rs ? evaluate(rs, { ...config, stale_minutes: hours * 60 }, now) : { ...evaluate(null, config, now), reason: 'no probe log' }
    fromRemote = !!rs
  }
  const floor = readJson(join(root, '.claude', 'ets.local.json'))?.floor
  r = applyFloor(r, floor)
  const lines = [formatStatus(r) + (fromRemote ? ' [from the PC, via GitHub]' : '')]
  if (r.reason.startsWith('manual floor')) lines[0] += ` [${r.reason}]`
  if (args.includes('--hook')) lines.push(...RULES[r.mode], ALWAYS)
  return lines.join('\n')
}

function main() {
  const [cmd, arg] = process.argv.slice(2)
  try {
    if (cmd === 'floor') {
      const f = join(root, '.claude', 'ets.local.json')
      if (arg === 'off') { rmSync(f, { force: true }); console.log('ETS floor: off') }
      else if (arg === 'tight' || arg === 'critical') { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, JSON.stringify({ floor: arg }) + '\n'); console.log(`ETS floor: ${arg}`) }
      else console.log('usage: ets.mjs floor tight|critical|off')
    } else if (cmd === 'status' || cmd === undefined) {
      console.log(status(process.argv.slice(3)))
    } else console.log('usage: ets.mjs status [--hook] [--log <path>] | floor tight|critical|off')
  } catch {
    console.log('ETS: conservation (unknown)')
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main()
