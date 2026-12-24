#!/usr/bin/env node
// ETS status-line probe (issue #3), permanent. Enabled by the owner's local statusLine setting.
// Reads the documented status-line JSON on stdin, records ONLY rate-limit presence/values and the Claude
// Code version to logs/ets-probe.jsonl (git-ignored), prints one short status line, always exits 0.
// No prompts, paths, transcript or session content is recorded. Rolling log: keeps the newest MAX_SAMPLES lines.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { evaluate } from './lib/ets.mjs'
import { encodeBody, publish, shouldPublish } from './lib/ets-publish.mjs'

function loadConfig() {
  try { return JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '.claude', 'ets.json'), 'utf8')) } catch { return {} }
}

export const MAX_SAMPLES = 1000
export const MIN_GAP_MS = 240_000 // at most one sample per 4 minutes (status line refreshes every 5)

export function summarize(input, now = Date.now()) {
  const rl = input && typeof input === 'object' ? input.rate_limits : undefined
  const win = (w) => {
    if (!w || typeof w !== 'object') return null
    const used = Number(w.used_percentage)
    const resets = Number(w.resets_at)
    return {
      used_percentage: Number.isFinite(used) ? used : null,
      resets_at: Number.isFinite(resets) ? resets : null,
    }
  }
  return {
    ts: new Date(now).toISOString(),
    version: typeof input?.version === 'string' ? input.version.slice(0, 32) : null,
    rate_limits_present: !!rl && typeof rl === 'object',
    five_hour: win(rl?.five_hour),
    seven_day: win(rl?.seven_day),
  }
}

export function statusText(s, now = Date.now()) {
  if (!s.rate_limits_present) return 'ETS conservation · no rate_limits'
  const f = s.five_hour?.used_percentage
  const d = s.seven_day?.used_percentage
  const mode = evaluate(s, loadConfig(), now).mode
  return `ETS ${mode} · 5h ${f ?? '?'}% 7d ${d ?? '?'}%`
}

/** Append one sample unless too recent; past MAX_SAMPLES the oldest lines are dropped. Never throws. Returns true when written. */
export function record(file, s, now = Date.now()) {
  try {
    mkdirSync(dirname(file), { recursive: true })
    const lines = existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : []
    let last = 0
    try { last = Date.parse(JSON.parse(lines.at(-1)).ts) || 0 } catch { /* corrupt or empty tail: treat as no previous sample */ }
    if (now - last < MIN_GAP_MS) return false
    if (lines.length >= MAX_SAMPLES) writeFileSync(file, lines.slice(lines.length - MAX_SAMPLES + 1).join('\n') + '\n')
    appendFileSync(file, JSON.stringify(s) + '\n')
    return true
  } catch { return false }
}

/** After a written sample: edit the shared comment on a mode change or heartbeat. Returns true when published. Never throws. */
export function maybePublish(file, s, config, now = Date.now(), run) {
  try {
    if (!config.publish_comment_id || !s.rate_limits_present) return false
    const mode = evaluate(s, config, now).mode
    const stateFile = file + '.published.json'
    let prev = null
    try { prev = JSON.parse(readFileSync(stateFile, 'utf8')) } catch { /* first run */ }
    if (!shouldPublish(prev, mode, now, config.heartbeat_hours)) return false
    if (!publish(config, encodeBody(s, mode), run)) return false
    writeFileSync(stateFile, JSON.stringify({ mode, ts: new Date(now).toISOString() }) + '\n')
    return true
  } catch { return false }
}

function main() {
  let raw = ''
  try { raw = readFileSync(0, 'utf8') } catch { /* no stdin */ }
  let input = null
  try { input = JSON.parse(raw) } catch { /* malformed: record as absent */ }
  const s = summarize(input)
  // Default log is repo-local (git-ignored). The installed copy passes --log to keep data outside any repository.
  const li = process.argv.indexOf('--log')
  const file = li >= 0 && process.argv[li + 1] ? process.argv[li + 1] : join(dirname(fileURLToPath(import.meta.url)), '..', 'logs', 'ets-probe.jsonl')
  if (record(file, s)) maybePublish(file, s, loadConfig())
  process.stdout.write(statusText(s))
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main()
