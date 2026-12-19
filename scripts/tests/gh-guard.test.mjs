import test from 'node:test';
import assert from 'node:assert/strict';
import { decide } from '../lib/git-guard-core.mjs';
import { evaluatePr } from '../lib/gh-guard-core.mjs';
import { ctx, prFacts } from './guard-ctx.mjs';

const HEAD = 'a'.repeat(40);
const kind = (c, x = ctx()) => { const r = decide(c, x); return r.decision === 'allow' ? (r.explicit ? 'ok' : 'silent') : r.decision; };
const table = (name, rows, mk) => { for (const [cmd, want] of rows) test(`${name}: ${want} ${JSON.stringify(cmd)}`, () => assert.equal(kind(cmd, mk?.()), want, JSON.stringify(decide(cmd, mk?.())))); };

table('read-only and PR creation', [
  ['gh pr view 12', 'ok'], ['gh pr list', 'ok'], ['gh pr checks 12', 'ok'], ['gh pr diff 12', 'ok'], ['gh pr status', 'ok'], ['gh run list', 'ok'], ['gh run view 1 --log', 'ok'], ['gh issue view 3', 'ok'], ['gh repo view', 'ok'],
  ['gh auth status', 'ok'], ['gh workflow list', 'ok'], ['gh workflow view build_check.yml', 'ok'], ['gh --version', 'silent'],
  ['gh pr create --base main --title t --body b', 'ok'], ['gh pr create -B main --fill', 'ok'], ['gh pr create --base=main --fill', 'ok'],
  ['gh pr create --fill', 'ask'], ['gh pr create --base stable --fill', 'ask'], ['gh pr create --base main --web', 'ask'], ['gh pr create -B stable', 'ask'],
]);
table('writes and settings stay approval-protected', [
  ['gh secret set X', 'ask'], ['gh secret list', 'ask'], ['gh variable set X', 'ask'], ['gh workflow run build_check.yml', 'ask'], ['gh workflow enable x', 'ask'], ['gh workflow disable x', 'ask'],
  ['gh repo edit --default-branch x', 'ask'], ['gh repo delete x --yes', 'ask'], ['gh repo rename y', 'ask'], ['gh ruleset create', 'ask'], ['gh release create v1', 'ask'],
  ['gh pr close 1', 'ask'], ['gh pr edit 1 --base stable', 'ask'], ['gh pr comment 1 -b x', 'ask'], ['gh pr review 1 --approve', 'ask'], ['gh pr ready 1', 'ask'], ['gh pr checkout 1', 'ask'],
  ['gh issue create', 'ask'], ['gh label create x', 'ask'], ['gh alias set x y', 'ask'], ['gh extension install x/y', 'ask'], ['gh auth login', 'ask'], ['gh config set x y', 'ask'],
  ['gh -R other/repo pr view 1', 'ask'], ['gh pr view 1 --repo other/repo', 'ask'], ['gh pr list --hostname ghe.example.com', 'ask'],
  ['gh nonsense', 'ask'],
]);
table('gh api', [
  ['gh api repos/TuyauEtanche/ChruPipe/branches/main/protection', 'ok'], ['gh api repos/o/r/commits/abc/check-runs --jq ".check_runs[].name"', 'ok'], ['gh api -X GET repos/o/r', 'ok'], ['gh api --method GET repos/o/r', 'ok'],
  ['gh api repos/o/r -H "Accept: application/json"', 'ok'], ['gh api repos/o/r --paginate', 'ok'],
  ['gh api -X PUT repos/o/r/branches/main/protection', 'ask'], ['gh api -X POST repos/o/r/issues', 'ask'], ['gh api --method DELETE repos/o/r/branches/x', 'ask'], ['gh api --method=PATCH repos/o/r', 'ask'], ['gh api -XPUT repos/o/r', 'ask'],
  ['gh api repos/o/r/issues -f title=x', 'ask'], ['gh api repos/o/r/issues -F a=b', 'ask'], ['gh api repos/o/r --field a=b', 'ask'], ['gh api repos/o/r --raw-field a=b', 'ask'], ['gh api repos/o/r --input body.json', 'ask'],
  ['gh api graphql -f query=x', 'ask'], ['gh api /graphql', 'ask'], ['gh api', 'ask'], ['gh api repos/o/r repos/o/s', 'ask'], ['gh api repos/o/r --hostname x', 'ask'], ['gh api repos/o/r --weird', 'ask'],
  ['gh api repos/o/r/actions/secrets/X -X PUT', 'ask'], ['gh api repos/o/r/rulesets -X POST -f name=x', 'ask'],
]);
test('gh reached indirectly or through shells', () => {
  assert.equal(kind('bash -c "gh secret set X"'), 'ask');
  assert.equal(kind('find . -exec gh api -X DELETE x ;'), 'ask');
  assert.equal(kind('xargs gh pr merge'), 'ask');
  assert.equal(kind('$g = "gh"; & $g secret set x'), 'ask');
  assert.equal(kind('echo "gh `date`"'), 'ask');
});

// ---- PR merge conditions ----
const merge = (extra = '', pr) => kind(`gh pr merge 12 --squash --match-head-commit ${HEAD}${extra}`, ctx({ pr }));
test('merge into main is pre-authorized when scripts, backend and frontend pass on the pinned head (decision 0007)', () => assert.equal(merge(), 'ok'));
test('merge blocked when any required check fails, is pending, cancelled, skipped or missing', () => {
  for (const name of ['scripts', 'backend', 'frontend']) {
    for (const bucket of ['fail', 'pending', 'cancel', 'skipping']) assert.equal(merge('', prFacts({ buckets: { [name]: bucket } })), 'deny', `${name}:${bucket}`);
    assert.equal(merge('', prFacts({ drop: [name] })), 'deny', `${name} missing`);
  }
});
test('non-required checks do not matter; duplicate runs must all pass', () => {
  const f = prFacts(); f.checks.push({ name: 'screenshots', bucket: 'fail' }, { name: 'publish', bucket: 'pending' });
  assert.equal(merge('', f), 'ok');
  f.checks.push({ name: 'backend', bucket: 'fail' });
  assert.equal(merge('', f), 'deny');
});
test('merge asks when the PR cannot be verified', () => {
  assert.equal(merge('', null), 'ask');
  assert.equal(merge('', { view: null, checks: [] }), 'ask');
  assert.equal(merge('', { view: { baseRefName: 'main', state: 'OPEN', headRefOid: HEAD }, checks: 'x' }), 'ask');
  assert.equal(merge('', prFacts({ base: 'stable' })), 'ask');
  assert.equal(merge('', prFacts({ state: 'MERGED' })), 'ask');
  assert.equal(merge('', prFacts({ state: 'CLOSED' })), 'ask');
});
test('merge must be pinned to the verified head (closes the check-then-merge race)', () => {
  assert.equal(kind('gh pr merge 12 --squash'), 'ask');
  assert.equal(kind(`gh pr merge 12 --squash --match-head-commit ${'b'.repeat(40)}`), 'ask');
  assert.equal(kind(`gh pr merge 12 --match-head-commit=${HEAD}`), 'ok'); // the = form pins the verified head too
});
test('merge variants that bypass or defer verification', () => {
  assert.equal(merge(' --admin'), 'deny');
  assert.equal(merge(' --auto'), 'ask');
  assert.equal(merge(' --delete-branch'), 'ask');
  assert.equal(merge(' -d'), 'ask');
  assert.equal(kind('gh pr merge'), 'ask');
  assert.equal(kind('gh pr merge --squash'), 'ask');
  assert.equal(kind('gh pr merge 12 13'), 'ask');
  assert.equal(kind(`gh pr merge 12 --match-head-commit ${HEAD} --weird`), 'ask');
  assert.equal(kind(`gh -R other/repo pr merge 12 --match-head-commit ${HEAD}`), 'ask');
});
test('evaluatePr facts', () => {
  assert.equal(evaluatePr(prFacts()).status, 'pass');
  assert.equal(evaluatePr(prFacts()).head, HEAD);
  assert.equal(evaluatePr(null).status, 'unknown');
  assert.match(evaluatePr(prFacts({ buckets: { backend: 'fail' } })).detail, /backend: fail/);
});
