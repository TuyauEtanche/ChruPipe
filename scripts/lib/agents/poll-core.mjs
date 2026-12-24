// One polling pass over one issue. Dry-run is the only mode while registry.rules.posting_enabled is false:
// results go to the local outbox, never to GitHub. All GitHub/Qwen/git side effects are injected.
import { buildLedger, checkMessage, decide, protectedNames, applyMessage } from './policy.mjs'
import { parseEnvelope, renderEnvelope } from './envelope.mjs'
import { runQwenTask, MODEL } from './qwen.mjs'
import { isFresh, writeReport } from './reports.mjs'

export const HALT_LABEL = 'agents:halt'

/** Pinned-comment body (audit index). */
export function renderLedger(issue, ledger) {
  const rows = ledger.tasks.map((t) => `| ${t.task_id} | ${t.state} | ${t.from} -> ${t.to} | hop ${t.hop} | attempts ${t.attempts} | ${t.dedup_key} |`)
  return `<!-- agent-ledger v1 -->\n### Agent ledger for #${issue} (dry-run)\n| task | state | route | hop | attempts | dedup_key |\n|---|---|---|---|---|---|\n${rows.join('\n')}\n`
}

/** Next task number for an issue, from the ledger. */
const nextId = (issue, ledger) => `T${issue}-${String(ledger.tasks.filter((t) => t.task_id.startsWith(`T${issue}-`)).length + 1).padStart(3, '0')}`

/**
 * deps: { reg, now, root, git, haltFile():bool, freshReport(key), qwen(task)->result, emit(out), audit(rec),
 *         state:{processed:Set, attempts:{}}, maxRuns }
 * issue: { number, labels:[names], comments:[{id, createdAt(iso), body}] }
 * Returns a summary { processed, runs, skipped }.
 */
export async function pollIssue(issue, deps) {
  const { reg, now, audit, emit, state } = deps
  const summary = { processed: 0, runs: 0, skipped: [] }
  const halted = issue.labels.includes(HALT_LABEL) || deps.haltFile()
  const entries = []
  const fresh = []
  const trusted = new Set((reg.trusted_authors ?? []).map((a) => a.toLowerCase()))
  recoverInflight(state, issue, emit, audit)
  for (const c of issue.comments) {
    // Public repo: anyone can comment. Only comments by allowlisted accounts can ever be agent messages.
    if (!c.author || !trusted.has(String(c.author).toLowerCase())) {
      if (/^\s*<!-- agent-msg/.test(String(c.body)) && !state.processed.has(c.id)) { audit({ issue: issue.number, comment: c.id, event: 'untrusted-author', author: String(c.author ?? 'unknown').slice(0, 40) }); state.processed.add(c.id); summary.skipped.push(c.id) }
      continue
    }
    const p = parseEnvelope(c.body, { protectedNames: protectedNames(reg) })
    if (p.human) continue
    const createdAt = Date.parse(c.createdAt)
    if (!p.ok) { if (!state.processed.has(c.id)) { fresh.push({ c, bad: p.errors }) } continue }
    const errs = checkMessage(p.msg, reg)
    if (errs.length) { if (!state.processed.has(c.id)) fresh.push({ c, bad: errs }); continue }
    const entry = { id: c.id, createdAt, msg: p.msg, text: p.text }
    entries.push(entry)
    if (!state.processed.has(c.id)) fresh.push({ c, entry })
  }
  for (const f of fresh) { if (f.bad) { audit({ issue: issue.number, comment: f.c.id, event: 'rejected', errors: f.bad }); state.processed.add(f.c.id); summary.skipped.push(f.c.id) } }
  // Messages the policy refused must never count: a rejected hijack, misdirected report or bogus retry would otherwise poison the task's
  // attempt counter and state, and block the legitimate message that follows.
  state.rejected ??= new Set()
  const ledger = buildLedger(entries.filter((e) => state.processed.has(e.id) && !state.rejected.has(e.id)))
  state.outcomes ??= {}
  for (const task of ledger.tasks) { const o = state.outcomes[task.task_id]; if (o && ['open', 'claimed'].includes(task.state)) { task.state = o.state; task.evidence_commit = o.evidence_commit; task.reportAt = o.at } }
  for (const f of fresh.filter((x) => x.entry)) {
    const { entry } = f
    const msg = entry.msg
    const d = decide(msg, ledger, reg, { now, halted, freshReport: deps.freshReport, msgCreatedAt: entry.createdAt, taskFresh: (t) => !!t.evidence_commit && !!t.scope?.length && isFresh({ evidence_commit: t.evidence_commit, scope: t.scope, created: new Date(t.reportAt ?? 0).toISOString() }, deps.git, now) })
    audit({ issue: issue.number, comment: entry.id, task: msg.task_id, kind: msg.kind, decision: d.action, reason: d.reason })
    if (d.action === 'defer') { summary.skipped.push(entry.id); continue } // not marked processed: retried when allowed
    state.processed.add(entry.id)
    if (d.action === 'reject') { state.rejected.add(entry.id); summary.skipped.push(entry.id); continue }
    summary.processed++
    if (d.halt) { emit({ issue: issue.number, type: 'label', label: HALT_LABEL, note: 'halt requested by agent message' }); continue }
    ledger.tasks.length // keep ledger in sync below
    // Update the task exactly as a rebuild would, so a second report or review in the same pass meets the same one-per-task rule.
    let prior = ledger.tasks.find((t) => t.task_id === msg.task_id)
    if (!prior) { prior = { task_id: msg.task_id, dedup_key: msg.dedup_key, from: msg.from, to: msg.to, hop: msg.hop, createdAt: entry.createdAt, ttl_hours: msg.ttl_hours, state: 'open', attempts: 0, kinds: [], reportAt: null, evidence_commit: null, scope: msg.scope }; ledger.tasks.push(prior) }
    applyMessage(prior, msg, entry.createdAt)
    ledger.comments.push({ id: entry.id, createdAt: entry.createdAt, msg })
    if ((msg.kind === 'handoff' || msg.kind === 'decision-request') && msg.to === 'owner') emit({ issue: issue.number, type: 'label', label: 'needs-owner', note: `${msg.kind} from ${msg.from}; only the owner can act (Claude is never started automatically)` })
    if (msg.kind !== 'request' || msg.to !== 'qwen') continue
    if (d.action === 'reuse') {
      emit({ issue: issue.number, type: 'comment', file: `${msg.task_id}-reuse`, body: renderEnvelope({ task_id: msg.task_id, kind: 'report', from: 'qwen', to: msg.from, hop: msg.hop + 1, attempt: msg.attempt, dedup_key: msg.dedup_key, ttl_hours: msg.ttl_hours, evidence_commit: d.report?.evidence_commit ?? ledger.tasks.find((x) => x.task_id === d.reuse)?.evidence_commit ?? deps.head(), status: 'ok', scope: msg.scope, parent: undefined }, `Reused ${d.reuse}; no new investigation.`) })
      continue
    }
    if (summary.runs >= (deps.maxRuns ?? 1)) { state.processed.delete(entry.id); summary.skipped.push(entry.id); continue }
    summary.runs++
    state.inflight ??= {}
    state.inflight[msg.task_id] = { started: now, attempt: msg.attempt, issue: issue.number, from: msg.from, hop: msg.hop, dedup_key: msg.dedup_key, ttl_hours: msg.ttl_hours, scope: msg.scope }
    deps.persist?.()
    const question = entry.text.trim().split('\n')[0] || msg.dedup_key
    const res = await deps.qwen({ question, scope: msg.scope })
    const head = deps.head()
    if (res.integrity === 'violated') {
      deps.halt('integrity violation during qwen run')
      audit({ issue: issue.number, task: msg.task_id, event: 'integrity-violation', reason: res.reason })
      emit({ issue: issue.number, type: 'label', label: HALT_LABEL, note: res.reason })
    }
    const failed = res.status !== 'ok' || res.integrity === 'violated' // a violation is never a success, whatever the status says
    const report = renderEnvelope({ task_id: msg.task_id, kind: 'report', from: 'qwen', to: msg.from, hop: msg.hop + 1, attempt: msg.attempt, dedup_key: msg.dedup_key, ttl_hours: msg.ttl_hours, evidence_commit: head, status: failed ? 'failed' : 'ok', scope: msg.scope }, failed ? `Failed: ${res.reason}` : `${res.text}\n\nVerified by: unverified (local ${MODEL})`)
    emit({ issue: issue.number, type: 'comment', file: `${msg.task_id}-report`, body: report })
    state.outcomes[msg.task_id] = { state: failed ? 'failed' : 'reported', evidence_commit: head, at: now }
    delete state.inflight[msg.task_id]
    deps.persist?.()
    const lt = ledger.tasks.find((x) => x.task_id === msg.task_id); if (lt) { lt.state = state.outcomes[msg.task_id].state; lt.evidence_commit = head }
    if (!failed) deps.store?.({ task_id: msg.task_id, dedup_key: msg.dedup_key, evidence_commit: head, scope: msg.scope, status: 'ok', model: MODEL }, res.text)
    else if (msg.attempt >= reg.limits.max_attempts || res.integrity === 'violated') {
      emit({ issue: issue.number, type: 'comment', file: `${msg.task_id}-escalate`, body: renderEnvelope({ task_id: msg.task_id, kind: 'decision-request', from: 'qwen', to: 'owner', hop: msg.hop + 1, attempt: msg.attempt, dedup_key: msg.dedup_key, ttl_hours: msg.ttl_hours, status: 'failed' }, `Task failed after ${msg.attempt} attempt(s): ${res.reason}. Options: re-scope, retry once more by owner decision, or drop. Default if ignored: nothing happens.`) })
      emit({ issue: issue.number, type: 'label', label: 'needs-owner', note: 'failed task escalated' })
    }
  }
  if (summary.processed) emit({ issue: issue.number, type: 'comment', file: 'ledger', body: renderLedger(issue.number, ledger) })
  return summary
}

/** A run that was in flight when the poller died is failed (attempt consumed), never silently lost or re-run. */
export function recoverInflight(state, issue, emit, audit) {
  for (const [task, r] of Object.entries(state.inflight ?? {})) {
    if (r.issue !== issue.number) continue
    state.outcomes ??= {}
    state.outcomes[task] = { state: 'failed', evidence_commit: null, at: Date.now() }
    delete state.inflight[task]
    audit({ issue: issue.number, task, event: 'recovered-interrupted-run' })
    emit({ issue: issue.number, type: 'comment', file: `${task}-interrupted`, body: renderEnvelope({ task_id: task, kind: 'report', from: 'qwen', to: r.from, hop: r.hop + 1, attempt: r.attempt, dedup_key: r.dedup_key, ttl_hours: r.ttl_hours, evidence_commit: '0000001', status: 'failed', scope: r.scope }, 'Failed: poller was interrupted during this run. The attempt is counted; the requester may retry within the attempt limit.') })
  }
}

export const defaultQwen = (root, git, reg) => (task) => runQwenTask(task, { root, git, protectedNames: protectedNames(reg) })
export { writeReport, nextId }
