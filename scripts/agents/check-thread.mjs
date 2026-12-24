#!/usr/bin/env node
// Owner-supervised rehearsal helper: validate agent messages (e.g. an owner-pasted ChatGPT or Claude reply) against the
// real protocol pipeline, offline. Reads files only: no gh, no network, no model, no posting. A request addressed to qwen is
// routed but never executed (stub); the stub is the only Qwen path in this tool.
// Usage: node scripts/agents/check-thread.mjs <message.md> [<message.md> ...]   (oldest first; every file is one comment body)
// Author is always the trusted owner account, as when the owner pastes a message; the `from` field stays self-declared.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadRegistry } from '../lib/agents/policy.mjs'
import { parseEnvelope } from '../lib/agents/envelope.mjs'
import { pollIssue } from '../lib/agents/poll-core.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const files = process.argv.slice(2)
if (!files.length) { console.error('usage: check-thread.mjs <message.md> [...]'); process.exit(2) }
const reg = loadRegistry(join(root, 'docs', 'agents', 'registry.json'))
const author = reg.trusted_authors[0]
const now = Date.now()
const comments = files.map((f, i) => ({ id: `f${i}`, author, createdAt: new Date(now - (files.length - i) * 60_000).toISOString(), body: readFileSync(f, 'utf8') }))
const decisions = new Map()
const notes = []
const sizes = comments.map((c) => ({ bytes: Buffer.byteLength(c.body), lines: c.body.split('\n').length }))
let qwenStubCalls = 0
const state = { processed: new Set(), rejected: new Set(), attempts: {}, outcomes: {}, inflight: {} }
const deps = {
  reg, now, root, state, maxRuns: 1,
  git: () => ({ code: 1, out: '' }), head: () => '0000000', freshReport: () => null, store: () => {}, haltFile: () => false, halt: () => {},
  audit: (r) => { if (r.comment && r.decision) decisions.set(r.comment, `${r.decision}: ${r.reason}`); else if (r.comment && r.event) decisions.set(r.comment, `${r.event}: ${(r.errors ?? []).join('; ')}`) },
  emit: (o) => { if (o.type === 'label') notes.push(`would label ${o.label} (${o.note})`) },
  qwen: async () => { qwenStubCalls++; return { status: 'ok', text: 'Answer: (stub, no model was run)', integrity: 'ok' } },
}
const s = await pollIssue({ number: 0, labels: ['agents:queue'], comments }, deps)
let bad = 0
comments.forEach((c, i) => {
  const p = parseEnvelope(c.body, { protectedNames: ['.git', 'node_modules', 'data', 'downloads', 'backups'] })
  const head = p.ok ? `${p.msg.task_id} ${p.msg.kind} ${p.msg.from}->${p.msg.to}` : p.human ? 'human/unmarked' : 'malformed'
  const d = decisions.get(c.id) ?? (p.human ? 'ignored: unmarked text is human, never an agent message' : state.processed.has(c.id) ? 'accepted' : 'not processed')
  if (/^(reject|rejected|untrusted)/.test(d) || d.startsWith('not processed') || !p.ok) bad++
  console.log(`${files[i]}: ${head} | ${sizes[i].bytes} B, ${sizes[i].lines} lines | ${d}`)
})
for (const n of notes) console.log(`note: ${n}`)
console.log(`summary: ${comments.length} message(s), ${bad} refused or invalid, qwen stub calls ${qwenStubCalls} (no model run), nothing posted`)
process.exit(bad ? 1 : 0)
