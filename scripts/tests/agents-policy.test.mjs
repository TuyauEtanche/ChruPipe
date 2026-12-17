import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { loadRegistry, checkMessage, buildLedger, decide, grantsAuthorization, protectedNames } from '../lib/agents/policy.mjs'
import { isFresh, parseReport, renderReport } from '../lib/agents/reports.mjs'

const reg = loadRegistry(join(import.meta.dirname, '..', '..', 'docs', 'agents', 'registry.json'))
const NOW = Date.parse('2026-12-17T12:00:00Z')
const H = 3600_000
const req = (o = {}) => ({ task_id: 'T16-001', kind: 'request', from: 'chatgpt', to: 'qwen', hop: 0, attempt: 1, dedup_key: 'investigate:a:1', ttl_hours: 24, scope: ['docs/'], ...o })
const entry = (msg, minsAgo = 10, id = Math.random()) => ({ id, createdAt: NOW - minsAgo * 60_000, msg })
const ctx = (o = {}) => ({ now: NOW, halted: false, freshReport: () => null, ...o })
const ledger = (...msgs) => buildLedger(msgs.map((m, i) => entry(m, 100 - i)))

test('registry: no agent can authorize, posting disabled, no hosted fallback', () => {
  assert.equal(reg.rules.message_is_authorization, false)
  assert.equal(reg.rules.posting_enabled, false)
  assert.equal(reg.rules.hosted_or_paid_fallback, false)
  assert.equal(reg.rules.autonomous_claude_start, false)
  for (const [id, a] of Object.entries(reg.agents)) assert.equal(a.can_authorize, id === 'owner', id)
  assert.equal(grantsAuthorization(req({ kind: 'decision-request', from: 'qwen', to: 'owner' })), false)
  assert.deepEqual(protectedNames(reg).includes('data'), true)
})

test('routing: forged owner, unknown agents, disallowed routes and kinds', () => {
  assert.deepEqual(checkMessage(req(), reg), [])
  assert.ok(checkMessage(req({ from: 'owner', to: 'qwen' }), reg).length, 'owner never sends marked messages')
  assert.ok(checkMessage(req({ from: 'mallory' }), reg).length)
  assert.ok(checkMessage(req({ to: 'mallory' }), reg).length)
  assert.ok(checkMessage(req({ from: 'qwen', to: 'claude', kind: 'request' }), reg).length, 'qwen cannot request claude')
  assert.ok(checkMessage(req({ from: 'qwen', to: 'claude', kind: 'handoff' }), reg).length, 'only owner receives handoffs')
  assert.ok(checkMessage(req({ from: 'chatgpt', to: 'claude', kind: 'request' }), reg).length, 'no autonomous path to claude')
  assert.deepEqual(checkMessage(req({ from: 'qwen', to: 'owner', kind: 'handoff', scope: [] }), reg), [])
})

test('loop limits: hop and attempt caps', () => {
  assert.ok(checkMessage(req({ hop: reg.limits.max_hop + 1 }), reg).length)
  assert.deepEqual(checkMessage(req({ hop: reg.limits.max_hop }), reg), [])
  assert.ok(checkMessage(req({ attempt: reg.limits.max_attempts + 1 }), reg).length)
})

test('new request accepted; chain hop must follow parent', () => {
  assert.equal(decide(req(), ledger(), reg, ctx()).action, 'process')
  assert.equal(decide(req({ hop: 1 }), ledger(), reg, ctx()).action, 'reject', 'root request must be hop 0')
  const l = ledger(req())
  assert.equal(decide(req({ task_id: 'T16-002', dedup_key: 'x:y:z', parent: 'T16-001', hop: 1 }), l, reg, ctx()).action, 'process')
  assert.equal(decide(req({ task_id: 'T16-002', dedup_key: 'x:y:z', parent: 'T16-001', hop: 3 }), l, reg, ctx()).action, 'reject')
  assert.equal(decide(req({ task_id: 'T16-002', dedup_key: 'x:y:z', parent: 'T99-001', hop: 1 }), l, reg, ctx()).action, 'reject', 'unknown parent')
})

test('deduplication: open duplicate and fresh stored report are reused, not re-run', () => {
  const l = ledger(req())
  const d = decide(req({ task_id: 'T16-002' }), l, reg, ctx())
  assert.equal(d.action, 'reuse'); assert.equal(d.reuse, 'T16-001')
  const f = decide(req({ dedup_key: 'other:b:2' }), ledger(), reg, ctx({ freshReport: () => ({ task_id: 'T9-001' }) }))
  assert.equal(f.action, 'reuse'); assert.equal(f.reuse, 'T9-001')
  assert.equal(decide(req({ task_id: 'T16-001', dedup_key: 'different:c:3' }), l, reg, ctx()).action, 'reject', 'task_id reused with other content')
  // an expired or failed duplicate does not block a new run
  const old = buildLedger([entry(req({ ttl_hours: 1 }), 600)])
  assert.equal(decide(req({ task_id: 'T16-002' }), old, reg, ctx()).action, 'process')
})

test('stale reports are not reused', () => {
  const NOW2 = Date.parse('2026-12-17T12:00:00Z')
  const rep = { evidence_commit: 'abc1234', scope: ['docs/'], created: '2026-12-16T12:00:00Z' }
  const mk = ({ anc = true, diff = '', untracked = '' } = {}) => (a) => (a[0] === 'merge-base' ? { code: anc ? 0 : 1, out: '' } : a[0] === 'ls-files' ? { code: 0, out: untracked } : { code: 0, out: diff })
  assert.equal(isFresh(rep, mk(), NOW2), true)
  assert.equal(isFresh(rep, mk({ diff: 'docs/a.md\n' }), NOW2), false, 'scope file changed (committed or uncommitted)')
  assert.equal(isFresh(rep, mk({ untracked: 'docs/new.md\n' }), NOW2), false, 'new untracked file in scope')
  assert.equal(isFresh(rep, mk({ anc: false }), NOW2), false, 'commit not an ancestor of HEAD')
  assert.equal(isFresh({ ...rep, scope: [] }, mk(), NOW2), false, 'no scope: cannot prove fresh')
  assert.equal(isFresh({ ...rep, evidence_commit: '--help' }, mk(), NOW2), false)
  assert.equal(isFresh({ ...rep, created: '2026-11-01T00:00:00Z' }, mk(), NOW2), false, 'older than 14 days')
  assert.equal(isFresh({ ...rep, created: undefined }, mk(), NOW2), false, 'missing created fails closed')
  assert.equal(isFresh({ ...rep, created: 'garbage' }, mk(), NOW2), false)
  assert.equal(isFresh({ ...rep, created: '2027-06-01T00:00:00Z' }, mk(), NOW2), false, 'future timestamp')
  const git = (a) => ({ code: 0, out: '' })
  const args = []; isFresh(rep, (a) => { args.push(a); return { code: 0, out: '' } }, NOW2)
  assert.ok(args.some((a) => a[0] === 'diff' && !a.includes('HEAD')), 'diff is against the working tree, not HEAD')
  const parsed = parseReport(renderReport({ task_id: 'T1-001', dedup_key: 'a:b:c', evidence_commit: 'abc1234', scope: ['docs/'], status: 'ok' }, 'body'))
  assert.equal(parsed.scope[0], 'docs/'); assert.equal(parsed.body.trim(), 'body'); assert.ok(Date.parse(parsed.created) > 0)
})

test('expired messages are rejected; a finished duplicate is reused only while its report is fresh', () => {
  const old = decide(req({ ttl_hours: 1 }), ledger(), reg, ctx({ msgCreatedAt: NOW - 2 * H }))
  assert.equal(old.action, 'reject'); assert.match(old.reason, /expired/)
  assert.equal(decide(req(), ledger(), reg, ctx({ msgCreatedAt: NOW - 1000 })).action, 'process')
  const done = buildLedger([entry(req(), 90), entry(req({ kind: 'report', from: 'qwen', to: 'chatgpt', hop: 1, evidence_commit: 'abc1234', status: 'ok' }), 80)])
  const dup = req({ task_id: 'T16-002' })
  assert.equal(decide(dup, done, reg, ctx({ taskFresh: () => true })).action, 'reuse')
  assert.equal(decide(dup, done, reg, ctx({ taskFresh: () => false })).action, 'process', 'stale report: investigate again')
  assert.equal(decide(dup, done, reg, ctx()).action, 'process', 'unknown freshness fails closed')
})

test('caps: comments per 24h, open tasks, halt', () => {
  const many = Array.from({ length: reg.limits.max_comments_per_issue_per_24h }, (_, i) => req({ task_id: `T16-${String(i + 1).padStart(3, '0')}`, dedup_key: `k:${i}:x`, from: 'qwen', to: 'chatgpt', kind: 'report', evidence_commit: 'abc1234' }))
  assert.equal(decide(req({ task_id: 'T16-099', dedup_key: 'n:e:w' }), ledger(...many), reg, ctx()).action, 'defer')
  const open = Array.from({ length: reg.limits.max_open_tasks_per_issue }, (_, i) => req({ task_id: `T16-${String(i + 1).padStart(3, '0')}`, dedup_key: `k:${i}:x` }))
  assert.equal(decide(req({ task_id: 'T16-099', dedup_key: 'n:e:w' }), ledger(...open), reg, ctx()).action, 'defer')
  assert.equal(decide(req(), ledger(), reg, ctx({ halted: true })).action, 'defer', 'halt defers everything')
  assert.equal(decide(req({ kind: 'halt', from: 'qwen', to: 'owner', scope: [] }), ledger(), reg, ctx({ halted: true })).action, 'defer', 'halted stays halted')
  assert.equal(decide(req({ kind: 'halt', from: 'qwen', to: 'owner' }), ledger(), reg, ctx()).halt, true)
})

test('one report and one review per task; retries only after failure and within attempts', () => {
  const rep = req({ kind: 'report', from: 'qwen', to: 'chatgpt', evidence_commit: 'abc1234', hop: 1, status: 'ok' })
  const l = ledger(req(), rep)
  assert.equal(decide(rep, l, reg, ctx()).action, 'reject', 'second report')
  const review = req({ kind: 'review', from: 'chatgpt', to: 'qwen', hop: 2 })
  assert.equal(decide(review, l, reg, ctx()).action, 'record')
  assert.equal(decide(review, ledger(req(), rep, review), reg, ctx()).action, 'reject', 'second review')
  assert.equal(decide(review, ledger(req()), reg, ctx()).action, 'reject', 'review before report')
  const failed = ledger(req(), { ...rep, status: 'failed' })
  assert.equal(decide(req({ attempt: 2 }), failed, reg, ctx()).action, 'process')
  assert.equal(decide(req({ attempt: 1 }), failed, reg, ctx()).action, 'reject', 'same attempt')
  assert.equal(decide(req({ attempt: 3 }), failed, reg, ctx()).action, 'reject', 'over attempt cap')
  assert.equal(decide(req({ attempt: 2 }), ledger(req()), reg, ctx()).action, 'reject', 'retry only after failure')
})
