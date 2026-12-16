import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { decide } from '../lib/git-guard-core.mjs';

const d = (c) => decide(c).decision;
const cases = [
  ['git -C ..\\x commit -m a', 'ask'],
  ['git -c user.name=x commit', 'ask'],
  ['cd x && git commit', 'allow'],
  ['GIT_DIR=.git git push -f', 'deny'],
  ['git push origin +main', 'deny'],
  ['git push --force-with-lease', 'deny'],
  ['git push origin main --force', 'deny'],
  ['git push -fu origin main', 'deny'],
  ['git push', 'allow'],
  ['& git.exe reset --hard', 'ask'],
  ['& "C:\\Program Files\\Git\\cmd\\git.exe" --no-pager commit -m x', 'allow'],
  ['git --git-dir=x --work-tree y checkout main', 'ask'],
  ['git status', 'allow'],
  ['git log --oneline -5', 'allow'],
  ['git rev-parse HEAD', 'allow'],
  ['git diff && git status | cat', 'allow'],
  ['echo "git commit"', 'allow'],
  ["echo 'git push -f'", 'allow'],
  ['git log --grep "git commit"', 'allow'],
  ['git status; git commit -m x', 'allow'],
  ['git status\ngit stash', 'ask'],
  ['git status || git push -f', 'deny'],
  ['git restore a.txt', 'ask'],
  ['git revert HEAD', 'ask'],
  ['git merge x', 'ask'], ['git rebase main', 'ask'], ['git cherry-pick abc', 'ask'], ['git am p.patch', 'ask'],
  ['git clean -fd', 'ask'], ['git update-ref -d refs/x', 'ask'], ['git switch x', 'allow'], ['git rm a', 'ask'],
  ['git tag -d v1', 'ask'], ['git tag', 'allow'], ['git tag v1', 'ask'],
  ['git worktree add ../x', 'ask'], ['git worktree remove ../x', 'ask'], ['git worktree move a b', 'ask'], ['git worktree list', 'allow'],
  ['git branch -d x', 'ask'], ['git branch -D x', 'ask'], ['git branch -m a b', 'ask'], ['git branch -M a b', 'ask'], ['git branch -f a b', 'ask'],
  ['git branch', 'allow'], ['git branch -a', 'allow'], ['git branch --show-current', 'allow'],
  ['rm -rf x', 'ask'], ['Remove-Item x -Recurse', 'ask'], ['del x', 'ask'], ['ls && rm x', 'ask'], ['ls', 'allow'],
  ['bash -c "git commit -m x"', 'allow'], ['powershell -Command "git push -f"', 'deny'], ['eval "git reset --hard"', 'ask'],
  ['sudo git commit', 'allow'], ['env FOO=1 git commit', 'allow'],
  ['echo $(git commit -m x)', 'ask'], ['echo "git `date`"', 'ask'], ['echo "git unterminated', 'ask'],
  // R5 allowlist
  ['git add -A', 'ask'], ['git pull', 'ask'], ['git apply x.patch', 'ask'], ['git filter-branch', 'ask'], ['git gc --prune=now', 'ask'],
  ['git config alias.c commit', 'ask'], ['git c -m x', 'ask'], ['find . -exec git rm {} \;', 'ask'], ['GIT=git; $GIT commit', 'ask'],
  ['GIT=git\n${GIT} commit', 'ask'], ['xargs git rm', 'ask'], ['xargs -I {} git add {}', 'ask'], ['$g = "git"; & $g commit', 'ask'], ['git commit "$(cat x)', 'ask'],
  ['git -c alias.s=status s', 'ask'], ['git config user.name x', 'ask'], ['git config --unset a', 'ask'], ['git config --global --list', 'allow'],
  ['git config --get user.name', 'allow'], ['git config --list', 'allow'], ['git config -l', 'allow'], ['git config --get-all a', 'allow'],
  ['git show HEAD', 'allow'], ['git ls-files', 'allow'], ['git ls-tree HEAD', 'allow'], ['git ls-remote origin', 'allow'], ['git cat-file -p HEAD', 'allow'],
  ['git blame a.js', 'allow'], ['git grep foo', 'allow'], ['git describe --tags', 'allow'], ['git merge-base a b', 'allow'], ['git shortlog -sn', 'allow'],
  ['git reflog', 'allow'], ['git reflog show', 'allow'], ['git reflog list', 'allow'], ['git reflog expire --all', 'ask'], ['git reflog delete HEAD@{1}', 'ask'],
  ['git fetch', 'allow'], ['git fetch origin', 'allow'], ['git remote', 'allow'], ['git remote -v', 'allow'], ['git remote get-url origin', 'allow'],
  ['git remote add x y', 'ask'], ['git remote remove x', 'ask'], ['git remote set-url a b', 'ask'],
  ['git branch -vv', 'allow'], ['git branch -r', 'allow'], ['git branch --list', 'allow'], ['git branch --list "f*"', 'allow'], ['git branch --contains HEAD', 'allow'],
  ['git branch newbranch', 'ask'], ['git branch -u origin/x', 'ask'], ['git branch --set-upstream-to=o/x', 'ask'],
  ['git tag -l', 'allow'], ['git tag --list "v*"', 'allow'], ['git tag -a v1 -m x', 'ask'],
  ['git stash list', 'allow'], ['git stash drop', 'ask'], ['git stash push', 'ask'], ['git worktree prune', 'ask'],
  ['git help', 'allow'], ['git version', 'allow'], ['git --version', 'allow'],
  ['git diff --output=x', 'ask'], ['git grep -O vim foo', 'ask'], ['git fetch --upload-pack=x', 'ask'], ['GIT_PAGER=evil git log', 'ask'],
  ['git fetch && git pull', 'ask'], ['git push -f', 'deny'], ['alias g=git', 'ask'],
  // push: normal allowed, force denied, remote deletion asks
  ['git push origin main', 'deny'], ['git push -u origin feature/x', 'allow'], ['git push origin --delete x', 'ask'],
  ['git push origin :x', 'ask'], ['git push -d origin x', 'ask'], ['git push --prune origin', 'ask'], ['git -c a=b push', 'ask'],
  ['npm test', 'allow'], ['', 'allow'],
];
for (const [cmd, want] of cases) test(`${want}: ${JSON.stringify(cmd)}`, () => assert.equal(d(cmd), want, decide(cmd).reason));

test('hook script output format (ask, deny, allow)', () => {
  const run = (command, tool = 'Bash') => spawnSync(process.execPath, ['scripts/git-guard.mjs'], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: { command } }),
    encoding: 'utf8',
  });
  const ask = run('git reset --hard');
  assert.equal(ask.status, 0);
  const a = JSON.parse(ask.stdout).hookSpecificOutput;
  assert.equal(a.hookEventName, 'PreToolUse');
  assert.equal(a.permissionDecision, 'ask');
  assert.match(a.permissionDecisionReason, /reset/);
  assert.equal(JSON.parse(run('git push --force', 'PowerShell').stdout).hookSpecificOutput.permissionDecision, 'deny');
  const ok = run('git status');
  assert.equal(ok.status, 0);
  assert.equal(JSON.parse(ok.stdout).hookSpecificOutput.permissionDecision, 'allow'); // read-only git is pre-authorized explicitly
  assert.equal(run('npm test').stdout, ''); // unknown programs: no opinion
  assert.equal(spawnSync(process.execPath, ['scripts/git-guard.mjs'], { input: JSON.stringify({ tool_name: 'Read', tool_input: {} }), encoding: 'utf8' }).stdout, '');
});
