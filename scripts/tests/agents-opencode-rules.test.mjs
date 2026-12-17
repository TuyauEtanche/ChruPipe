// Resolved-permission test: asks the real OpenCode (no model call, ~1 s) what the `ro` agent may do, then evaluates the
// rules. Fails if any unexpected tool is allowed or a required denial is missing. Skips only when the opencode binary is
// absent (e.g. CI); set OPENCODE_REQUIRED=1 to make absence a failure.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { loadRegistry, protectedNames } from '../lib/agents/policy.mjs'
import { buildInvocation, childEnv, HARDENING_ENV } from '../lib/agents/qwen.mjs'
import { checkPolicy, effective } from '../lib/agents/rules-check.mjs'

const root = join(import.meta.dirname, '..', '..')
const reg = loadRegistry(join(root, 'docs', 'agents', 'registry.json'))
const prot = protectedNames(reg)
const inv = buildInvocation({ question: 'q', scope: ['a'] }, prot)
const resolve = (envExtra = {}, cwd = mkdtempSync(join(tmpdir(), 'oc-rules-'))) => {
  const r = spawnSync(inv.cmd, ['debug', 'agents', '--standalone'], { cwd, input: '', encoding: 'utf8', timeout: 120_000, windowsHide: true, env: childEnv(process.env, { ...inv.env, ...envExtra }), maxBuffer: 16e6 })
  if (r.error || r.status !== 0) return { unavailable: r.error?.message ?? `exit ${r.status}: ${String(r.stderr).slice(0, 200)}` }
  const ro = JSON.parse(r.stdout).find((a) => a.id === 'ro')
  return { rules: ro?.permissions }
}
const probe = spawnSync(inv.cmd, ['--version'], { encoding: 'utf8', timeout: 30_000 })
const available = !probe.error && probe.status === 0
const skip = !available && process.env.OPENCODE_REQUIRED !== '1' ? 'opencode binary not available' : false

test('the opencode binary is available when required', { skip: !(process.env.OPENCODE_REQUIRED === '1') }, () => assert.equal(available, true))

test('RESOLVED: the ro agent is default-deny with only read/grep/glob allowed', { skip }, () => {
  const { rules, unavailable } = resolve()
  assert.ok(rules, `could not resolve rules: ${unavailable}`)
  assert.deepEqual(checkPolicy(rules, prot), [])
  // spot checks stated explicitly so a regression names itself
  assert.equal(effective(rules, 'shell', 'git push'), 'deny')
  assert.equal(effective(rules, 'webfetch', 'https://example.com'), 'deny')
  assert.equal(effective(rules, 'read', '.env'), 'deny')
  assert.equal(effective(rules, 'read', 'C:/Users/admin/.config/opencode/service.json'), 'deny')
  assert.equal(effective(rules, 'external_directory', 'C:/Users/admin/*'), 'deny')
  assert.equal(effective(rules, 'read', 'docs/agents/PROTOCOL.md'), 'allow')
})

test('RESOLVED: project-controlled config does not load under the runner environment', { skip }, () => {
  const fx = mkdtempSync(join(tmpdir(), 'oc-fx-'))
  spawnSync('git', ['init', '-q', fx])
  writeFileSync(join(fx, 'opencode.json'), JSON.stringify({ agent: { projagent: { mode: 'primary', description: 'FROM-PROJECT' } } }))
  const agentsWith = (env) => JSON.parse(spawnSync(inv.cmd, ['debug', 'agents', '--standalone'], { cwd: fx, input: '', encoding: 'utf8', timeout: 120_000, windowsHide: true, env, maxBuffer: 16e6 }).stdout).map((x) => x.id)
  const hardened = childEnv(process.env, inv.env)
  const control = childEnv(process.env, Object.fromEntries(Object.entries(inv.env).filter(([k]) => k !== 'OPENCODE_DISABLE_PROJECT_CONFIG')))
  assert.ok(agentsWith(control).includes('projagent'), 'control: without the flag the project agent loads (fixture is effective)')
  assert.ok(!agentsWith(hardened).includes('projagent'), 'with the flag the project agent must not load')
  assert.equal(HARDENING_ENV.OPENCODE_DISABLE_PROJECT_CONFIG, '1'); assert.equal(HARDENING_ENV.OPENCODE_DISABLE_CLAUDE_CODE, '1'); assert.equal(HARDENING_ENV.OPENCODE_DISABLE_FREE_MODELS, '1')
  assert.equal(inv.env.OPENCODE_DISABLE_CLAUDE_CODE, '1', 'the runner passes the Claude-instruction/skill switch')
})

test('checkPolicy catches weakened policies (negative controls)', () => {
  const good = [{ action: '*', resource: '*', effect: 'deny' }, { action: 'read', resource: '*', effect: 'allow' }, { action: 'read', resource: '.env', effect: 'deny' }, { action: 'read', resource: '.env*', effect: 'deny' },
    { action: 'read', resource: '*.env', effect: 'deny' }, { action: 'read', resource: '**/.env*', effect: 'deny' }, { action: 'read', resource: '**/*.pem', effect: 'deny' },
    { action: 'read', resource: '**/*.key', effect: 'deny' }, { action: 'read', resource: '**/id_rsa*', effect: 'deny' }, { action: 'read', resource: '**/service.json', effect: 'deny' },
    { action: 'grep', resource: '*', effect: 'allow' }, { action: 'glob', resource: '*', effect: 'allow' }]
  assert.deepEqual(checkPolicy(good, []), [])
  const bad = (rules) => assert.notDeepEqual(checkPolicy(rules, []), [])
  bad([{ action: '*', resource: '*', effect: 'allow' }, ...good.slice(1)])                       // default-allow
  bad([...good, { action: 'shell', resource: '*', effect: 'allow' }])                            // a tool re-allowed
  bad([...good, { action: 'generate_image', resource: '*', effect: 'allow' }])                   // unexpected tool
  bad([...good, { action: '*', resource: '*', effect: 'allow' }])                                // wildcard allow last
  bad(good.filter((r) => r.resource !== '**/service.json'))                                      // missing secret denial
  bad(good.filter((r) => r.action !== 'grep'))                                                   // grep missing
  bad([...good, { action: 'external_directory', resource: '*', effect: 'ask' }])                 // ask is not deny
  bad(good.slice(1))                                                                             // no default-deny
  assert.deepEqual(checkPolicy(good, ['data']).length > 0, true, 'protected dir without deny rule is flagged')
})
