import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { summarize, statusText, record, MAX_SAMPLES, MIN_GAP_MS } from '../ets-probe.mjs'

const probe = join(import.meta.dirname, '..', 'ets-probe.mjs')
const NOW = Date.parse('2026-12-21T12:00:00Z')

test('only rate-limit numbers and the version are kept; everything else is dropped', () => {
  const s = summarize({ version: '2.1.351', cwd: 'C:/secret', transcript_path: 'x', cost: { total_cost_usd: 9 }, rate_limits: { seven_day: { used_percentage: 42.5, resets_at: 1797000000, extra: 'x' } }, prompt: 'hi' }, NOW)
  assert.deepEqual(Object.keys(s).sort(), ['five_hour', 'rate_limits_present', 'seven_day', 'ts', 'version'])
  assert.deepEqual(s.seven_day, { used_percentage: 42.5, resets_at: 1797000000 })
  assert.equal(JSON.stringify(s).includes('secret'), false)
  assert.equal(summarize({ version: 'v'.repeat(500) }).version.length, 32)
})

test('missing, malformed and hostile input degrade to "no rate_limits"', () => {
  for (const i of [null, undefined, 'x', 5, [], {}, { rate_limits: 'x' }, { rate_limits: { seven_day: { used_percentage: 'NaN' } } }]) {
    const s = summarize(i, NOW)
    assert.doesNotThrow(() => statusText(s))
  }
  assert.match(statusText(summarize({}, NOW)), /ETS conservation/)
  assert.equal(summarize({ rate_limits: { seven_day: { used_percentage: 'NaN' } } }, NOW).seven_day.used_percentage, null)
})

test('record: rate limit, rolling cap, no expiry, corrupt tail', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'probe-')), 'sub', 'p.jsonl')
  const s = summarize({ version: '1' }, NOW)
  assert.equal(record(file, s, NOW), true)
  assert.equal(record(file, s, NOW + 1000), false, 'too soon')
  assert.equal(record(file, s, NOW + MIN_GAP_MS + 1), true)
  assert.equal(record(file, s, Date.parse('2030-01-01T00:00:00Z')), true, 'no expiry')
  writeFileSync(file, readFileSync(file, 'utf8') + 'garbage-without-newline-json')
  assert.equal(record(file, s, NOW + 5 * MIN_GAP_MS), true, 'a corrupt tail does not stop recording')
  writeFileSync(file, '{"ts":"2026-01-01T00:00:00Z"}\n'.repeat(MAX_SAMPLES))
  const far = Date.parse('2031-01-01T00:00:00Z')
  assert.equal(record(file, summarize({ version: '1' }, far), far), true, 'at the cap the log rolls')
  const rolled = readFileSync(file, 'utf8').split('\n').filter(Boolean)
  assert.equal(rolled.length, MAX_SAMPLES)
  assert.equal(JSON.parse(rolled.at(-1)).ts, new Date(far).toISOString(), 'newest line kept')
})

test('record: settings are 1000 samples, 240 s gap', () => {
  assert.equal(MAX_SAMPLES, 1000)
  assert.equal(MIN_GAP_MS, 240_000)
  const file = join(mkdtempSync(join(tmpdir(), 'probe-')), 'p.jsonl')
  const s = summarize({ version: '1' }, NOW)
  assert.equal(record(file, s, NOW), true)
  assert.equal(record(file, s, NOW + 239_000), false, 'under 240 s')
  assert.equal(record(file, s, NOW + 240_000), true, 'exactly 240 s')
  writeFileSync(file, '{"ts":"2026-01-01T00:00:00Z"}\n'.repeat(999))
  assert.equal(record(file, s, NOW + 10 * MIN_GAP_MS), true, 'sample 1000 is written')
  assert.equal(record(file, s, NOW + 20 * MIN_GAP_MS), true, 'sample 1001 rolls the oldest out')
  assert.equal(readFileSync(file, 'utf8').split('\n').filter(Boolean).length, 1000)
})

test('CLI: exits 0 on garbage, honours --log, writes nothing else, no network modules', () => {
  const dir = mkdtempSync(join(tmpdir(), 'probe-cli-'))
  const log = join(dir, 'out.jsonl')
  const run = (input, ...a) => spawnSync(process.execPath, [probe, ...a], { input, encoding: 'utf8' })
  const r = run('not json', '--log', log)
  assert.equal(r.status, 0); assert.match(r.stdout, /ETS conservation/)
  assert.equal(run('', '--log', join(dir, 'x', 'y.jsonl')).status, 0)
  assert.equal(run('{"version":"2.1.351","rate_limits":{"seven_day":{"used_percentage":1,"resets_at":1}}}', '--log', log).status, 0)
  assert.ok(existsSync(log))
  assert.equal(r.stderr, '')
  const src = readFileSync(probe, 'utf8')
  assert.doesNotMatch(src, /child_process|node:net|node:http|fetch\(|process\.env/)
})

test('status text carries the mode', () => {
  const s = summarize({ rate_limits: { five_hour: { used_percentage: 26, resets_at: 1 }, seven_day: { used_percentage: 77, resets_at: Math.floor(NOW / 1000) + 3 * 86400 } } }, NOW)
  assert.equal(statusText(s, NOW), 'ETS tight · 5h 26% 7d 77%')
})
