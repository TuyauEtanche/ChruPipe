import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decide } from '../lib/git-guard-core.mjs';
import { ctx } from './guard-ctx.mjs';
import { bindBaseline, baselinePath } from '../lib/git-state.mjs';

// Real temp repositories (never the project's): CLI, hook script and lock/atomic-write behavior end to end.
const SCRIPTS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(SCRIPTS, 'git-guard-baseline.mjs');
const HOOK = path.join(SCRIPTS, 'git-guard.mjs');
const S1 = '11111111-2222-4333-8444-555555555555';
const S2 = '66666666-7777-4888-9999-aaaaaaaaaaaa';
const git = (cwd, ...a) => { const r = spawnSync('git', a, { cwd, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout; };

// Every temp folder is recorded and removed after this file's tests (best effort: a failed removal never fails a test).
const made = [];
const tmp = (prefix) => { const d = mkdtempSync(path.join(os.tmpdir(), prefix)); made.push(d); return d; };
after(() => { for (const d of made) { try { rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* left for the OS temp cleaner */ } } });

function repo({ dirty = true, init = true, origin = 'https://example.invalid/r.git' } = {}) {
  const d = tmp('bind-test-');
  git(d, 'init', '-q', '-b', 'main');
  git(d, 'config', 'user.email', 't@example.invalid'); git(d, 'config', 'user.name', 't'); git(d, 'config', 'commit.gpgsign', 'false');
  git(d, 'remote', 'add', 'origin', origin);
  writeFileSync(path.join(d, 'a.txt'), 'a\n');
  writeFileSync(path.join(d, 'pre.txt'), 'v1\n');
  git(d, 'add', '-A'); git(d, 'commit', '-qm', 'init');
  if (dirty) writeFileSync(path.join(d, 'pre.txt'), 'v2 dirty\n');
  if (init) cli(d, 'init');
  return d;
}
const cli = (cwd, ...a) => spawnSync(process.execPath, [CLI, ...a], { cwd, encoding: 'utf8' });
const bl = (d) => JSON.parse(readFileSync(baselinePath(d), 'utf8'));
const hook = (d, command, session_id) => {
  const input = { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: d };
  if (session_id !== undefined) input.session_id = session_id;
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify(input), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : null;
};
const kind = (o) => (o ? o.permissionDecision : 'none');

test('bind: unbound -> bound; entries, hashes, repo and version are preserved', () => {
  const d = repo(); const before = bl(d);
  assert.equal(before.sessionId, null);
  const r = cli(d, 'bind', '--session', S1.toUpperCase());
  assert.equal(r.status, 0, r.stderr);
  const after = bl(d);
  assert.equal(after.sessionId, S1);
  assert.ok(after.boundAt);
  assert.equal(after.version, 1);
  assert.deepEqual(after.entries, before.entries);
  assert.deepEqual(after.repo, before.repo);
  assert.equal(after.createdAt, before.createdAt);
});
test('bind: same session again is an idempotent success and rewrites nothing', () => {
  const d = repo(); cli(d, 'bind', '--session', S1);
  const text = readFileSync(baselinePath(d), 'utf8');
  const r = cli(d, 'bind', '--session', S1);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /no change/);
  assert.equal(readFileSync(baselinePath(d), 'utf8'), text);
});
test('bind: a different session is refused and the file is unchanged', () => {
  const d = repo(); cli(d, 'bind', '--session', S1);
  const text = readFileSync(baselinePath(d), 'utf8');
  const r = cli(d, 'bind', '--session', S2);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /already bound to another session/);
  assert.match(r.stderr, /rebind/);
  assert.equal(readFileSync(baselinePath(d), 'utf8'), text);
});
test('rebind: needs --yes; with it changes only the session; paths and hashes unchanged', () => {
  const d = repo(); cli(d, 'bind', '--session', S1);
  const before = bl(d);
  const no = cli(d, 'rebind', '--session', S2);
  assert.notEqual(no.status, 0);
  assert.match(no.stderr, /--yes/);
  assert.equal(bl(d).sessionId, S1);
  const yes = cli(d, 'rebind', '--session', S2, '--yes');
  assert.equal(yes.status, 0, yes.stderr);
  const after = bl(d);
  assert.equal(after.sessionId, S2);
  assert.deepEqual(after.entries, before.entries);
  assert.deepEqual(after.repo, before.repo);
  assert.equal(after.createdAt, before.createdAt);
  assert.equal(cli(d, 'rebind', '--session', S2, '--yes').status, 0, 'rebind to the same id is fine');
});
test('rebind can bind an unbound baseline too, but still needs --yes', () => {
  const d = repo();
  assert.notEqual(cli(d, 'rebind', '--session', S1).status, 0);
  assert.equal(cli(d, 'rebind', '--session', S1, '--yes').status, 0);
  assert.equal(bl(d).sessionId, S1);
});
test('invalid session ids are refused', () => {
  const d = repo(); const text = readFileSync(baselinePath(d), 'utf8');
  for (const id of ['', 'abc', 'not-a-uuid', S1.slice(1), `${S1}0`, S1.replace(/-/g, ''), '11111111-2222-9333-8444-555555555555', `${S1}\n`, '--yes']) {
    assert.notEqual(cli(d, 'bind', '--session', id).status, 0, JSON.stringify(id));
  }
  assert.notEqual(cli(d, 'bind').status, 0, 'missing --session');
  assert.notEqual(cli(d, 'bind', '--session').status, 0, 'missing value');
  assert.equal(bindBaseline(d, undefined).ok, false);
  assert.equal(readFileSync(baselinePath(d), 'utf8'), text);
});
test('repository identity mismatch is refused', () => {
  for (const mutate of [(b) => { b.repo.originUrl = 'https://other.invalid/x.git'; }, (b) => { b.repo.rootCommit = 'deadbeef'; }, (b) => { b.repo.toplevel = path.join(os.tmpdir(), 'elsewhere'); }]) {
    const d = repo(); const b = bl(d); mutate(b);
    writeFileSync(baselinePath(d), JSON.stringify(b));
    const text = readFileSync(baselinePath(d), 'utf8');
    const r = cli(d, 'bind', '--session', S1);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /different repository/);
    assert.equal(readFileSync(baselinePath(d), 'utf8'), text);
  }
});
test('missing and corrupt baselines are refused and not created or repaired', () => {
  const none = repo({ init: false });
  const r = cli(none, 'bind', '--session', S1);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /no baseline/);
  assert.equal(existsSync(baselinePath(none)), false);
  assert.equal(existsSync(`${baselinePath(none)}.lock`), false, 'lock released');
  const bad = repo();
  writeFileSync(baselinePath(bad), '{ not json');
  const r2 = cli(bad, 'bind', '--session', S1);
  assert.notEqual(r2.status, 0);
  assert.match(r2.stderr, /corrupt/);
  assert.equal(readFileSync(baselinePath(bad), 'utf8'), '{ not json');
  const wrong = repo(); writeFileSync(baselinePath(wrong), JSON.stringify({ version: 2, entries: [] }));
  assert.notEqual(cli(wrong, 'bind', '--session', S1).status, 0);
});
test('not a repository is refused', () => {
  const d = tmp('bind-norepo-');
  assert.notEqual(cli(d, 'bind', '--session', S1).status, 0);
});
test('unwritable baseline: refused, original intact, no temp or lock left', { skip: process.platform === 'win32' ? false : false }, () => {
  const d = repo(); const file = baselinePath(d); const text = readFileSync(file, 'utf8');
  const dir = path.dirname(file);
  // Make the replacement fail: a read-only baseline file (Windows) or read-only folder (POSIX; not enforced for root).
  if (process.platform === 'win32') chmodSync(file, 0o444); else chmodSync(dir, 0o555);
  try {
    if (process.platform !== 'win32' && process.getuid?.() === 0) return;
    const r = bindBaseline(d, S1, { lockWaitMs: 0 });
    assert.equal(r.ok, false, JSON.stringify(r));
  } finally {
    chmodSync(dir, 0o755); chmodSync(file, 0o644);
  }
  assert.equal(readFileSync(file, 'utf8'), text);
  assert.deepEqual(readdirSync(dir).filter((f) => f.includes('.tmp-') || f.endsWith('.lock')), []);
});
test('lock contention: a held lock refuses, is never stolen, and the baseline is unchanged', () => {
  const d = repo(); const file = baselinePath(d); const lock = `${file}.lock`; const text = readFileSync(file, 'utf8');
  writeFileSync(lock, JSON.stringify({ pid: 999999, host: os.hostname(), at: '2020-01-01T00:00:00.000Z' })); // very old, dead owner
  const r = bindBaseline(d, S1, { lockWaitMs: 100 });
  assert.equal(r.ok, false);
  assert.match(r.reason, /locked/);
  assert.match(r.reason, /delete /);
  assert.equal(existsSync(lock), true, 'an old lock is not removed automatically');
  assert.equal(readFileSync(file, 'utf8'), text);
  const viaCli = cli(d, 'bind', '--session', S1);
  assert.notEqual(viaCli.status, 0);
  assert.equal(existsSync(lock), true);
  // stale-lock recovery is a manual act by the owner; after it, bind works
  rmSync(lock);
  assert.equal(cli(d, 'bind', '--session', S1).status, 0);
  assert.equal(existsSync(lock), false);
});
test('an unreadable lock file still counts as held', () => {
  const d = repo(); const lock = `${baselinePath(d)}.lock`;
  writeFileSync(lock, 'garbage');
  assert.equal(bindBaseline(d, S1, { lockWaitMs: 0 }).ok, false);
  assert.equal(readFileSync(lock, 'utf8'), 'garbage');
});
test('concurrent bind: exactly one winner, valid JSON, no lock or temp files left', async () => {
  const d = repo(); const ids = [S1, S2, 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', 'bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee', 'cccccccc-bbbb-4ccc-8ddd-eeeeeeeeeeee', 'dddddddd-bbbb-4ccc-8ddd-eeeeeeeeeeee'];
  const results = await Promise.all(ids.map((id) => new Promise((resolve) => {
    const p = spawn(process.execPath, [CLI, 'bind', '--session', id], { cwd: d });
    p.on('close', (code) => resolve({ id, code }));
  })));
  const winners = results.filter((r) => r.code === 0);
  assert.equal(winners.length, 1, JSON.stringify(results));
  assert.equal(bl(d).sessionId, winners[0].id);
  assert.deepEqual(readdirSync(path.dirname(baselinePath(d))).filter((f) => f.includes('.tmp-') || f.endsWith('.lock')), []);
});
test('concurrent bind of the same id: every call succeeds and the file is valid', async () => {
  const d = repo();
  const codes = await Promise.all([1, 2, 3, 4].map(() => new Promise((resolve) => { const p = spawn(process.execPath, [CLI, 'bind', '--session', S1], { cwd: d }); p.on('close', resolve); })));
  assert.ok(codes.every((c) => c === 0), JSON.stringify(codes));
  assert.equal(bl(d).sessionId, S1);
});
test('compatibility: older records (no boundAt, uppercase id, extra fields) still load and bind', () => {
  const d = repo(); const b = bl(d); b.sessionId = S1.toUpperCase(); b.extra = { keep: true }; delete b.boundAt;
  writeFileSync(baselinePath(d), JSON.stringify(b, null, 2));
  assert.equal(kind(hook(d, 'git add a.txt', S1)), 'allow');
  assert.equal(cli(d, 'bind', '--session', S1).status, 0, 'same id, different case: idempotent');
  assert.equal(bl(d).extra.keep, true);
});

// ---- the hook: no implicit binding, fail closed ----
test('hook: unbound baseline asks for git add and git commit and does not bind', () => {
  const d = repo(); const text = readFileSync(baselinePath(d), 'utf8');
  for (const c of ['git add a.txt', 'git commit -m x']) {
    const o = hook(d, c, S1);
    assert.equal(kind(o), 'ask', c);
    assert.match(o.permissionDecisionReason, /not bound/);
  }
  assert.equal(readFileSync(baselinePath(d), 'utf8'), text, 'the hook never writes the baseline');
  assert.equal(bl(d).sessionId, null);
});
test('hook: missing session id asks even when the baseline is bound', () => {
  const d = repo(); cli(d, 'bind', '--session', S1);
  const o = hook(d, 'git add a.txt');
  assert.equal(kind(o), 'ask');
  assert.match(o.permissionDecisionReason, /no session id/);
  assert.equal(kind(hook(d, 'git add a.txt', null)), 'ask');
  assert.equal(kind(hook(d, 'git add a.txt', '')), 'ask');
});
test('hook: matching session allowed; mismatched session asks; baseline paths still protected', () => {
  const d = repo(); cli(d, 'bind', '--session', S1);
  assert.equal(kind(hook(d, 'git add a.txt', S1)), 'allow');
  assert.equal(kind(hook(d, 'git add a.txt', S1.toUpperCase())), 'allow');
  const o = hook(d, 'git add a.txt', S2);
  assert.equal(kind(o), 'ask');
  assert.match(o.permissionDecisionReason, /another session/);
  const pre = hook(d, 'git add pre.txt', S1);
  assert.equal(kind(pre), 'ask');
  assert.match(pre.permissionDecisionReason, /pre.txt/);
});
test('hook: git add / commit never claim an unbound baseline, whoever stages first', () => {
  const d = repo();
  hook(d, 'git add a.txt', S1); hook(d, 'git commit -m x', S2); hook(d, 'git add a.txt', S2);
  assert.equal(bl(d).sessionId, null);
  assert.equal(kind(hook(d, 'git add a.txt', S2)), 'ask');
});
test('hook: staged baseline file blocks commit for the bound session, not for others (they ask anyway)', () => {
  const d = repo(); cli(d, 'bind', '--session', S1);
  git(d, 'add', 'pre.txt');
  assert.equal(kind(hook(d, 'git commit -m x', S1)), 'ask');
});
test('hook: other operations are unaffected by the binding state', () => {
  const d = repo();
  assert.equal(kind(hook(d, 'git push origin main', S1)), 'deny');
  assert.equal(kind(hook(d, 'git status', undefined)), 'allow');
  assert.equal(kind(hook(d, 'git add -A', S1)), 'ask');
});

// ---- approval protection for bind / rebind / replace (pure rule) ----
const BASE = 'node scripts/git-guard-baseline.mjs';
const ask = (c) => decide(c, ctx()).decision === 'ask';
test('bind, rebind and replace ask, including wrappers; read-only subcommands do not', () => {
  const cmds = [];
  for (const sub of [`bind --session ${S1}`, `rebind --session ${S1} --yes`, 'replace --yes', 'replace']) {
    for (const w of ['', 'cd scripts && ', 'bash -c "', 'sudo ', 'env A=1 ', 'eval "', 'sh -c \'', 'git status; ']) {
      const close = w.endsWith('"') ? '"' : w.endsWith("'") ? "'" : '';
      cmds.push(`${w}${BASE} ${sub}${close}`);
    }
    cmds.push(`node "./scripts/git-guard-baseline.mjs" ${sub}`, `node scripts\\git-guard-baseline.mjs ${sub}`, `node scripts/git-guard-baseline.mjs --session ${S1} ${sub.split(' ')[0]}`, `node scripts/git-guard-baseline.mjs ${sub.toUpperCase()}`);
  }
  for (const c of cmds) assert.equal(ask(c), true, c);
  for (const c of [`${BASE} show`, `${BASE} verify`, `bash -c "${BASE} show"`]) assert.equal(ask(c), false, c);
});
test('hook script: bind/rebind/replace ask through the real hook for Bash and PowerShell', () => {
  const d = repo();
  for (const c of [`${BASE} bind --session ${S1}`, `${BASE} rebind --session ${S1} --yes`, `${BASE} replace --yes`, `bash -c "${BASE} bind --session ${S1}"`]) {
    assert.equal(kind(hook(d, c, S1)), 'ask', c);
  }
  assert.equal(bl(d).sessionId, null);
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'PowerShell', tool_input: { command: `& node scripts/git-guard-baseline.mjs bind --session ${S1}` }, cwd: d, session_id: S1 }), encoding: 'utf8' });
  assert.equal(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision, 'ask');
});
test('replace clears the binding (init/replace store an unbound baseline atomically)', () => {
  const d = repo(); cli(d, 'bind', '--session', S1);
  assert.notEqual(cli(d, 'replace').status, 0);
  assert.equal(bl(d).sessionId, S1);
  assert.equal(cli(d, 'replace', '--yes').status, 0);
  assert.equal(bl(d).sessionId, null);
  assert.notEqual(cli(d, 'init').status, 0, 'init never replaces an existing baseline');
  assert.deepEqual(readdirSync(path.dirname(baselinePath(d))).filter((f) => f.includes('.tmp-') || f.endsWith('.lock')), []);
});
