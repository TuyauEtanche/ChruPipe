import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { decodeBody, encodeBody, fetchRemote, publish, shouldPublish } from '../lib/ets-publish.mjs'
import { maybePublish } from '../ets-probe.mjs'
import { status } from '../ets.mjs'

const NOW = Date.parse('2026-12-21T12:00:00Z')
const S = NOW / 1000
const sample = (d, ageMin = 1) => ({
  ts: new Date(NOW - ageMin * 60000).toISOString(), rate_limits_present: true,
  seven_day: { used_percentage: d, resets_at: S + 0.1 * 86400 }, five_hour: { used_percentage: 5, resets_at: S + 3600 },
})
const CFG = { tight_pct: 70, pace_margin: 10, critical_pct: 85, stale_minutes: 15, publish_comment_id: 1 }

test('body round-trips and carries no extra fields', () => {
  const o = decodeBody(encodeBody(sample(77), 'tight'))
  assert.equal(o.mode, 'tight'); assert.equal(o.seven_day.used_percentage, 77)
  assert.deepEqual(Object.keys(o).sort(), ['five_hour', 'mode', 'rate_limits_present', 'seven_day', 'ts'])
  assert.equal(decodeBody('hello'), null); assert.equal(decodeBody('<!-- ets-state:{bad} -->'), null)
})

test('shouldPublish: change, heartbeat, unchanged', () => {
  const prev = { mode: 'tight', ts: new Date(NOW - 3600_000).toISOString() }
  assert.equal(shouldPublish(null, 'tight', NOW), true)
  assert.equal(shouldPublish(prev, 'critical', NOW), true)
  assert.equal(shouldPublish(prev, 'tight', NOW), false)
  assert.equal(shouldPublish({ ...prev, ts: new Date(NOW - 13 * 3600_000).toISOString() }, 'tight', NOW), true)
})

test('publish and fetch degrade to false/null; disabled without a comment id', () => {
  const boom = () => { throw new Error('no gh') }
  assert.equal(publish(CFG, 'x', boom), false); assert.equal(fetchRemote(CFG, boom), null)
  assert.equal(publish({}, 'x', () => ({ status: 0 })), false); assert.equal(fetchRemote({}, () => ({ status: 0, stdout: '' })), null)
  assert.equal(publish(CFG, 'x', () => ({ status: 1 })), false)
  assert.equal(fetchRemote(CFG, () => ({ status: 0, stdout: encodeBody(sample(50), 'conservation') })).seven_day.used_percentage, 50)
})

test('maybePublish: only on change; failure does not record state', () => {
  const log = join(mkdtempSync(join(tmpdir(), 'ets-')), 'p.jsonl')
  let calls = 0
  const ok = () => { calls++; return { status: 0 } }
  assert.equal(maybePublish(log, sample(77), CFG, NOW, () => ({ status: 1 })), false)
  assert.equal(existsSync(log + '.published.json'), false)
  assert.equal(maybePublish(log, sample(77), CFG, NOW, ok), true)
  assert.equal(maybePublish(log, sample(78), CFG, NOW + 300_000, ok), false)
  assert.equal(maybePublish(log, sample(90), CFG, NOW + 600_000, ok), true)
  assert.equal(calls, 2)
  assert.equal(maybePublish(log, { rate_limits_present: false }, CFG, NOW, ok), false)
})

test('status without a local log reads the published state; stale and missing stay safe', () => {
  const none = join(mkdtempSync(join(tmpdir(), 'ets-')), 'none.jsonl')
  const r = status(['--log', none], NOW, {}, () => sample(77, 120))
  assert.match(r, /^ETS: tight .*via GitHub/); assert.doesNotMatch(r, /stale/)
  assert.match(status(['--log', none], NOW, {}, () => sample(77, 40 * 60)), /stale/)
  assert.match(status(['--log', none], NOW, {}, () => null), /conservation \(unknown: no probe log\)/)
  assert.match(status(['--log', none], NOW, {}, () => { throw new Error('x') }) , /^ETS: conservation/)
})
