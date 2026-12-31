// Milestone 1 offline guards: registry validation, "stays disabled" static guards, token-efficiency assertions.
// Tests only: nothing here changes production code, spawns a model or touches the network.
// The registry rules below are enforced by these tests, not by loadRegistry (which only checks version, shape and limits).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { loadRegistry, checkMessage } from '../lib/agents/policy.mjs'
import { renderEnvelope, parseEnvelope } from '../lib/agents/envelope.mjs'
import { pollIssue } from '../lib/agents/poll-core.mjs'
import { buildInvocation, runQwenTask, MODEL } from '../lib/agents/qwen.mjs'

const root = join(import.meta.dirname, '..', '..')
const REG_FILE = join(root, 'docs', 'agents', 'registry.json')
const regText = readFileSync(REG_FILE, 'utf8')
const reg = loadRegistry(REG_FILE)
const KINDS = new Set(['request', 'claim', 'report', 'review', 'handoff', 'decision-request', 'halt'])
const clone = (o) => structuredClone(o)

// ---------------------------------------------------------------------------------------------------------------------
// 1. Registry validation
// ---------------------------------------------------------------------------------------------------------------------

/** JSON.parse silently keeps the last of two equal keys, so duplicates must be found in the text. Returns the duplicate key paths. */
export function duplicateKeys(text) {
  const dups = []
  const stack = [] // { keys:Set, path:string, pending:string|null, isObj:boolean }
  let i = 0
  const str = () => { let s = ''; i++; while (text[i] !== '"') { if (text[i] === '\\') { s += text[i] + text[i + 1]; i += 2 } else s += text[i++] } i++; return s }
  while (i < text.length) {
    const ch = text[i]
    if (ch === '"') {
      const s = str()
      const top = stack[stack.length - 1]
      let j = i; while (/\s/.test(text[j])) j++
      if (top?.isObj && text[j] === ':') { if (top.keys.has(s)) dups.push(`${top.path}/${s}`); top.keys.add(s); top.pending = s }
    } else if (ch === '{' || ch === '[') {
      const top = stack[stack.length - 1]
      stack.push({ keys: new Set(), isObj: ch === '{', pending: null, path: top ? `${top.path}/${top.pending ?? '[]'}` : '' })
      i++
    } else if (ch === '}' || ch === ']') { stack.pop(); i++ } else i++
  }
  return dups
}

/** The invariants every registry must satisfy. Returns a list of problems ([] when valid). */
function registryProblems(r, text = JSON.stringify(r)) {
  const p = []
  for (const d of duplicateKeys(text)) p.push(`duplicate key ${d}`)
  const agents = r.agents ?? {}
  const ids = Object.keys(agents)
  for (const id of ids) {
    const a = agents[id]
    if (!/^[a-z][a-z0-9_-]*$/.test(id)) p.push(`bad agent id ${id}`)
    if (!a || typeof a !== 'object' || Array.isArray(a)) { p.push(`agent ${id} is not an object`); continue }
    if (typeof a.role !== 'string' || !a.role) p.push(`agent ${id} has no role`)
    if (typeof a.can_authorize !== 'boolean') p.push(`agent ${id} has no boolean can_authorize`)
    if (a.can_authorize && id !== 'owner') p.push(`only owner may authorize (${id})`)
    if (id === 'owner' && a.can_authorize !== true) p.push('owner must be the authorizer')
    if (a.may_send_to !== undefined && (!Array.isArray(a.may_send_to) || a.may_send_to.some((t) => typeof t !== 'string'))) p.push(`agent ${id} may_send_to malformed`)
  }
  if (!ids.includes('owner')) p.push('owner missing')
  const routes = Array.isArray(r.routes) ? r.routes : []
  const seen = new Set()
  routes.forEach((rt, n) => {
    if (!rt || typeof rt.from !== 'string' || typeof rt.to !== 'string' || !Array.isArray(rt.kinds) || !rt.kinds.length) { p.push(`route #${n} malformed`); return }
    if (!ids.includes(rt.from)) p.push(`route #${n}: unknown sender ${rt.from}`)
    if (!ids.includes(rt.to)) p.push(`route #${n}: unknown target ${rt.to}`)
    if (rt.from === 'owner') p.push(`route #${n}: owner never sends marked messages`)
    if (rt.from === rt.to) p.push(`route #${n}: self route ${rt.from}`)
    const key = `${rt.from}>${rt.to}`
    if (seen.has(key)) p.push(`route #${n}: duplicate pair ${key} (only the first would ever apply)`)
    seen.add(key)
    for (const k of rt.kinds) if (!KINDS.has(k)) p.push(`route #${n}: unknown kind ${k}`)
    if (new Set(rt.kinds).size !== rt.kinds.length) p.push(`route #${n}: repeated kind`)
    if (['handoff', 'decision-request'].some((k) => rt.kinds.includes(k)) && rt.to !== 'owner') p.push(`route #${n}: handoff/decision-request must go to owner only`)
    if (rt.to === 'claude' && rt.kinds.some((k) => k !== 'report')) p.push(`route #${n}: only data (report) may be addressed to claude`)
  })
  // Request/response symmetry: whoever may request from an agent must be able to receive that agent's report back.
  for (const rt of routes) {
    if (rt && rt.kinds?.includes('request') && rt.to !== 'owner' && !routes.some((b) => b.from === rt.to && b.to === rt.from && b.kinds?.includes('report'))) {
      p.push(`asymmetric: ${rt.from} may request from ${rt.to} but ${rt.to} cannot report back to ${rt.from}`)
    }
  }
  return p
}

test('registry: the committed registry satisfies every structural invariant', () => {
  assert.deepEqual(registryProblems(reg, regText), [])
})

test('registry: no route is wider than the sender declares (known exception is pinned)', () => {
  // may_send_to is documentation, routes are what the code enforces. A route to an agent the sender does not declare would be
  // an unnoticed widening. qwen -> claude (report, data only) predates this guard and is pinned here explicitly; adding any
  // other undeclared route fails this test and forces a conscious decision.
  const KNOWN_UNDECLARED = new Set()
  const undeclared = reg.routes.filter((r) => reg.agents[r.from]?.may_send_to && !reg.agents[r.from].may_send_to.includes(r.to)).map((r) => `${r.from}>${r.to}`)
  assert.deepEqual(undeclared.filter((x) => !KNOWN_UNDECLARED.has(x)), [])
  const claude = reg.routes.find((r) => r.from === 'qwen' && r.to === 'claude')
  assert.deepEqual(claude.kinds, ['report'], 'claude only ever receives data')
  assert.ok(!reg.routes.some((r) => r.to === 'claude' && r.from !== 'qwen' && r.kinds.includes('request')), 'nothing requests claude')
})

test('registry guard has teeth: duplicate ids, malformed entries, unknown targets and asymmetric routes are all caught', () => {
  const bad = (mut) => { const r = clone(reg); mut(r); return registryProblems(r) }
  // duplicate agent ids exist only in the text, never in the parsed object
  const dupText = regText.replace('"chatgpt": {', '"qwen": {\n      "role": "impostor", "can_authorize": true\n    },\n    "chatgpt": {')
  assert.notEqual(dupText, regText)
  assert.match(registryProblems(JSON.parse(dupText), dupText).join('\n'), /duplicate key \/agents\/qwen/)
  assert.deepEqual(duplicateKeys('{"a":{"x":1,"x":2},"b":[{"k":1},{"k":2}],"c":"x\\"x"}'), ['/a/x'], 'same key in sibling objects is fine')
  assert.deepEqual(duplicateKeys(regText), [])
  // malformed entries
  assert.match(bad((r) => { r.agents.qwen = 'nope' }).join(), /not an object/)
  assert.match(bad((r) => { delete r.agents.qwen.role }).join(), /no role/)
  assert.match(bad((r) => { delete r.agents.qwen.can_authorize }).join(), /can_authorize/)
  assert.match(bad((r) => { r.agents.qwen.can_authorize = true }).join(), /only owner may authorize/)
  assert.match(bad((r) => { r.agents.chatgpt.may_send_to = 'qwen' }).join(), /may_send_to malformed/)
  assert.match(bad((r) => { r.agents['Bad Id'] = { role: 'x', can_authorize: false } }).join(), /bad agent id/)
  assert.match(bad((r) => { delete r.agents.owner }).join(), /owner missing/)
  assert.match(bad((r) => { r.routes.push({ from: 'qwen' }) }).join(), /malformed/)
  assert.match(bad((r) => { r.routes.push({ from: 'qwen', to: 'owner', kinds: ['teleport'] }) }).join(), /unknown kind/)
  // unknown route targets and senders
  assert.match(bad((r) => { r.routes.push({ from: 'qwen', to: 'ghost', kinds: ['report'] }) }).join(), /unknown target ghost/)
  assert.match(bad((r) => { r.routes.push({ from: 'ghost', to: 'qwen', kinds: ['request'] }) }).join(), /unknown sender ghost/)
  // forbidden shapes
  assert.match(bad((r) => { r.routes.push({ from: 'owner', to: 'qwen', kinds: ['request'] }) }).join(), /owner never sends/)
  assert.match(bad((r) => { r.routes.push({ from: 'qwen', to: 'claude', kinds: ['handoff'] }) }).join(), /handoff\/decision-request must go to owner/)
  assert.match(bad((r) => { r.routes.find((x) => x.to === 'claude').kinds.push('request') }).join(), /only data/)
  assert.match(bad((r) => { r.routes.push({ from: 'qwen', to: 'chatgpt', kinds: ['halt'] }) }).join(), /duplicate pair qwen>chatgpt/)
  assert.match(bad((r) => { r.routes.push({ from: 'qwen', to: 'qwen', kinds: ['report'] }) }).join(), /self route/)
  // asymmetric: remove the way back
  assert.match(bad((r) => { r.routes = r.routes.filter((x) => !(x.from === 'qwen' && x.to === 'chatgpt')) }).join(), /asymmetric: chatgpt may request from qwen/)
  assert.match(bad((r) => { r.routes = r.routes.filter((x) => !(x.from === 'qwen' && x.to === 'claude')) }).join(), /asymmetric: claude may request from qwen/)
})

test('registry: unknown targets and senders fail closed in checkMessage even if a bad route sneaks in', () => {
  const r = clone(reg)
  r.routes.push({ from: 'qwen', to: 'ghost', kinds: ['report'] }, { from: 'ghost', to: 'qwen', kinds: ['request'] })
  const m = { task_id: 'T1-001', kind: 'report', from: 'qwen', to: 'ghost', hop: 1, attempt: 1 }
  assert.match(checkMessage(m, r).join(), /unknown recipient: ghost/)
  assert.match(checkMessage({ ...m, kind: 'request', from: 'ghost', to: 'qwen' }, r).join(), /unknown sender: ghost/)
  const asym = clone(reg); asym.routes = asym.routes.filter((x) => !(x.from === 'qwen' && x.to === 'chatgpt'))
  assert.match(checkMessage({ ...m, to: 'chatgpt' }, asym).join(), /route not allowed/, 'a missing way back means the reply is refused, not improvised')
})

// ---------------------------------------------------------------------------------------------------------------------
// 2. Static guards: posting, autonomous Claude start and scheduled polling stay disabled
// ---------------------------------------------------------------------------------------------------------------------

const SKIP_DIRS = new Set(['node_modules', '.git', 'tests'])
function walk(dir, exts, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, exts, out)
    else if (exts.some((e) => name.endsWith(e))) out.push(p)
  }
  return out
}
const rel = (p) => relative(root, p).split(sep).join('/')
const read = (p) => readFileSync(p, 'utf8')
// Only whole-line and block comments are removed: stripping trailing // would also eat regex literals and URLs and hide real code.
const stripComments = (s) => s.replace(/\r/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
const childProcessImports = (src) => [...src.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"](?:node:)?child_process['"]/g)].flatMap((m) => m[1].split(',').map((x) => x.trim()).filter(Boolean))
const agentSources = [...walk(join(root, 'scripts', 'agents'), ['.mjs']), ...walk(join(root, 'scripts', 'lib', 'agents'), ['.mjs'])]

test('guard inputs exist (the guards below must not pass vacuously)', () => {
  assert.ok(agentSources.length >= 9, `found ${agentSources.map(rel)}`)
  for (const f of ['poll.mjs', 'qwen-run.mjs', 'demo.mjs']) assert.ok(agentSources.some((p) => rel(p) === `scripts/agents/${f}`), f)
  assert.ok(walk(join(root, '.github', 'workflows'), ['.yml', '.yaml']).length >= 3)
})

test('static: agent scripts contain no GitHub write, network or HTTP client', () => {
  for (const p of agentSources) {
    const src = stripComments(read(p))
    assert.doesNotMatch(src, /from ['"](node:)?(https?|net|tls|dgram|http2)['"]/, `${rel(p)} imports a network module`)
    assert.doesNotMatch(src, /\bfetch\s*\(|XMLHttpRequest|WebSocket|\baxios\b|\bgot\(/, `${rel(p)} makes HTTP calls`)
    assert.doesNotMatch(src, /\bgh\b[^\n]*['"`](comment|edit|create|close|reopen|delete|merge|review|label)['"`]/, `${rel(p)} has a gh write subcommand`)
    assert.doesNotMatch(src, /['"`]--method['"`]|['"`]-X['"`]|['"`](POST|PATCH|PUT|DELETE)['"`]/, `${rel(p)} has an HTTP write verb`)
    assert.doesNotMatch(src, /shell\s*:\s*true/, `${rel(p)} runs through a shell`)
    for (const name of childProcessImports(src)) assert.ok(['spawn', 'spawnSync'].includes(name), `${rel(p)} imports child_process.${name}; only spawn/spawnSync (no shell) are allowed`)
    assert.doesNotMatch(src, /require\(['"](node:)?child_process['"]\)|import\(['"](node:)?child_process/, `${rel(p)} loads child_process dynamically`)
  }
})

test('static: the only gh calls are read-only issue list/view, and only poll.mjs makes them', () => {
  const callers = []
  for (const p of agentSources) {
    const src = stripComments(read(p))
    const calls = [...src.matchAll(/\bgh\(\s*\[([^\]]*)\]/g)].map((m) => m[1].replace(/\s/g, ''))
    if (src.match(/spawn(Sync)?\(\s*['"]gh['"]/) || calls.length) callers.push(rel(p))
    for (const c of calls) assert.match(c, /^'issue','(list|view)'/, `${rel(p)}: gh([${c}])`)
  }
  assert.deepEqual(callers, ['scripts/agents/poll.mjs'])
  const poll = stripComments(read(join(root, 'scripts', 'agents', 'poll.mjs')))
  assert.equal([...poll.matchAll(/\bgh\(\s*\[/g)].length, 2, 'exactly two gh call sites (list, view)')
  const spawns = [...poll.matchAll(/spawnSync\(\s*['"]([^'"]+)['"]/g)].map((m) => m[1]).sort()
  assert.deepEqual(spawns, ['gh', 'git'])
})

test('registry: may_send_to never lists a recipient without a route', () => {
  for (const [id, a] of Object.entries(reg.agents)) for (const t of a.may_send_to ?? []) assert.ok(reg.routes.some((r) => r.from === id && r.to === t), `${id} declares ${t} but no route exists`)
})

// Supplementary tripwire only, NOT a network sandbox: it rejects known hosted-model endpoints, SDK imports, key variable names and
// literal fetch( calls in the agent sources. Other network access (http/https/net modules, dynamic strings, subprocesses) is not detected.
// The primary guarantee is that no code launches Claude (previous test) and Claude sessions are owner-initiated only.
test('static tripwire: agent sources name no Anthropic/OpenAI endpoint, SDK import, key variable or fetch call', () => {
  for (const p of agentSources) {
    const src = stripComments(read(p))
    assert.doesNotMatch(src, /api\.anthropic\.com|api\.openai\.com|ANTHROPIC_(API_KEY|AUTH_TOKEN)|OPENAI_(API_KEY|ORG|BASE_URL)|\bfetch\s*\(/i, `${rel(p)} names a hosted-model endpoint, key variable or fetch call`)
    assert.doesNotMatch(src, /(from|import|require\s*\()\s*\(?\s*['"`](@anthropic-ai\/[^'"`]*|anthropic|openai)['"`]/i, `${rel(p)} imports a hosted-model SDK`)
  }
})

test('static: nothing in the agent scripts can start Claude', () => {
  for (const p of agentSources) {
    const src = stripComments(read(p))
    assert.doesNotMatch(src, /spawn(Sync)?\(\s*['"`][^'"`]*claude/i, `${rel(p)} spawns claude`)
    assert.doesNotMatch(src, /['"`]claude(\.cmd|\.exe)?['"`]\s*,\s*\[/i, `${rel(p)} launches claude with arguments`)
    assert.doesNotMatch(src, /\bclaude\s+(-p|--print|code)\b/i, `${rel(p)} has a claude CLI invocation`)
  }
  // the only child processes are git, gh (poll.mjs) and the pinned OpenCode binary (qwen.mjs)
  const qwen = stripComments(read(join(root, 'scripts', 'lib', 'agents', 'qwen.mjs')))
  assert.match(qwen, /spawnFn\(inv\.cmd/)
  assert.match(qwen, /--standalone/)
  const inv = buildInvocation({ question: 'q', scope: ['docs/'] }, ['data'])
  assert.ok(!inv.args.some((a) => /^--(auto|dangerously)/.test(a)), 'the invocation never carries an auto-approve flag')
  assert.ok(inv.args.includes('--standalone') && inv.args.includes(MODEL) && /ollama\//.test(MODEL))
  assert.equal(reg.rules.autonomous_claude_start, false)
  assert.ok(!reg.routes.some((r) => r.to === 'claude' && r.kinds.some((k) => k !== 'report')))
})

test('static: poll.mjs is single-shot (--once) and --post is refused before any issue is read', () => {
  const src = stripComments(read(join(root, 'scripts', 'agents', 'poll.mjs')))
  assert.doesNotMatch(src, /setInterval|while\s*\(\s*(true|1)\s*\)|for\s*\(\s*;\s*;\s*\)|setImmediate|\.unref\(\)|detached\s*:\s*true/)
  const post = src.indexOf("flag('--post')"), once = src.indexOf("flag('--once')"), firstGh = src.indexOf('gh([')
  assert.ok(post > 0 && once > post && firstGh > once, 'order: refuse --post, require --once, only then read issues')
  assert.match(src, /refused: posting is not implemented/)
  assert.equal(reg.rules.posting_enabled, false)
})

test('static: no scheduler, daemon or autostart for the agents anywhere in the repository', () => {
  const sched = /schtasks|Register-ScheduledTask|New-ScheduledTask|crontab|\bcron\b|node-cron|\bnode-schedule\b|launchd|systemd|\bpm2\b|nssm|Startup[\\/]|RunOnce|\bsetInterval\b/i
  // 1. agent scripts
  for (const p of agentSources) assert.doesNotMatch(stripComments(read(p)), sched, rel(p))
  // 2. every other script, shell or PowerShell file that mentions the agent entry points
  const files = [...walk(join(root, 'scripts'), ['.mjs', '.js', '.sh', '.ps1', '.cmd', '.bat', '.xml']), ...walk(join(root, '.github'), ['.sh', '.ps1', '.cmd', '.bat', '.xml'])]
  for (const p of files) {
    if (agentSources.includes(p)) continue
    const src = read(p)
    if (/scripts[\\/]agents|agents[\\/]poll|poll\.mjs|logs[\\/]agents/.test(src)) assert.doesNotMatch(src, sched, `${rel(p)} references the agent poller next to a scheduler`)
  }
  // 3. GitHub workflows (the only scheduled things there are unrelated cleanup jobs)
  for (const p of walk(join(root, '.github', 'workflows'), ['.yml', '.yaml'])) {
    const src = read(p)
    assert.doesNotMatch(src, /scripts[\\/]agents|agents[\\/]poll|poll\.mjs|logs[\\/]agents|agents:queue|agents:halt|agent-msg/, `${rel(p)} must not run or react to the agent system`)
  }
  // 4. package scripts, Claude settings/hooks and skills must not run the poller
  const hooks = [join(root, '.claude', 'settings.json'), join(root, '.claude', 'settings.local.json'), join(root, 'package.json')]
  for (const p of [...hooks, ...walk(join(root, '.claude'), ['.json', '.md', '.sh'])]) {
    if (!existsSync(p)) continue
    assert.doesNotMatch(read(p), /agents[\\/]poll|poll\.mjs|scripts[\\/]agents/, `${rel(p)} must not start the poller`)
  }
})

test('static: workflows give no agent-related trigger and the repo has no agent label automation', () => {
  for (const p of walk(join(root, '.github', 'workflows'), ['.yml', '.yaml'])) {
    const src = read(p)
    assert.doesNotMatch(src, /\bagents?[:/_-](queue|halt|poll)\b/i, rel(p))
    assert.doesNotMatch(src, /issue_comment|issues:\s*\n\s*types/, `${rel(p)} reacts to issue comments or issues, which is how a poller would be triggered`)
  }
})

// ---------------------------------------------------------------------------------------------------------------------
// 3. Token efficiency across the handoff / report-reuse path
// ---------------------------------------------------------------------------------------------------------------------

const NOW = Date.parse('2026-12-17T12:00:00Z')
const f = (o = {}) => ({ task_id: 'T16-001', kind: 'request', from: 'chatgpt', to: 'qwen', hop: 0, attempt: 1, dedup_key: 'investigate:a:1', ttl_hours: 24, scope: ['docs/'], ...o })
let n = 0
const comment = (fields, text = 'Where is X read?', mins = 5) => ({ author: 'TuyauEtanche', id: `g${++n}`, createdAt: new Date(NOW - mins * 60_000).toISOString(), body: renderEnvelope(fields, text) })
const BIG = Array.from({ length: 300 }, (_, i) => `finding ${i}: ${'x'.repeat(60)}`).join('\n')
const mk = (over = {}) => {
  const out = { emitted: [], audit: [], qwenCalls: 0, stored: [], halted: false }
  const deps = {
    reg, now: NOW, root, git: () => ({ code: 0, out: '' }), maxRuns: 1, state: { processed: new Set(), attempts: {} },
    haltFile: () => out.halted, halt: () => { out.halted = true }, head: () => 'abc1234', freshReport: () => null,
    audit: (r) => out.audit.push(r), emit: (o) => out.emitted.push(o),
    qwen: async () => { out.qwenCalls++; return { status: 'ok', text: 'Answer: in docs/a.md:3', integrity: 'ok' } },
    store: (meta, body) => out.stored.push({ meta, body }), ...over,
  }
  return { out, deps }
}
const issue = (comments, labels = ['agents:queue']) => ({ number: 16, labels, comments })
const comments = (out) => out.emitted.filter((e) => e.type === 'comment')
const lines = (s) => s.split('\n').length

test('tokens: a duplicate request is answered by a short pointer, never by a second run or a copy of the report', async () => {
  const marker = 'UNIQUE-REPORT-BODY-7f3a'
  const { out, deps } = mk({ qwen: async () => { out.qwenCalls++; return { status: 'ok', text: `Answer: ${marker}\n${BIG}`, integrity: 'ok' } } })
  const first = comment(f(), 'q', 30)
  await pollIssue(issue([first]), deps)
  const firstReport = out.emitted.find((e) => e.file === 'T16-001-report')
  assert.ok(firstReport)
  const dup = comment(f({ task_id: 'T16-002' }), 'same question', 1)
  const before = out.emitted.length
  const s = await pollIssue(issue([first, dup]), deps)
  const second = out.emitted.slice(before).filter((e) => e.type === 'comment' && e.file !== 'ledger')
  assert.equal(out.qwenCalls, 1, 'one model run in total'); assert.equal(s.runs, 0)
  assert.equal(second.length, 1); assert.equal(second[0].file, 'T16-002-reuse')
  assert.ok(!second[0].body.includes(marker) && !second[0].body.includes('finding 1:'), 'the reuse reply carries no copy of the report')
  assert.match(second[0].body, /Reused T16-001; no new investigation\./)
  assert.ok(second[0].body.length < 700 && lines(second[0].body) <= 20, `reuse reply is ${second[0].body.length} chars`)
  const original = firstReport.body.split('```').pop().trim()
  assert.ok(original.length > 1000, 'precondition: the original report is large')
  assert.ok(!second[0].body.includes(original.slice(0, 80)), 'no leading excerpt of the original report is repeated')
})

test('tokens: a fresh stored report is reused with zero runs, and a stale one is not', async () => {
  const fresh = mk({ freshReport: () => ({ task_id: 'T9-001', evidence_commit: 'abc1234' }) })
  const s1 = await pollIssue(issue([comment(f({ task_id: 'T16-010', dedup_key: 'investigate:stored:1' }))]), fresh.deps)
  assert.equal(fresh.out.qwenCalls, 0); assert.equal(s1.runs, 0)
  const reply = fresh.out.emitted.find((e) => e.file === 'T16-010-reuse')
  assert.match(reply.body, /Reused T9-001/); assert.ok(reply.body.length < 700)
  const stale = mk({ freshReport: () => null })
  const s2 = await pollIssue(issue([comment(f({ task_id: 'T16-011', dedup_key: 'investigate:stored:1' }))]), stale.deps)
  assert.equal(stale.out.qwenCalls, 1); assert.equal(s2.runs, 1)
})

test('tokens: the whole chain request -> report -> review -> handoff costs one run and a bounded number of lines', async () => {
  const { out, deps } = mk()
  const req = comment(f({ task_id: 'T16-020', dedup_key: 'investigate:chain:1' }), 'Where is X read?', 40)
  await pollIssue(issue([req]), deps)
  const report = out.emitted.find((e) => e.file === 'T16-020-report')
  const review = comment({ task_id: 'T16-020', kind: 'review', from: 'chatgpt', to: 'qwen', hop: 2, attempt: 1, dedup_key: 'investigate:chain:1', ttl_hours: 24, scope: ['docs/'] }, 'verdict: agree', 20)
  const handoff = comment({ task_id: 'T16-021', kind: 'handoff', from: 'chatgpt', to: 'owner', hop: 0, attempt: 1, dedup_key: 'handoff:chain:1', ttl_hours: 48 }, 'ask: review the findings\nwhy Claude: needs design judgement\nevidence: T16-020', 10)
  const reportComment = { author: 'TuyauEtanche', id: 'rep1', createdAt: new Date(NOW - 30 * 60_000).toISOString(), body: report.body }
  const before = out.emitted.length
  await pollIssue(issue([req, reportComment, review, handoff]), deps)
  const after = out.emitted.slice(before)
  assert.equal(out.qwenCalls, 1, 'review and handoff never trigger another run')
  const labels = after.filter((e) => e.type === 'label')
  assert.deepEqual(labels.map((l) => l.label), ['needs-owner'], 'the handoff is a label request only')
  assert.ok(labels[0].note.length < 200)
  assert.ok(lines(report.body.split('```').pop()) <= 40, 'the report free text is within the 40 line protocol cap')
  // Output contract of this pass (a review and a handoff, no new request): one label request and the ledger, no agent comment at all.
  const commentFiles = after.filter((e) => e.type === 'comment').map((e) => e.file)
  assert.deepEqual(commentFiles, ['ledger'], `unexpected agent comments emitted: ${commentFiles}`)
  assert.equal(after.length, 2, 'exactly one label request plus the ledger')
  const ledger = after.find((e) => e.file === 'ledger')
  assert.ok(ledger.body.length < 3000, `ledger is ${ledger.body.length} chars for 2 tasks`)
})

test('tokens: a huge model answer is clamped by the runner, so the emitted report is a valid in-cap envelope', async () => {
  // real runQwenTask (redaction + clamp) with a fake process; no model, no git side effects
  const fakeRun = async () => ({ code: 0, out: JSON.stringify({ type: 'text', part: { text: BIG } }) })
  const git = () => ({ code: 0, out: '' })
  const qwen = (task) => runQwenTask(task, { root, git, protectedNames: ['data'], run: fakeRun })
  const { out, deps } = mk({ qwen })
  await pollIssue(issue([comment(f({ task_id: 'T16-030', dedup_key: 'investigate:big:1' }))]), deps)
  const rep = out.emitted.find((e) => e.file === 'T16-030-report')
  const parsed = parseEnvelope(rep.body)
  assert.equal(parsed.ok, true, parsed.errors?.join())
  assert.ok(lines(parsed.text.trim()) <= 40, `report free text is ${lines(parsed.text.trim())} lines`)
  assert.ok(rep.body.length < 5000, `report is ${rep.body.length} chars from a ${BIG.length} char answer`)
  assert.match(rep.body, /\[truncated\]/); assert.match(rep.body, /unverified/)
  assert.equal(parsed.msg.status, 'ok')
})

test('tokens: unresolvable work is cut after the attempt limit with one escalation, not repeated retries', async () => {
  const { out, deps } = mk({ qwen: async () => { out.qwenCalls++; return { status: 'failed', text: '', reason: 'timeout', integrity: 'ok' } } })
  const a1 = comment(f({ task_id: 'T16-040', dedup_key: 'investigate:fail:1', attempt: 1 }), 'q', 50)
  const a2 = comment(f({ task_id: 'T16-040', dedup_key: 'investigate:fail:1', attempt: 2 }), 'q retry', 30)
  await pollIssue(issue([a1]), deps)
  await pollIssue(issue([a1, a2]), deps)
  await pollIssue(issue([a1, a2]), deps) // third pass: nothing more to do
  assert.ok(out.qwenCalls <= reg.limits.max_attempts, `qwen runs: ${out.qwenCalls}`)
  assert.equal(out.emitted.filter((e) => e.file === 'T16-040-escalate').length, 1, 'exactly one escalation')
  assert.equal(out.emitted.filter((e) => e.type === 'label' && e.label === 'needs-owner').length, 1)
})
