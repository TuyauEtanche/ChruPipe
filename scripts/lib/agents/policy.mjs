// Routing, limits, dedup, halt and expiry decisions. Pure functions over envelope fields only:
// message text is never read here, so no message can authorize anything (PROTOCOL.md rule 1).
import { readFileSync } from 'node:fs'

export function loadRegistry(file) {
  const r = JSON.parse(readFileSync(file, 'utf8'))
  if (r.version !== 1 || !r.agents || !Array.isArray(r.routes) || !r.limits) throw new Error('bad registry')
  for (const k of ['max_hop', 'max_attempts', 'max_comments_per_issue_per_24h', 'max_open_tasks_per_issue']) {
    if (!Number.isInteger(r.limits[k]) || r.limits[k] < 1) throw new Error(`bad registry limit ${k}`)
  }
  return r
}

export const protectedNames = (reg) => (reg.agents.qwen?.protected_paths ?? []).map((p) => p.replace(/\/$/, ''))

const TERMINAL = new Set(['closed', 'expired', 'failed', 'escalated'])

/** Static checks of one message against the registry. Returns [] when acceptable. */
export function checkMessage(msg, reg) {
  const errs = []
  const from = reg.agents[msg.from]
  const to = reg.agents[msg.to]
  if (msg.from === 'owner') errs.push('owner never sends agent messages (owner comments are unmarked)')
  else if (!from) errs.push(`unknown sender: ${msg.from}`)
  if (!to) errs.push(`unknown recipient: ${msg.to}`)
  if (from && to && msg.from !== 'owner') {
    const route = reg.routes.find((r) => r.from === msg.from && r.to === msg.to)
    if (!route || !route.kinds.includes(msg.kind)) errs.push(`route not allowed: ${msg.from} -> ${msg.to} (${msg.kind})`)
  }
  if (msg.hop > reg.limits.max_hop) errs.push('hop limit exceeded')
  if (msg.attempt > reg.limits.max_attempts) errs.push('attempt limit exceeded')
  return errs
}

/** Apply one accepted message to its task. Shared by the ledger rebuild and the in-pass update, so both always agree. */
export function applyMessage(t, msg, createdAt) {
  t.kinds.push(msg.kind)
  t.attempts = Math.max(t.attempts, msg.attempt)
  if (msg.kind === 'claim' && t.state === 'open') t.state = 'claimed'
  if (msg.kind === 'report') {
    t.state = msg.status === 'failed' ? 'failed' : 'reported'
    t.reportAt = createdAt
    t.evidence_commit = msg.evidence_commit ?? t.evidence_commit
  }
  if (msg.kind === 'review' && t.state === 'reported') t.state = 'reviewed'
  if (msg.kind === 'handoff' || msg.kind === 'decision-request') t.state = t.state === 'failed' ? 'failed' : 'escalated'
}

/**
 * Build the per-issue ledger from parsed comments: [{id, createdAt(ms), msg}] in chronological order.
 * Tasks are keyed by task_id; the first `request` fixes owner, dedup_key and createdAt.
 */
export function buildLedger(entries) {
  const tasks = new Map()
  for (const { id, createdAt, msg } of entries) {
    let t = tasks.get(msg.task_id)
    if (!t) {
      t = { task_id: msg.task_id, dedup_key: msg.dedup_key, from: msg.from, to: msg.to, hop: msg.hop, createdAt, ttl_hours: msg.ttl_hours, state: 'open', attempts: 0, kinds: [], reportAt: null, evidence_commit: null, scope: msg.scope }
      tasks.set(msg.task_id, t)
    }
    applyMessage(t, msg, createdAt)
  }
  return { tasks: [...tasks.values()], comments: entries }
}

export function isExpired(task, now) {
  return !TERMINAL.has(task.state) && now > task.createdAt + task.ttl_hours * 3600_000
}

const sameSet = (a = [], b = []) => a.length === b.length && [...a].sort().join('\0') === [...b].sort().join('\0')

export const openTasks = (ledger, now) => ledger.tasks.filter((t) => !TERMINAL.has(t.state) && t.state !== 'reviewed' && !isExpired(t, now))

/**
 * Decide what to do with a new, statically valid message.
 * ctx: { now, halted, freshReport(dedup_key)->report|null }
 * Returns { action: 'process'|'record'|'reuse'|'defer'|'reject', reason, reuse? }.
 */
export function decide(msg, ledger, reg, ctx) {
  if (ctx.halted) return { action: 'defer', reason: 'halted' }
  if (ctx.msgCreatedAt !== undefined && ctx.now > ctx.msgCreatedAt + msg.ttl_hours * 3600_000) return { action: 'reject', reason: 'message expired (ttl)' }
  const known = ledger.tasks.find((t) => t.task_id === msg.task_id)
  if (msg.kind === 'halt') return { action: 'record', reason: 'halt requested', halt: true }
  if (msg.kind !== 'request') {
    if (!known && msg.kind !== 'handoff' && msg.kind !== 'decision-request') return { action: 'reject', reason: 'unknown task' }
    if (msg.parent && !ledger.tasks.some((t) => t.task_id === msg.parent)) return { action: 'reject', reason: 'unknown parent' }
    if (!known) {
      const dupAsk = ledger.tasks.find((t) => t.dedup_key === msg.dedup_key && (t.kinds.includes('handoff') || t.kinds.includes('decision-request')) && !isExpired(t, ctx.now))
      if (dupAsk) return { action: 'reject', reason: `duplicate of ${dupAsk.task_id} (one owner request per ask)` }
      const parent = msg.parent && ledger.tasks.find((t) => t.task_id === msg.parent)
      if (parent && msg.from !== parent.from && msg.from !== parent.to) return { action: 'reject', reason: 'sender is not a party to the referenced task' }
      return { action: 'record', reason: 'standalone escalation recorded' }
    }
    // Ownership: responses travel between the two parties of the task only (task.from = requester, task.to = executor).
    if (['claim', 'report'].includes(msg.kind) && !(msg.from === known.to && msg.to === known.from)) return { action: 'reject', reason: 'sender or recipient is not a party to the task (report goes from the executor to the requester)' }
    if (msg.kind === 'review' && !(msg.from === known.from && msg.to === known.to)) return { action: 'reject', reason: 'sender or recipient is not a party to the task (review comes from the requester)' }
    if ((msg.kind === 'handoff' || msg.kind === 'decision-request') && msg.from !== known.from && msg.from !== known.to) return { action: 'reject', reason: 'sender is not a party to the task' }
    if (msg.kind === 'report' && known.kinds.includes('report') && known.state !== 'failed') return { action: 'reject', reason: 'one report per task' }
    if (msg.kind === 'review' && (known.kinds.includes('review') || known.state !== 'reported')) return { action: 'reject', reason: 'one review per task, only after a report' }
    if (msg.hop > known.hop + 2) return { action: 'reject', reason: 'hop jump' }
    return { action: 'record', reason: 'response recorded' }
  }
  // request
  if (msg.parent) {
    const parent = ledger.tasks.find((t) => t.task_id === msg.parent)
    if (!parent) return { action: 'reject', reason: 'unknown parent' }
    if (msg.hop !== parent.hop + 1) return { action: 'reject', reason: 'hop does not follow parent' }
  } else if (msg.hop !== 0) return { action: 'reject', reason: 'root request must have hop 0' }
  if (known) {
    if (known.dedup_key !== msg.dedup_key) return { action: 'reject', reason: 'task_id reused with different content' }
    if (msg.from !== known.from || msg.to !== known.to) return { action: 'reject', reason: 'retry must come from the original requester to the original executor' }
    if (known.scope && !sameSet(msg.scope, known.scope)) return { action: 'reject', reason: 'scope changed on retry' }
    if (msg.attempt <= known.attempts) return { action: 'reject', reason: 'duplicate attempt' }
    if (known.state !== 'failed') return { action: 'reject', reason: 'retry only after failure' }
    if (msg.attempt > reg.limits.max_attempts) return { action: 'reject', reason: 'attempt limit exceeded' }
    return { action: 'process', reason: 'retry' }
  }
  // A pointer is only honest when it answers the same question: the same dedup_key with a different scope is new work (as findFresh already assumes).
  const dup = ledger.tasks.find((t) => t.dedup_key === msg.dedup_key && sameSet(t.scope, msg.scope) && !isExpired(t, ctx.now) && !['failed', 'expired'].includes(t.state))
  const inProgress = dup && ['open', 'claimed'].includes(dup.state)
  const day = ctx.now - 24 * 3600_000
  const posted = ledger.comments.filter((c) => c.createdAt >= day).length
  const capped = posted >= reg.limits.max_comments_per_issue_per_24h // a reuse pointer is still a comment: the cap applies to it too
  // A finished task is reused only while its evidence is provably fresh; unknown freshness means re-investigate.
  if (dup && (inProgress || ctx.taskFresh?.(dup) === true)) return capped ? { action: 'defer', reason: 'comment cap reached' } : { action: 'reuse', reason: `duplicate of ${dup.task_id}`, reuse: dup.task_id }
  const fresh = ctx.freshReport?.(msg.dedup_key, msg.scope)
  if (fresh) return capped ? { action: 'defer', reason: 'comment cap reached' } : { action: 'reuse', reason: `fresh stored report ${fresh.task_id}`, reuse: fresh.task_id, report: fresh }
  if (capped) return { action: 'defer', reason: 'comment cap reached' }
  if (openTasks(ledger, ctx.now).length >= reg.limits.max_open_tasks_per_issue) return { action: 'defer', reason: 'open task cap reached' }
  return { action: 'process', reason: 'new task' }
}

/** An agent message is never authorization. Kept as an explicit, tested invariant. */
export const grantsAuthorization = () => false
