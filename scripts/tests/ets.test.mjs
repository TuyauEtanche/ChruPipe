import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { applyFloor, evaluate, formatStatus } from '../lib/ets.mjs'
import { lastSample, status } from '../ets.mjs'

const NOW = Date.parse('2026-12-21T12:00:00Z')
const S = NOW / 1000
const C = { tight_pct: 70, pace_margin: 10, critical_pct: 85, stale_minutes: 15 }
// Week resets in `left` days: elapsed share = 1 - left/7. Default 0.1 keeps the pace rule out of the way.
const sample = (d, f = 10, left = 0.1, ageMin = 1) => ({
  ts: new Date(NOW - ageMin * 60000).toISOString(), rate_limits_present: true,
  seven_day: d === null ? null : { used_percentage: d, resets_at: S + left * 86400 },
  five_hour: f === null ? null : { used_percentage: f, resets_at: S + 3600 },
})
const mode = (s) => evaluate(s, C, NOW).mode

test('every unknown case is conservation / unknown', () => {
  for (const s of [null, undefined, 'x', 5, {}, { rate_limits_present: false }, sample(null, null), { rate_limits_present: true }]) {
    const r = evaluate(s, C, NOW)
    assert.equal(r.mode, 'conservation'); assert.equal(r.reason, 'unknown')
  }
})

test('5h null with 7d present: 5h is 0, not unknown', () => {
  const r = evaluate(sample(50, null), C, NOW)
  assert.equal(r.fiveHour, 0); assert.notEqual(r.reason, 'unknown')
})

test('a window past resets_at is treated as absent', () => {
  const s = sample(95); s.seven_day.resets_at = S - 1
  s.five_hour.resets_at = S - 1
  assert.equal(evaluate(s, C, NOW).reason, 'unknown', 'both windows expired')
  const s2 = sample(95, 10); s2.seven_day.resets_at = S - 1
  const r2 = evaluate(s2, C, NOW)
  assert.equal(r2.sevenDay, null); assert.equal(r2.mode, 'conservation')
})

test('threshold edges: 69/70, 84/85, pace margin', () => {
  assert.equal(mode(sample(69, 0)), 'conservation')
  assert.equal(mode(sample(70, 0)), 'tight')
  assert.equal(mode(sample(84, 0)), 'tight')
  assert.equal(mode(sample(85, 0)), 'critical')
  // 3.5 days left = 50% elapsed: 59 is below pace+10, 60 is at it.
  assert.equal(mode(sample(59, 0, 3.5)), 'conservation')
  assert.equal(mode(sample(60, 0, 3.5)), 'tight')
})

test('stale is flagged, never relaxes, and still raises the mode', () => {
  const r = evaluate(sample(77, 5, 2, 90), C, NOW)
  assert.equal(r.stale, true); assert.equal(r.mode, 'tight')
  assert.match(formatStatus(r), /stale: real usage may be higher/)
  assert.equal(evaluate(sample(10, 5, 0.1, 90), C, NOW).mode, 'conservation')
  assert.equal(evaluate(sample(77, 5, 2, 5), C, NOW).stale, false)
})

test('floor is stricter-only', () => {
  const crit = evaluate(sample(90), C, NOW)
  assert.equal(applyFloor(crit, 'tight').mode, 'critical')
  const low = evaluate(sample(10), C, NOW)
  assert.equal(applyFloor(low, 'critical').mode, 'critical')
  assert.equal(applyFloor(low, 'tight').mode, 'tight')
  assert.equal(applyFloor(low, 'bogus').mode, 'conservation')
})

test('status line format', () => {
  assert.equal(formatStatus(evaluate(sample(77, 26, 2.38, 4), C, NOW)), 'ETS: tight (7d 77%, pace 66%, 5h 26%, sample 4 min old)')
})

test('log: missing log, corrupt last line falls back to the previous valid one', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ets-'))
  assert.equal(lastSample(join(dir, 'none.jsonl')), null)
  assert.match(status(['--log', join(dir, 'none.jsonl')], NOW, {}, () => null), /conservation \(unknown: no probe log\)/)
  const f = join(dir, 'p.jsonl')
  writeFileSync(f, JSON.stringify(sample(50)) + '\n{"broken\n')
  assert.equal(lastSample(f).seven_day.used_percentage, 50)
  assert.match(status(['--log', f], NOW, {}), /^ETS: /)
  assert.match(status(['--log', f, '--hook'], NOW, {}), /never skipped/)
})
