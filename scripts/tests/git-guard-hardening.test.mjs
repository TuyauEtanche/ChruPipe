import test from 'node:test';
import assert from 'node:assert/strict';
import { decide } from '../lib/git-guard-core.mjs';
import { ctx } from './guard-ctx.mjs';

// kind: 'ok' = explicit pre-authorization, 'ask', 'deny', 'silent' = allow with no opinion
const kind = (c, x = ctx()) => { const r = decide(c, x); return r.decision === 'allow' ? (r.explicit ? 'ok' : 'silent') : r.decision; };
const table = (name, rows, mk) => { for (const [cmd, want, why] of rows) test(`${name}: ${want} ${JSON.stringify(cmd)}`, () => assert.equal(kind(cmd, mk?.()), want, JSON.stringify(decide(cmd, mk?.()) ) + (why ?? ''))); };

// ---- destructive variants (each also wrapped) ----
const DISCARD = [
  'git restore a.txt', 'git restore .', 'git restore --worktree a', 'git restore -W a', 'git restore -SW a', 'git restore --staged --worktree a', 'git restore --source=HEAD~1 a',
  'git restore -p', 'git checkout -- .', 'git checkout -- a.txt', 'git checkout .', 'git checkout a.txt', 'git checkout -f main', 'git checkout --force main',
  'git checkout -B x origin/main', 'git checkout -b', 'git checkout --ours a', 'git checkout -p', 'git checkout main -- a', 'git checkout HEAD~1',
  'git switch -f main', 'git switch --force main', 'git switch --discard-changes main', 'git switch -C x', 'git switch --force-create x', 'git switch --detach HEAD~1',
  'git pull --rebase', 'git pull -r', 'git pull --rebase=true', 'git pull --autostash', 'git pull', 'git pull origin main',
  'git merge --abort', 'git merge main', 'git merge --squash x', 'git merge --no-ff x', 'git commit --amend', 'git commit --amend --no-edit', 'git reset --hard', 'git clean -fd', 'git stash',
];
for (const c of DISCARD) {
  for (const w of [c, `cd x && ${c}`, `bash -c "${c}"`, `sudo ${c}`, `env A=1 ${c}`, `git status; ${c}`, `& git.exe ${c.slice(4)}`]) {
    test(`discard asks: ${JSON.stringify(w)}`, () => assert.notEqual(kind(w), 'ok'), w);
    test(`discard not silent-allowed: ${JSON.stringify(w)}`, () => assert.ok(['ask', 'deny'].includes(kind(w)), `${w} -> ${kind(w)}`));
  }
}
test('git -C / --git-dir redirected writes ask', () => {
  for (const c of ['git -C ../other add a.ts', 'git -C ../other commit -m x', 'git --git-dir=x switch main', 'git -C x checkout main', 'git -C x push origin feature/x']) assert.equal(kind(c), 'ask', c);
});
test('-c config and program-running env asks even for routine ops', () => {
  for (const c of ['git -c core.hooksPath=x commit -m a', 'git -c alias.x=y add a.ts', 'GIT_SSH_COMMAND=x git push origin feature/x', 'GIT_EDITOR=x git commit -m a']) assert.equal(kind(c), 'ask', c);
});

// ---- broad staging ----
table('broad staging', [
  ['git add -A', 'ask'], ['git add --all', 'ask'], ['git add .', 'ask'], ['git add ./', 'ask'], ['git add :/', 'ask'], ['git add *', 'ask'], ['git add src/*.ts', 'ask'], ['git add -u', 'ask'], ['git add --update', 'ask'],
  ['git add -f a.ts', 'ask'], ['git add -p', 'ask'], ['git add -i', 'ask'], ['git add -e', 'ask'], ['git add', 'ask'], ['git add -- .', 'ask'], ['git add :(top)a', 'ask'], ['git add ../outside.txt', 'ask'],
  ['git add --pathspec-from-file=f', 'ask'], ['git add a.ts .', 'ask'], ['git add a.ts && git add -A', 'ask'],
  ['git commit -a -m x', 'ask'], ['git commit -am x', 'ask'], ['git commit -qam x', 'ask'], ['git commit --all -m x', 'ask'], ['git commit -a', 'ask'], ['git commit -nm x', 'ask'], ['git commit --no-verify -m x', 'ask'],
  ['git commit -m x file.ts', 'ask'], ['git commit -m x -- file.ts', 'ask'], ['git commit -o file.ts -m x', 'ask'], ['git commit -i f -m x', 'ask'], ['git commit -p', 'ask'], ['git commit --fixup HEAD', 'ask'],
]);
table('pre-existing files protected', [
  ['git add CLAUDE.md', 'ask'], ['git add ./CLAUDE.md', 'ask'], ['git add deploy', 'ask'], ['git add deploy/', 'ask'], ['git add deploy/chrupipe-rollback.sh', 'ask'], ['git add .github/scripts', 'ask'],
  ['git add .github', 'ask'], ['git add .github/scripts/branch-cleanup.sh', 'ask'], ['git add COMPARISON_TABLE.md', 'ask'], ['git add frontend/src/a.ts CLAUDE.md', 'ask'], ['git add frontend/../CLAUDE.md', 'ask'],
  ['git add deploy\\install-autoupdate.sh', 'ask'],
]);
test('pre-existing files protected: case folding follows ctx.fold', () => {
  const c = { ...ctx(), fold: (s) => s.toLowerCase() };
  assert.equal(kind('git add claude.md', c), 'ask');
});
test('commit asks when a pre-existing file is already staged', () => {
  assert.equal(kind('git commit -m x', ctx({ staged: ['frontend/src/a.ts', 'CLAUDE.md'] })), 'ask');
  assert.equal(kind('git commit -m x', ctx({ staged: ['deploy/install-autoupdate.sh'] })), 'ask');
  assert.equal(kind('git commit -m x', ctx({ staged: ['.github/scripts/screenshots_publish.py'] })), 'ask');
});
test('commit asks when staged list is unreadable', () => {
  const c = ctx(); c.state = () => ({ toplevel: '/repo', branch: 'feature/x', staged: null });
  assert.equal(kind('git commit -m x', c), 'ask');
});
test('add/commit ask without a usable baseline (missing, other repo, other session)', () => {
  for (const why of ['no baseline', 'different repository', 'another session']) {
    assert.equal(kind('git add a.ts', ctx({ baselineError: why })), 'ask');
    assert.equal(kind('git commit -m x', ctx({ baselineError: why })), 'ask');
  }
  assert.match(decide('git add a.ts', ctx({ baselineError: 'another session' })).reason, /another session/);
});

// ---- routine operations are pre-authorized ----
table('routine ok', [
  ['git add frontend/src/a.ts', 'ok'], ['git add frontend/src/a.ts backend/src/B.kt', 'ok'], ['git add -- frontend/src/a.ts', 'ok'], ['git add -v scripts/lib/x.mjs', 'ok'], ['git add deploy/tests/new_test.sh', 'ok'],
  ['git commit -m "fix: a b"', 'ok'], ['git commit -m "use -a flag"', 'ok'], ['git commit -F msg.txt', 'ok'], ['git commit -m x --signoff', 'ok'], ['git commit -sm x', 'ok'], ['git commit --message=x', 'ok'],
  ['git switch -c feature/z', 'ok'], ['git switch feature/y', 'ok'], ['git checkout feature/y', 'ok'], ['git checkout -b feature/z', 'ok'], ['git checkout main', 'ok'],
  ['git restore --staged a.ts', 'ok'], ['git restore -S a.ts', 'ok'], ['git pull --ff-only', 'ok'], ['git pull --ff-only origin main', 'ok'], ['git merge --ff-only main', 'ask'], ['git merge origin/main', 'ok'], ['git merge --ff-only origin/main', 'ok'],
  ['git status', 'ok'], ['git diff', 'ok'], ['git log --oneline -5', 'ok'], ['git fetch origin', 'ok'], ['cd frontend && git add src/a.ts', 'ask'], ['cd frontend && git status', 'ok'], ['git add frontend/src/a.ts && git commit -m x', 'ok'],
  ['npm test', 'silent'], ['git add frontend/src/a.ts && npm run evil', 'silent'], ['', 'silent'],
]);
test('commit with new-only staged files is ok', () => assert.equal(kind('git commit -m x', ctx({ staged: ['scripts/lib/a.mjs'] })), 'ok'));
test('checkout of a non-branch name asks (could be a file)', () => assert.equal(kind('git checkout package.json'), 'ask'));

// ---- push target resolution ----
const ON = (branch, upstream = null, extra = {}) => () => ctx({ branch, upstream, ...extra });
table('push from feature branch', [
  ['git push', 'ok'], ['git push -u origin feature/x', 'ok'], ['git push origin feature/x', 'ok'], ['git push origin HEAD', 'ok'], ['git push origin feature/x:feature/x', 'ok'], ['git push origin HEAD:feature/y', 'ok'],
  ['git push origin HEAD:refs/heads/feature/y', 'ok'], ['git push -u origin', 'ok'], ['git push --dry-run origin feature/x', 'ok'],
  ['git push origin main', 'deny'], ['git push origin HEAD:main', 'deny'], ['git push origin HEAD:refs/heads/main', 'deny'], ['git push origin feature/x:main', 'deny'], ['git push origin feature/x:stable', 'deny'],
  ['git push origin stable', 'deny'], ['git push origin feature/x main', 'deny'], ['git push origin main feature/x', 'deny'], ['git push --all', 'deny'], ['git push --all origin', 'deny'], ['git push --mirror', 'deny'],
  ['git push -f', 'deny'], ['git push --force-with-lease origin feature/x', 'deny'], ['git push origin +feature/x', 'deny'], ['git push origin feature/x:+main', 'deny'],
  ['git push --tags', 'ask'], ['git push origin --tags', 'ask'], ['git push --follow-tags', 'ask'], ['git push origin v1.0', 'ask'], ['git push origin tag v1', 'ask'],
  ['git push origin --delete feature/x', 'ask'], ['git push origin :feature/x', 'ask'], ['git push upstream feature/x', 'ask'], ['git push https://example.com/r.git feature/x', 'ask'],
  ['git push origin wip-a', 'ask'], ['git push origin claude/x', 'ask'], ['git push origin screenshots', 'ask'], ['git push origin test', 'ask'], ['git push origin feature/x:wip-a', 'ask'],
  ['git push origin feature/*', 'ask'], ['git push origin refs/tags/v1', 'ask'], ['git push origin HEAD:', 'ask'], ['git push --receive-pack=x origin feature/x', 'ask'], ['git push -o x origin feature/x', 'ask'],
  ['git push origin feature/../main', 'ask'],
], ON('feature/x'));
table('push resolved from branch state', [
  ['git push', 'deny'], ['git push origin HEAD', 'deny'], ['git push -u origin', 'deny'], ['git push origin', 'deny'],
], ON('main', 'origin/main'));
table('push resolved on stable', [['git push', 'deny'], ['git push origin HEAD', 'deny']], ON('stable', 'origin/stable'));
table('push with upstream on main from a feature branch', [
  ['git push', 'ask'], ['git push origin', 'ok'], ['git push origin HEAD', 'ok'],
], ON('feature/x', 'origin/main'));
table('push with upstream on another remote', [['git push', 'ask']], ON('feature/x', 'fork/feature/x'));
table('push from non-feature branch', [['git push', 'ask'], ['git push origin HEAD', 'ask'], ['git push origin feature/x', 'ok']], ON('wip-x', 'origin/wip-x'));
table('push from detached HEAD', [['git push', 'ask'], ['git push origin HEAD', 'ask'], ['git push origin feature/x', 'ok'], ['git push origin HEAD:main', 'deny']], ON(null));
table('push with push.default matching/upstream', [['git push', 'ask'], ['git push origin', 'ask']], ON('feature/x', null, { pushDefault: 'matching' }));
table('push with remote.origin.push configured', [['git push', 'ask'], ['git push origin feature/x', 'ask']], ON('feature/x', null, { remotePush: true }));
table('push default current/simple stays ok', [['git push', 'ok']], ON('feature/x', 'origin/feature/x', { pushDefault: 'simple' }));
test('push state unreadable asks', () => { const c = ctx(); c.state = () => null; assert.equal(kind('git push origin feature/x', c), 'ask'); });
test('push deny survives compound and wrappers', () => {
  for (const c of ['git add frontend/src/a.ts && git push origin main', 'bash -c "git push origin HEAD:main"', 'git status; git push origin feature/x:stable', 'echo ok && sudo git push origin stable']) assert.equal(kind(c), 'deny', c);
});

// ---- misc ----
test('baseline replace command asks', () => {
  assert.equal(kind('node scripts/git-guard-baseline.mjs replace --yes'), 'ask');
  assert.equal(kind('node scripts/git-guard-baseline.mjs verify'), 'silent');
});
test('explicit allow does not leak across an unknown segment', () => assert.equal(kind('git status && ./deploy/run.sh'), 'silent'));
test('ctx exceptions are not swallowed here (hook turns them into ask)', () => {
  const c = ctx(); c.state = () => { throw new Error('boom'); };
  assert.throws(() => decide('git push origin feature/x', c));
});


test('main-to-feature sync is allowed only from origin/main while on a feature branch', () => {
  assert.equal(kind('git merge origin/main', ctx({ branch: 'feature/work' })), 'ok');
  assert.equal(kind('git merge origin/main', ctx({ branch: 'main' })), 'ask');
  assert.equal(kind('git merge origin/main', ctx({ branch: 'stable' })), 'ask');
  assert.equal(kind('git merge feature/work', ctx({ branch: 'main' })), 'ask');
  assert.equal(kind('git merge stable', ctx({ branch: 'feature/work' })), 'ask');
  assert.equal(kind('git -C ../other merge origin/main', ctx({ branch: 'feature/work' })), 'ask');
  assert.equal(kind('git --git-dir=../other/.git merge origin/main', ctx({ branch: 'feature/work' })), 'ask');
});
