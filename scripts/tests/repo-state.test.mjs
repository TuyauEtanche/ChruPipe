import test from 'node:test';
import assert from 'node:assert/strict';
import { parseStatus, parseWorktrees, formatState } from '../lib/repo-state-core.mjs';

test('parseStatus: branch, upstream, ahead/behind and counts', () => {
  const s = parseStatus('## feature/x...origin/test [ahead 2, behind 3]\nM  a.ts\n M b.ts\nMM c.ts\nA  d.ts\n?? e.ts\n?? f.ts\n D g.ts\nR  h.ts -> i.ts\n');
  assert.deepEqual(s, { branch: 'feature/x', upstream: 'origin/test', ahead: 2, behind: 3, staged: 4, modified: 3, untracked: 2 });
});
test('parseStatus: no upstream, detached, no commits', () => {
  assert.equal(parseStatus('## main\n').upstream, null);
  assert.equal(parseStatus('## HEAD (no branch)\n').branch, '(detached)');
  assert.equal(parseStatus('## No commits yet on dev\n').branch, 'dev');
  assert.equal(parseStatus('## a...origin/a [behind 1]\n').behind, 1);
  assert.equal(parseStatus('## a...origin/a [gone]\n').upstream, 'origin/a (gone)');
});
test('parseWorktrees', () => {
  const w = parseWorktrees('worktree F:/r\nHEAD 0875e1aaaaaaa\nbranch refs/heads/redesign/x\n\nworktree F:/r2\nHEAD 8468f97bbbbbb\ndetached\n');
  assert.deepEqual(w, [{ path: 'F:/r', branch: 'redesign/x', head: '0875e1a' }, { path: 'F:/r2', branch: '(detached)', head: '8468f97' }]);
});
test('formatState is at most 10 lines even with many worktrees', () => {
  const status = parseStatus('## b...origin/b\n');
  const worktrees = Array.from({ length: 12 }, (_, i) => ({ path: `p${i}`, branch: 'x', head: 'abc' }));
  const lines = formatState({ status, head: 'abc1234', stashes: 1, locks: ['.git/index.lock'], worktrees });
  assert.ok(lines.length <= 10);
  assert.match(lines.at(-1), /more/);
  assert.match(lines.join('\n'), /locks: .*index\.lock/);
});
