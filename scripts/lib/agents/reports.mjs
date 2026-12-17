// Stored investigation reports (docs/investigations/<task_id>.md) and freshness checks.
// A report is reusable only while its evidence commit is an ancestor of HEAD and none of its scope files changed since.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const REPORT_DIR = 'docs/investigations'

export function renderReport(meta, body) {
  const fm = ['---', `task_id: ${meta.task_id}`, `dedup_key: ${meta.dedup_key}`, `evidence_commit: ${meta.evidence_commit}`,
    `scope: [${meta.scope.join(', ')}]`, `created: ${meta.created ?? new Date().toISOString()}`, `status: ${meta.status}`, `verified_by: ${meta.verified_by ?? 'unverified'}`, `model: ${meta.model ?? 'unknown'}`, '---', '']
  return fm.join('\n') + body.trim() + '\n'
}

export function parseReport(text) {
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text.replace(/\r\n/g, '\n'))
  if (!m) return null
  const meta = {}
  for (const line of m[1].split('\n')) {
    const k = /^([a-z_]+): (.*)$/.exec(line)
    if (k) meta[k[1]] = k[2].startsWith('[') ? k[2].slice(1, -1).split(',').map((s) => s.trim()).filter(Boolean) : k[2]
  }
  return meta.task_id && meta.dedup_key && meta.evidence_commit ? { ...meta, body: m[2] } : null
}

export function writeReport(root, meta, body) {
  const dir = join(root, REPORT_DIR)
  mkdirSync(dir, { recursive: true })
  const file = join(dir, `${meta.task_id}.md`)
  writeFileSync(file, renderReport(meta, body))
  return file
}

/** git: (args:string[]) => {code, out}. Injected so tests need no repository. */
export const MAX_AGE_DAYS = 14

export function isFresh(report, git, now = Date.now()) {
  { const c = Date.parse(report.created); if (!Number.isFinite(c) || now - c > MAX_AGE_DAYS * 86400_000 || c > now + 60_000) return false }
  if (!/^[0-9a-f]{7,40}$/.test(report.evidence_commit)) return false
  if (git(['merge-base', '--is-ancestor', report.evidence_commit, 'HEAD']).code !== 0) return false
  const scope = report.scope?.length ? report.scope : null
  if (!scope) return false // a report without scope cannot be proven fresh
  // evidence commit vs the working tree (committed, staged and unstaged edits), plus brand-new files in scope
  const d = git(['diff', '--name-only', report.evidence_commit, '--', ...scope])
  const u = git(['ls-files', '--others', '--exclude-standard', '--', ...scope])
  return d.code === 0 && u.code === 0 && d.out.trim() === '' && u.out.trim() === ''
}

const sameSet = (a = [], b = []) => a.length === b.length && [...a].sort().join('\0') === [...b].sort().join('\0')
export function findFresh(root, dedupKey, git, scope) {
  const dir = join(root, REPORT_DIR)
  if (!existsSync(dir)) return null
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.md'))) {
    const r = parseReport(readFileSync(join(dir, f), 'utf8'))
    if (r && r.dedup_key === dedupKey && r.status !== 'failed' && (!scope || sameSet(r.scope, scope)) && isFresh(r, git)) return r
  }
  return null
}
