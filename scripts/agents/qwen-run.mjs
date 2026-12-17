#!/usr/bin/env node
// Ad-hoc read-only Qwen investigation (no GitHub). Usage: node scripts/agents/qwen-run.mjs --scope a,b "question"
// Prints the report; refuses to continue if the working tree changed (exit 3).
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadRegistry, protectedNames } from '../lib/agents/policy.mjs'
import { runQwenTask } from '../lib/agents/qwen.mjs'
import { safeScopePath } from '../lib/agents/envelope.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const a = process.argv.slice(2)
const si = a.indexOf('--scope')
const scope = si >= 0 ? a[si + 1].split(',') : []
const question = a.filter((x, i) => x !== '--scope' && i !== si + 1).join(' ')
const reg = loadRegistry(join(root, 'docs', 'agents', 'registry.json'))
const prot = protectedNames(reg)
if (!question || !scope.length || !scope.every((p) => safeScopePath(p, prot))) { console.error('usage: qwen-run.mjs --scope path1,path2 "question" (safe relative paths only)'); process.exit(2) }
const git = (args) => { const r = spawnSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }); return { code: r.status ?? -1, out: r.stdout ?? '' } }
const res = await runQwenTask({ question, scope }, { root, git, protectedNames: prot })
console.log(res.status === 'ok' ? res.text : `FAILED: ${res.reason}`)
process.exit(res.integrity === 'violated' ? 3 : res.status === 'ok' ? 0 : 1)
