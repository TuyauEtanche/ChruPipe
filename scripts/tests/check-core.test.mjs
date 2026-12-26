import test from 'node:test';
import assert from 'node:assert/strict';
import { planPython, isFlaky, planFromChanges, parseNameStatus, parseJUnit, classifyBackend, evaluate, isKnownFailure, fullPlan, excerpt, ALL_SUITE_IDS } from '../lib/check-core.mjs';

const ch = (...paths) => paths.map((p) => ({ status: 'M', path: p }));
const ids = (p) => [...p.suites].sort();

test('frontend src code -> vitest related + tsc only', () => {
  const p = planFromChanges(ch('frontend/src/music/player.ts', 'frontend/src/App.tsx'));
  assert.deepEqual(ids(p), ['fe-tsc']);
  assert.deepEqual(p.related, ['frontend/src/music/player.ts', 'frontend/src/App.tsx']);
});
test('unsure frontend (config, css, deleted) -> full frontend', () => {
  assert.ok(planFromChanges(ch('frontend/package.json')).suites.has('fe-test'));
  assert.ok(planFromChanges(ch('frontend/package.json')).suites.has('fe-build'));
  const css = planFromChanges(ch('frontend/src/index.css'));
  assert.ok(css.suites.has('fe-test') && !css.suites.has('fe-build'));
  const del = planFromChanges([{ status: 'D', path: 'frontend/src/a.ts' }]);
  assert.ok(del.suites.has('fe-test') && del.related.length === 0);
});
test('podcast subset only when every change is under backend/src/test/**/podcast/**', () => {
  const p = planFromChanges(ch('backend/src/test/kotlin/com/chrupipe/podcast/YTest.kt', 'backend/src/test/kotlin/com/chrupipe/podcast/sub/ZTest.kt'));
  assert.deepEqual(ids(p), ['be-podcast']);
});
test('any backend/src/main change -> full backend, even in a podcast package', () => {
  assert.deepEqual(ids(planFromChanges(ch('backend/src/main/kotlin/com/chrupipe/services/youtube/RequestGate.kt'))), ['be-full']);
  assert.deepEqual(ids(planFromChanges(ch('backend/src/main/kotlin/com/chrupipe/podcast/X.kt'))), ['be-full']);
});
test('podcast test + main change -> full backend', () => {
  const p = planFromChanges(ch('backend/src/test/kotlin/com/chrupipe/podcast/YTest.kt', 'backend/src/main/kotlin/com/chrupipe/services/youtube/RequestGate.kt'));
  assert.deepEqual(ids(p), ['be-full']);
});
test('non-podcast backend test -> full backend', () => {
  assert.deepEqual(ids(planFromChanges(ch('backend/src/test/kotlin/com/chrupipe/HelpersTest.kt'))), ['be-full']);
});
test('backend build files and resources -> full backend', () => {
  assert.deepEqual(ids(planFromChanges(ch('backend/build.gradle.kts'))), ['be-full']);
  assert.deepEqual(ids(planFromChanges(ch('backend/src/test/resources/fixture.json'))), ['be-full']);
});
test('deploy, ci scripts, scripts mapping', () => {
  assert.deepEqual(ids(planFromChanges(ch('deploy/chrupipe-webhook.py'))), ['deploy-bashn', 'deploy-py', 'deploy-sh']);
  assert.deepEqual(ids(planFromChanges(ch('.github/scripts/branch-cleanup.sh'))), ['ci-cleanup']);
  assert.deepEqual(ids(planFromChanges(ch('scripts/check.mjs'))), ['scripts-test']);
});
test('e2e/ has no suite of its own, like screenshots/', () => {
  assert.equal(planFromChanges(ch('e2e/tests/pages.spec.ts', 'e2e/package.json')).suites.size, 0);
});
test('docs-only change runs nothing', () => {
  assert.equal(planFromChanges(ch('docs/X.md', 'README.md', '.claude/rules/a.md', 'CLAUDE.md')).suites.size, 0);
});
test('unmapped path -> run everything', () => {
  const p = planFromChanges(ch('docker-compose.yml', 'frontend/src/a.ts'));
  assert.deepEqual(ids(p), [...ALL_SUITE_IDS].sort());
  assert.equal(p.related.length, 0);
  assert.ok(ids(planFromChanges(ch('.github/workflows/build_check.yml'))).includes('be-full'));
});
test('--full plan is everything', () => assert.equal(fullPlan().suites.size, ALL_SUITE_IDS.length));

test('name-status parsing incl. renames and untracked', () => {
  const c = parseNameStatus('M\ta.ts\nR100\told.ts\tnew.ts\nD\tgone.ts\n', ['u.ts', '']);
  assert.deepEqual(c.map((x) => `${x.status}:${x.path}`), ['M:a.ts', 'D:old.ts', 'A:new.ts', 'D:gone.ts', 'A:u.ts']);
});

const FEED = { cls: 'com.chrupipe.FeedAndDownloadsTest', name: 'phones get an MP4 without subtitles, the Downloads page an MKV with them' };
const LIB = { cls: 'com.chrupipe.LibraryApiTest', name: 'watching again moves a video to the top' };
const OTHER = { cls: 'com.chrupipe.Other', name: 'nope' };
const xml = `<testsuite name="a" tests="3" failures="1"><testcase name="${FEED.name}" classname="${FEED.cls}"><failure message="x">boom</failure></testcase><testcase name="ok" classname="com.x.A"/><testcase name="ok2" classname="com.x.B"></testcase></testsuite>`;
const OUT_FAIL1 = "> Task :test FAILED\n\n446 tests completed, 1 failed\n\nFAILURE: Build failed with an exception.\n* What went wrong:\nExecution failed for task ':test'.\n> There were failing tests.\n\nBUILD FAILED in 1m";
const OUT_FAIL2 = OUT_FAIL1.replace('1 failed', '2 failed');
const OUT_COMPILE = "> Task :compileKotlin FAILED\ne: file:///x/Foo.kt:3:1 Unresolved reference: bar\n\nFAILURE: Build failed with an exception.\n* What went wrong:\nExecution failed for task ':compileKotlin'.\nBUILD FAILED in 9s";
const OUT_OK = 'BUILD SUCCESSFUL in 40s';

test('JUnit parsing finds only failing cases', () => {
  const r = parseJUnit(xml);
  assert.equal(r.tests, 3);
  assert.deepEqual(r.failures, [FEED]);
});
test('FeedAndDownloadsTest is KNOWN on Windows only', () => {
  assert.ok(isKnownFailure(FEED, 'win32'));
  assert.ok(!isKnownFailure(FEED, 'linux'));
  assert.equal(classifyBackend({ exitCode: 1, tests: 446, failures: [FEED], output: OUT_FAIL1, platform: 'win32' }).status, 'KNOWN');
  assert.equal(classifyBackend({ exitCode: 1, tests: 446, failures: [FEED], output: OUT_FAIL1, platform: 'linux' }).status, 'FAIL');
});
test('known + another failure is FAIL; same class other test is FAIL', () => {
  assert.equal(classifyBackend({ exitCode: 1, tests: 446, failures: [FEED, OTHER], output: OUT_FAIL2, platform: 'win32' }).status, 'FAIL');
  assert.equal(classifyBackend({ exitCode: 1, tests: 446, failures: [{ cls: FEED.cls, name: 'another' }], output: OUT_FAIL1, platform: 'win32' }).status, 'FAIL');
});
test('LibraryApiTest ordering: never ignored; retry once; pass on retry -> PASS (flaky)', () => {
  assert.ok(isFlaky(LIB) && !isKnownFailure(LIB, 'win32'));
  const first = classifyBackend({ exitCode: 1, tests: 446, failures: [LIB], output: OUT_FAIL1, platform: 'linux' });
  assert.equal(first.status, 'RETRY');
  assert.ok(first.retry);
  const ok = classifyBackend({ exitCode: 1, tests: 446, failures: [LIB], output: OUT_FAIL1, platform: 'linux', retried: { exitCode: 0, failures: [] } });
  assert.equal(ok.status, 'PASS');
  assert.match(ok.counts, /flaky, passed on retry/);
  const bad = classifyBackend({ exitCode: 1, tests: 446, failures: [LIB], output: OUT_FAIL1, platform: 'linux', retried: { exitCode: 1, failures: [LIB] } });
  assert.equal(bad.status, 'FAIL');
});
test('flaky + known on Windows: retry, then PASS with the known failure still reported', () => {
  const args = { exitCode: 1, tests: 446, failures: [FEED, LIB], output: OUT_FAIL2, platform: 'win32' };
  assert.equal(classifyBackend(args).status, 'RETRY');
  assert.equal(classifyBackend({ ...args, retried: { exitCode: 0, failures: [] } }).status, 'PASS');
});
test('flaky + a real failure is FAIL immediately (no retry)', () => {
  const c = classifyBackend({ exitCode: 1, tests: 446, failures: [LIB, OTHER], output: OUT_FAIL2, platform: 'linux' });
  assert.equal(c.status, 'FAIL');
  assert.ok(!c.retry);
});
test('compile error / crash / BUILD FAILED with no matching test failures is FAIL, even with stale known failure', () => {
  assert.equal(classifyBackend({ exitCode: 1, tests: 0, failures: [], output: OUT_COMPILE, platform: 'win32' }).status, 'FAIL');
  assert.equal(classifyBackend({ exitCode: 1, tests: 0, failures: [], output: 'BUILD FAILED in 2s', platform: 'win32' }).status, 'FAIL');
  assert.equal(classifyBackend({ exitCode: 1, tests: 446, failures: [FEED], output: OUT_COMPILE, platform: 'win32' }).status, 'FAIL');
  // gradle says 2 failed but only 1 parsed (crash mid-run)
  assert.equal(classifyBackend({ exitCode: 1, tests: 446, failures: [FEED], output: OUT_FAIL2, platform: 'win32' }).status, 'FAIL');
});
test('clean run is PASS', () => {
  assert.equal(classifyBackend({ exitCode: 0, tests: 5, failures: [], output: OUT_OK, platform: 'win32' }).status, 'PASS');
});
test('python plan: python3 always, optional versions only in --full, version in id', () => {
  const have = { default: 'Python 3.14.4', '3.11': null, '3.12': 'Python 3.12.3', '3.13': null };
  assert.deepEqual(planPython(have, false), { runs: [{ id: 'deploy-py-3.14', cmd: 'python3' }], notRun: [] });
  const full = planPython(have, true);
  assert.deepEqual(full.runs.map((r) => r.id), ['deploy-py-3.14', 'deploy-py-3.12']);
  assert.deepEqual(full.notRun.map((r) => [r.id, r.required]), [['deploy-py-3.11', false], ['deploy-py-3.13', true]]);
  assert.match(full.notRun[0].reason, /3\.11/);
});
test('python plan: 3.13 required in --full only; 3.11/3.12 optional; NOT RUN of 3.13 fails the run', () => {
  const have = { default: 'Python 3.13.5', '3.11': null, '3.12': null, '3.13': 'Python 3.13.5' };
  assert.deepEqual(planPython(have, true).runs.map((r) => r.id), ['deploy-py-3.13']);
  assert.equal(planPython({ default: 'Python 3.14.4' }, false).notRun.length, 0);
  const miss = planPython({ default: 'Python 3.14.4' }, true).notRun;
  assert.equal(miss.find((r) => r.id === 'deploy-py-3.13').required, true);
  assert.equal(evaluate(miss.map((r) => ({ id: r.id, status: 'NOT_RUN', required: r.required }))).ok, false);
  assert.equal(evaluate(miss.filter((r) => r.id !== 'deploy-py-3.13').map((r) => ({ id: r.id, status: 'NOT_RUN', required: r.required }))).ok, true);
});
test('python plan: python3 missing is NOT RUN (required); duplicate version not run twice', () => {
  const none = planPython({ default: null, '3.11': 'Python 3.11.1' }, true);
  assert.deepEqual(none.notRun[0], { id: 'deploy-py', reason: 'python3 not found', required: true });
  const dup = planPython({ default: 'Python 3.12.3', '3.12': 'Python 3.12.3' }, true);
  assert.deepEqual(dup.runs.map((r) => r.id), ['deploy-py-3.12']);
});
test('evaluate: NOT RUN is never a pass; optional NOT RUN and KNOWN are ok', () => {
  assert.equal(evaluate([{ id: 'a', status: 'PASS' }, { id: 'b', status: 'NOT_RUN' }]).ok, false);
  assert.equal(evaluate([{ id: 'a', status: 'FAIL' }]).ok, false);
  assert.equal(evaluate([{ id: 'a', status: 'KNOWN' }, { id: 'b', status: 'NOT_RUN', required: false }, { id: 'c', status: 'PASS' }]).ok, true);
});
test('excerpt is capped and starts at the failure', () => {
  const text = Array.from({ length: 200 }, (_, i) => (i === 50 ? 'FAIL src/x.test.ts' : `line ${i}`)).join('\n');
  const e = excerpt(text, 40).split('\n');
  assert.equal(e.length, 40);
  assert.ok(e[1].startsWith('FAIL'));
});
