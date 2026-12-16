import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { decide } from '../lib/git-guard-core.mjs';
import { ctx, BASELINE, prFacts } from './guard-ctx.mjs';

// Regression: `cd deploy && git add chrupipe-rollback.sh` used to be pre-authorized because the hook resolved paths from its
// starting directory. Any git write in an invocation that changes the working directory now asks (deny stays deny).
const kind = (c, x = ctx()) => { const r = decide(c, x); return r.decision === 'allow' ? (r.explicit ? 'ok' : 'silent') : r.decision; };
const table = (name, rows) => { for (const [cmd, want] of rows) test(`${name}: ${want} ${JSON.stringify(cmd)}`, () => assert.equal(kind(cmd), want, JSON.stringify(decide(cmd, ctx())))); };

table('exact bypasses', [
  ['cd deploy && git add chrupipe-rollback.sh', 'ask'],
  ['cd .github/scripts && git add branch-cleanup.sh', 'ask'],
  ['cd deploy; git add chrupipe-rollback.sh', 'ask'],
  ['cd .github/scripts; git add branch-cleanup.sh', 'ask'],
  ['cd deploy || git add chrupipe-rollback.sh', 'ask'],
  ['cd deploy & git add chrupipe-rollback.sh', 'ask'],
  ['cd deploy\ngit add chrupipe-rollback.sh', 'ask'],
  ['(cd deploy; git add install-autoupdate.sh)', 'ask'],
  ['{ cd deploy; git add install-autoupdate.sh; }', 'ask'],
]);
table('multiple and mixed directory changes', [
  ['cd a && cd b && git add x.ts', 'ask'], ['cd deploy && cd .. && git add CLAUDE.md', 'ask'], ['pushd deploy && git add chrupipe-rollback.sh && popd', 'ask'], ['pushd deploy; popd; git add frontend/src/a.ts', 'ask'],
  ['popd && git add x.ts', 'ask'], ['chdir deploy && git add f', 'ask'], ['env A=1 cd deploy && git add f', 'ask'], ['sudo cd deploy && git add f', 'ask'],
  ['cd.. && git add f', 'ask'], ['cd\\ && git add f', 'ask'], ['CD deploy && git add f', 'ask'], ['D: && git add f', 'ask'], ['cd deploy && git add f && cd .. && git commit -m x', 'ask'],
]);
table('PowerShell directory changes', [
  ['Set-Location deploy; git add chrupipe-rollback.sh', 'ask'], ['Set-Location -Path deploy; git add chrupipe-rollback.sh', 'ask'], ['sl deploy; git add chrupipe-rollback.sh', 'ask'],
  ['cd deploy; git add chrupipe-rollback.sh', 'ask'], ['Push-Location deploy; git add f; Pop-Location', 'ask'], ['set-location .github\\scripts; git add branch-cleanup.sh', 'ask'],
  ['Set-Location deploy; & git.exe add chrupipe-rollback.sh', 'ask'], ['Set-Location deploy\nif ($?) { git add chrupipe-rollback.sh }', 'ask'], ['Set-Location (Join-Path $PWD deploy); git add f', 'ask'],
]);
table('directory changes inside recognized wrappers', [
  ['bash -c "cd deploy && git add chrupipe-rollback.sh"', 'ask'], ["sh -c 'cd deploy; git commit -m x'", 'ask'], ['powershell -Command "Set-Location deploy; git add chrupipe-rollback.sh"', 'ask'],
  ['pwsh -c "sl deploy; git add f"', 'ask'], ['cmd /c "cd deploy && git add chrupipe-rollback.sh"', 'ask'], ['eval "cd deploy; git add chrupipe-rollback.sh"', 'ask'], ['iex "Set-Location deploy; git add f"', 'ask'],
  ['sudo bash -c "cd deploy && git add f"', 'ask'], ['bash -c "bash -c \'cd deploy && git add f\'"', 'ask'],
  ['cd deploy; bash -c "git add chrupipe-rollback.sh"', 'ask'], ['cd deploy && powershell -Command "git commit -m x"', 'ask'], ['eval "cd deploy"; git add chrupipe-rollback.sh', 'ask'],
  ['bash -c "cd deploy"; git add chrupipe-rollback.sh', 'ask'],
]);
table('git before versus after the directory change (both ask: the whole invocation is judged)', [
  ['git add frontend/src/a.ts && cd deploy', 'ask'], ['git add frontend/src/a.ts; cd deploy; git status', 'ask'], ['cd deploy && git status && git add frontend/src/a.ts', 'ask'],
  ['git status && cd deploy && git add f', 'ask'], ['git add frontend/src/a.ts && cd .. && git commit -m x', 'ask'],
]);
table('unparseable or ambiguous directory changes', [
  ['cd "deploy && git add chrupipe-rollback.sh', 'ask'], ['cd $(pwd)/deploy && git add chrupipe-rollback.sh', 'ask'], ['cd `pwd`/deploy; git add f', 'ask'], ['cd $dir; git add chrupipe-rollback.sh', 'ask'],
  ['$c deploy; git add chrupipe-rollback.sh', 'ask'], ['GIT=git; cd deploy; $GIT add f', 'ask'], ['cd <(echo deploy); git add f', 'ask'],
]);

const WRITES = ['git add frontend/src/a.ts', 'git commit -m x', 'git restore --staged a.ts', 'git checkout feature/x', 'git switch -c feature/z', 'git switch feature/y', 'git pull --ff-only', 'git merge --ff-only main', 'git push origin feature/x', 'git push'];
test('every pre-authorized git write asks after a directory change, in every separator and shell form', () => {
  for (const w of WRITES) {
    assert.equal(kind(w), 'ok', `precondition: ${w} is routine without cd`);
    for (const form of [`cd d && ${w}`, `cd d; ${w}`, `cd d || ${w}`, `pushd d && ${w}`, `Set-Location d; ${w}`, `sl d; ${w}`, `bash -c "cd d && ${w}"`, `cd d; bash -c "${w}"`, `${w}; cd d`])
      assert.equal(kind(form), 'ask', form);
  }
});
test('baseline files cannot be staged through any directory-change form without approval', () => {
  for (const b of BASELINE) {
    const dir = path.posix.dirname(b);
    const base = path.posix.basename(b);
    const cds = dir === '.' ? ['cd .'] : [`cd ${dir}`, `Set-Location ${dir}`, `pushd ${dir}`, `sl ${dir.replace(/\//g, '\\')}`];
    for (const cd of cds) for (const sep of [' && ', '; ', ' || ', ' & ', '\n']) {
      for (const w of [`git add ${base}`, `git add ./${base}`, `git add -- ${base}`]) {
        const c = `${cd}${sep}${w}`;
        assert.notEqual(kind(c), 'ok', c);
        assert.notEqual(kind(c), 'silent', c);
        assert.equal(kind(`bash -c "${c.replace(/\n/g, '; ').replace(/"/g, '')}"`), 'ask', c);
      }
    }
  }
});
test('deny is preserved after a directory change', () => {
  for (const c of ['cd d && git push origin main', 'cd d; git push origin HEAD:stable', 'Set-Location d; git push --force origin feature/x', 'bash -c "cd d && git push --mirror"']) assert.equal(kind(c), 'deny', c);
});
test('gh pr create/merge verify the repository, so they ask after a directory change; read-only gh does not', () => {
  const H = 'a'.repeat(40);
  assert.equal(kind(`gh pr merge 12 --squash --match-head-commit ${H}`, ctx({ pr: prFacts() })), 'ok');
  assert.equal(kind(`cd d && gh pr merge 12 --squash --match-head-commit ${H}`, ctx({ pr: prFacts() })), 'ask');
  assert.equal(kind('gh pr create --base main --fill'), 'ok');
  assert.equal(kind('cd d && gh pr create --base main --fill'), 'ask');
  assert.equal(kind('cd d && gh pr view 1'), 'ok');
  assert.equal(kind('cd d && gh pr checks 1'), 'ok');
});
table('read-only git and non-writes are preserved after cd', [
  ['cd deploy && git status', 'ok'], ['cd deploy; git diff', 'ok'], ['cd deploy && git log --oneline -5', 'ok'], ['Set-Location deploy; git show HEAD', 'ok'], ['pushd deploy && git ls-files && popd', 'ok'],
  ['cd deploy && git fetch origin', 'ok'], ['cd deploy && git branch --show-current', 'ok'], ['cd deploy && git rev-parse HEAD', 'ok'], ['cd deploy && git config --get user.name', 'ok'],
  ['cd deploy', 'ok'], ['cd deploy && npm test', 'silent'], ['cd deploy && ls', 'silent'],
  ['cd deploy && git reset --hard', 'ask'], ['cd deploy && git stash', 'ask'],
]);
table('no false positives: cd as an argument or inside text, not a command', [
  ['echo cd && git add frontend/src/a.ts', 'silent'], ['git commit -m "cd deploy"', 'ok'], ['git add frontend/src/cd.ts', 'ok'], ['git add frontend/src/a.ts && git commit -m "pushd"', 'ok'],
  ['git log --grep "cd x"', 'ok'], ['ls && git add frontend/src/a.ts', 'silent'], ['git add frontend/src/a.ts && git commit -m x', 'ok'],
]);
