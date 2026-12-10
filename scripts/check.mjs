#!/usr/bin/env node
// Runs the tests that matter for what changed against a base ref (default origin/test).
// Usage: node scripts/check.mjs [--base <ref>] [--full] [--plan]
//        node scripts/check.mjs --hook-tsc     (Stop hook: tsc when frontend/src has working-tree changes)
// Output: one line per suite, then only failure excerpts. Full logs: logs/<suite>.log
// Exit: 1 if any suite FAILs or a required suite is NOT RUN. KNOWN failures do not fail the run.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import {
  IS_WIN, sh, git, repoRoot, stripAnsi, writeLog, fmtMs, toWslPath, hasWsl, wslBash, toolVersion,
} from './lib/common.mjs';
import {
  planFromChanges, fullPlan, parseNameStatus, parseJUnit, classifyBackend, planPython, parseCounts, excerpt, evaluate, KNOWN_FAILURES, FLAKY_TESTS,
} from './lib/check-core.mjs';

const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const opt = (n, d) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);

const root = repoRoot();
if (!root) { console.error('not inside a git repository'); process.exit(2); }

const nodeMajor = Number(process.versions.node.split('.')[0]);
const feEnv = nodeMajor >= 22 ? { NODE_OPTIONS: '--no-experimental-webstorage' } : {};
let pnpmCmd;
function pnpm() {
  pnpmCmd ??= toolVersion('pnpm --version', path.join(root, 'frontend')) ? 'pnpm' : 'npx --no-install pnpm';
  return pnpmCmd;
}

// ---------- Stop hook mode ----------
if (flag('--hook-tsc')) {
  const st = git(['status', '--porcelain', '--', 'frontend/src'], root) ?? '';
  if (!st.trim()) process.exit(0);
  const fe = path.join(root, 'frontend');
  if (!existsSync(path.join(fe, 'node_modules'))) {
    console.error('tsc hook skipped: frontend/node_modules missing (run pnpm install in frontend)');
    process.exit(0);
  }
  const r = sh(`${pnpm()} tsc --noEmit`, { cwd: fe, env: feEnv });
  if (r.code !== 0) {
    console.error(`pnpm tsc --noEmit failed:\n${excerpt(stripAnsi(r.out), 60)}`);
    process.exit(2);
  }
  process.exit(0);
}

// ---------- Plan ----------
const base = opt('--base', 'origin/test');
let plan;
if (flag('--full')) plan = fullPlan();
else {
  if (git(['rev-parse', '--verify', '--quiet', base], root) === null) {
    console.error(`base ref not found: ${base} (run git fetch origin, or pass --base)`);
    process.exit(2);
  }
  const mb = git(['merge-base', 'HEAD', base], root)?.trim() || base;
  const diff = git(['diff', '--name-status', '--no-renames', mb], root) ?? '';
  const untracked = (git(['ls-files', '--others', '--exclude-standard'], root) ?? '').split(/\r?\n/);
  const changes = parseNameStatus(diff, untracked);
  plan = planFromChanges(changes);
  if (plan.related.length) plan.suites.add('fe-related');
  plan.changeCount = changes.length;
}

if (flag('--plan')) {
  console.log(`suites: ${[...plan.suites].join(', ') || '(none)'}`);
  if (plan.related.length) console.log(`related: ${plan.related.join(' ')}`);
  for (const n of plan.notes) console.log(`note: ${n}`);
  process.exit(0);
}

// ---------- Runners ----------
const results = [];
const excerpts = [];
function record(r, log) {
  results.push(r);
  if (log !== undefined) writeLog(root, `${r.id}.log`, log);
  if (r.status === 'FAIL' && log) excerpts.push(`--- ${r.id} (logs/${r.id}.log) ---\n${excerpt(stripAnsi(log))}`);
}
const notRun = (id, reason, required = true) => results.push({ id, status: 'NOT_RUN', reason, required, ms: 0 });

function simple(id, cmd, cwd, env, fallbackCounts = '') {
  const r = sh(cmd, { cwd, env });
  const text = stripAnsi(r.out);
  const counts = parseCounts(text) || (r.code === 0 ? fallbackCounts : '');
  record({ id, status: r.code === 0 ? 'PASS' : 'FAIL', counts: r.timedOut ? 'timed out' : counts, ms: r.ms }, text);
}

const feDir = path.join(root, 'frontend');
const feReady = existsSync(path.join(feDir, 'node_modules'));
function frontend(id, fn) {
  if (!feReady) return notRun(id, 'frontend/node_modules missing (run pnpm install in frontend)');
  fn();
}

const want = (id) => plan.suites.has(id);

if (want('fe-related') && plan.related.length) {
  frontend('fe-related', () => {
    const files = plan.related.map((f) => path.posix.relative('frontend', f));
    simple('fe-related', `${pnpm()} vitest related ${files.map((f) => `"${f}"`).join(' ')} --run`, feDir, feEnv);
  });
}
if (want('fe-test')) frontend('fe-test', () => simple('fe-test', `${pnpm()} test`, feDir, feEnv));
if (want('fe-tsc')) frontend('fe-tsc', () => simple('fe-tsc', `${pnpm()} tsc --noEmit`, feDir, feEnv, 'clean'));
if (want('fe-build')) frontend('fe-build', () => simple('fe-build', `${pnpm()} build`, feDir, feEnv, 'ok'));

function gradleRun(dir, filter) {
  const gradle = IS_WIN ? '.\\gradlew.bat' : 'sh gradlew';
  const t0 = Date.now() - 2000;
  const r = sh(`${gradle} cleanTest test --no-configuration-cache ${filter ? `--tests "${filter}"` : ''}`, { cwd: dir });
  const resDir = path.join(dir, 'build', 'test-results', 'test');
  let tests = 0;
  const failures = [];
  if (existsSync(resDir)) {
    for (const f of readdirSync(resDir).filter((x) => x.endsWith('.xml'))) {
      const fp = path.join(resDir, f);
      if (statSync(fp).mtimeMs < t0) continue;
      const j = parseJUnit(readFileSync(fp, 'utf8'));
      tests += j.tests;
      failures.push(...j.failures);
    }
  }
  return { r, tests, failures, output: stripAnsi(r.out) };
}

function backend(id, filter) {
  const dir = path.join(root, 'backend');
  if (!toolVersion('java -version 2>&1', dir)) return notRun(id, 'java not found (JDK 22 required)');
  const first = gradleRun(dir, filter);
  const base = { exitCode: first.r.code, tests: first.tests, failures: first.failures, output: first.output, platform: process.platform };
  let c = classifyBackend(base);
  let ms = first.r.ms;
  let log = first.output;
  if (c.retry) {
    // Flaky test failed: rerun only that test once.
    const f = c.flaky[0];
    const again = gradleRun(dir, `${f.cls}.${f.name}`);
    ms += again.r.ms;
    log += `\n\n=== RETRY ${f.cls}.${f.name} ===\n${again.output}`;
    c = classifyBackend({ ...base, retried: { exitCode: again.r.code, failures: again.failures } });
  }
  const known = c.known.map((k) => `${k.cls}: ${k.name}`).join('; ');
  record(
    { id, status: c.status, counts: c.counts + (known ? ` [${known}]` : ''), ms },
    `${log}\n\nFAILURES:\n${first.failures.map((f) => `${f.cls} :: ${f.name}`).join('\n')}`,
  );
  if (c.status === 'FAIL') {
    const lines = c.other.length ? c.other.slice(0, 20).map((f) => `FAILED ${f.cls} :: ${f.name}`).join('\n') : excerpt(log);
    excerpts[excerpts.length - 1] = `--- ${id} (logs/${id}.log) ---\n${c.counts}\n${lines}`;
  }
}
if (want('be-full')) backend('be-full', null);
else if (want('be-podcast')) backend('be-podcast', 'com.chrupipe.podcast.*');

// Linux-side suites (deploy tests, shell tests). On Windows they run in WSL.
const wsl = IS_WIN ? hasWsl() : false;
function linux(script) {
  return IS_WIN ? wslBash(`cd ${toWslPath(root)} && ${script}`) : sh(`bash -c ${JSON.stringify(script)}`, { cwd: root });
}
function linuxSuite(id, script, required = true) {
  if (IS_WIN && !wsl) return notRun(id, 'WSL not available (Linux tests need WSL)', required);
  const r = linux(script);
  const text = stripAnsi(r.out);
  record({ id, status: r.code === 0 ? 'PASS' : 'FAIL', counts: parseCounts(text) || (r.code === 0 ? 'ok' : ''), ms: r.ms }, text);
}

if (want('deploy-py')) {
  if (IS_WIN && !wsl) notRun('deploy-py', 'WSL not available (Python deploy tests need Linux)');
  else {
    const have = { default: null };
    const v = (cmd) => { const r = linux(`${cmd} --version`); return r.code === 0 ? r.out.trim() : null; };
    have.default = v('python3');
    if (flag('--full')) for (const x of ['3.11', '3.12', '3.13']) have[x] = v(`python${x}`);
    const pp = planPython(have, flag('--full'));
    for (const n of pp.notRun) notRun(n.id, n.reason + (IS_WIN ? ' in WSL' : ''), n.required);
    for (const run of pp.runs) linuxSuite(run.id, `${run.cmd} -m unittest discover deploy/tests`);
  }
}
if (want('deploy-sh')) linuxSuite('deploy-sh', 'bash deploy/tests/autoupdate-checks.test.sh');
if (want('deploy-bashn')) linuxSuite('deploy-bashn', 'for f in deploy/*.sh; do bash -n $f || exit 1; done');
if (want('ci-cleanup')) linuxSuite('ci-cleanup', 'bash .github/scripts/branch-cleanup.test.sh');
if (want('scripts-test')) simple('scripts-test', 'node --test scripts/tests/*.test.mjs', root);
if (flag('--full')) {
  if (IS_WIN && !wsl) notRun('shellcheck', 'WSL not available', false);
  else if (linux('command -v shellcheck').code !== 0) notRun('shellcheck', 'shellcheck not installed' + (IS_WIN ? ' in WSL' : ''), false);
  else linuxSuite('shellcheck', 'shellcheck -S warning deploy/*.sh .github/scripts/*.sh', false);
}

// ---------- Report ----------
const label = { PASS: 'PASS', FAIL: 'FAIL', KNOWN: 'KNOWN', NOT_RUN: 'NOT RUN' };
const lines = results.map((r) => {
  const tail = r.status === 'NOT_RUN'
    ? `${r.required === false ? '(optional) ' : ''}${r.reason}`
    : `${r.counts ?? ''}  (${fmtMs(r.ms)})`;
  return `${label[r.status].padEnd(8)}${r.id.padEnd(16)}${tail}`;
});
if (!results.length) lines.push('NO SUITES: nothing changed that needs tests');
const verdict = evaluate(results);
lines.push(verdict.ok ? 'RESULT: OK' : `RESULT: NOT OK (${verdict.failed.length} FAIL, ${verdict.notRun.length} NOT RUN)`);
const summary = lines.join('\n');
const body = excerpts.length ? `${summary}\n\n${excerpts.join('\n\n')}` : summary;
console.log(body);
writeLog(root, 'check-summary.txt', `${body}\n\nknown failures: ${KNOWN_FAILURES.map((k) => k.cls).join(', ')}\nbase: ${flag('--full') ? '(full)' : base}\n`);
process.exit(verdict.ok ? 0 : 1);
