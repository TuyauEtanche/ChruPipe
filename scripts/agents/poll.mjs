#!/usr/bin/env node
// Poll issues labelled agents:queue once, process requests addressed to qwen. Dry-run: nothing is posted.
// Usage: node scripts/agents/poll.mjs --once [--issue N] [--fixture file.json] [--max-runs 1]
// --post is refused: posting is not implemented until the owner approves it after the Phase 6 demo.
import { spawnSync } from 'node:child_process'
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadRegistry } from '../lib/agents/policy.mjs'
import { pollIssue, defaultQwen } from '../lib/agents/poll-core.mjs'
import { findFresh, writeReport } from '../lib/agents/reports.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const argv = process.argv.slice(2)
const flag = (n) => argv.includes(n)
const val = (n) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : undefined)
const REPO = process.env.AGENTS_REPO ?? 'TuyauEtanche/ChruPipe'
if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(REPO)) { console.error('refused: AGENTS_REPO must be owner/name'); process.exit(2) }
const issueArg = val('--issue')
if (issueArg !== undefined && !/^[1-9][0-9]{0,8}$/.test(issueArg)) { console.error('refused: --issue must be a positive integer'); process.exit(2) }
const maxRunsArg = val('--max-runs')
if (maxRunsArg !== undefined && !/^[1-9]$/.test(maxRunsArg)) { console.error('refused: --max-runs must be 1-9'); process.exit(2) }
const logDir = join(root, 'logs', 'agents')
const haltPath = join(root, '.claude', 'agents.halt')
mkdirSync(join(logDir, 'outbox'), { recursive: true })

const reg = loadRegistry(join(root, 'docs', 'agents', 'registry.json'))
if (flag('--post')) {
  console.error('refused: posting is not implemented. Phase 4 is dry-run only; it needs the Phase 6 review and a separate owner approval.')
  process.exit(2)
}
if (!flag('--once')) { console.error('usage: poll.mjs --once [--issue N] [--fixture f.json] [--max-runs N]'); process.exit(2) }

const git = (args) => {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 })
  return { code: r.status ?? -1, out: r.stdout ?? '' }
}
const gh = (args) => {
  const r = spawnSync('gh', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  if (r.status !== 0) throw new Error(`gh ${args[0]} failed`)
  return r.stdout
}

const statePath = join(logDir, 'state.json')
// Single instance: an exclusive lock file, stale after 40 minutes (a run is capped at 5 minutes).
const lockPath = join(logDir, 'poll.lock')
try {
  if (existsSync(lockPath) && Date.now() - statSync(lockPath).mtimeMs > 40 * 60_000) rmSync(lockPath)
  closeSync(openSync(lockPath, 'wx'))
} catch { console.error('another poll is running (logs/agents/poll.lock); exiting'); process.exit(3) }
const unlock = () => { try { rmSync(lockPath) } catch { /* already gone */ } }
process.on('exit', unlock)
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(130))

// State is fail-closed: an unreadable state file would re-run old requests, so stop instead of guessing.
let saved = { processed: [] }
if (existsSync(statePath)) {
  try { saved = JSON.parse(readFileSync(statePath, 'utf8')); if (!Array.isArray(saved.processed)) throw new Error('shape') } catch { console.error('refused: logs/agents/state.json is unreadable; inspect or move it aside'); process.exit(4) }
}
const state = { processed: new Set(saved.processed), rejected: new Set(saved.rejected ?? []), attempts: {}, outcomes: saved.outcomes ?? {}, inflight: saved.inflight ?? {} }
const persist = () => { const tmp = statePath + '.tmp'; writeFileSync(tmp, JSON.stringify({ processed: [...state.processed], rejected: [...state.rejected], outcomes: state.outcomes, inflight: state.inflight })); renameSync(tmp, statePath) }
const audit = (rec) => appendFileSync(join(logDir, 'audit.jsonl'), JSON.stringify({ ts: new Date().toISOString(), ...rec }) + '\n')
const emit = (o) => {
  const f = join(logDir, 'outbox', `${o.issue}-${o.file ?? o.type + '-' + o.label}.md`)
  writeFileSync(f, o.type === 'comment' ? o.body : `would add label ${o.label} to #${o.issue}: ${o.note}\n`)
  audit({ issue: o.issue, event: 'dry-run-output', type: o.type, file: f })
}

let issues
if (val('--fixture')) issues = JSON.parse(readFileSync(val('--fixture'), 'utf8'))
else {
  const nums = issueArg ? [Number(issueArg)] : JSON.parse(gh(['issue', 'list', '-R', REPO, '--label', 'agents:queue', '--json', 'number'])).map((i) => i.number)
  issues = nums.map((n) => {
    const j = JSON.parse(gh(['issue', 'view', String(n), '-R', REPO, '--json', 'number,labels,comments']))
    return { number: j.number, labels: j.labels.map((l) => l.name), comments: j.comments.map((c) => ({ id: c.id, createdAt: c.createdAt, body: c.body, author: c.author?.login })) }
  })
}

const deps = {
  reg, now: Date.now(), root, git, state, maxRuns: Number(maxRunsArg ?? 1), audit, emit, persist,
  haltFile: () => existsSync(haltPath),
  halt: (why) => { mkdirSync(dirname(haltPath), { recursive: true }); writeFileSync(haltPath, `${new Date().toISOString()} ${why}\n`) },
  head: () => git(['rev-parse', 'HEAD']).out.trim(),
  freshReport: (key, scope) => findFresh(root, key, git, scope),
  qwen: defaultQwen(root, git, reg),
  store: (meta, body) => writeReport(root, meta, body),
}
for (const issue of issues) {
  const s = await pollIssue(issue, deps)
  console.log(`#${issue.number}: processed ${s.processed}, qwen runs ${s.runs}, skipped ${s.skipped.length} (dry-run)`)
}
persist()
