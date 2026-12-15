// Pure parsing for scripts/repo-state.mjs (git output -> state). No I/O.

/** `git status --porcelain=v1 -b` output -> { branch, upstream, ahead, behind, staged, modified, untracked } */
export function parseStatus(text) {
  const s = { branch: null, upstream: null, ahead: 0, behind: 0, staged: 0, modified: 0, untracked: 0 };
  for (const line of text.split(/\r?\n/)) {
    if (!line) continue;
    if (line.startsWith('## ')) {
      const h = line.slice(3);
      if (h.startsWith('No commits yet on ')) { s.branch = h.slice(18); continue; }
      if (h.startsWith('HEAD (no branch)')) { s.branch = '(detached)'; continue; }
      const m = /^(.+?)(?:\.\.\.(\S+?))?(?: \[(.*)\])?$/.exec(h);
      s.branch = m[1];
      s.upstream = m[2] ?? null;
      const a = /ahead (\d+)/.exec(m[3] ?? '');
      const b = /behind (\d+)/.exec(m[3] ?? '');
      s.ahead = a ? Number(a[1]) : 0;
      s.behind = b ? Number(b[1]) : 0;
      if (m[3] === 'gone') s.upstream = `${s.upstream} (gone)`;
      continue;
    }
    const x = line[0];
    const y = line[1];
    if (x === '?' && y === '?') s.untracked++;
    else {
      if (x !== ' ' && x !== '?' && x !== '!') s.staged++;
      if (y !== ' ' && y !== '?' && y !== '!') s.modified++;
    }
  }
  return s;
}

/** `git worktree list --porcelain` -> [{ path, branch|null, head }] */
export function parseWorktrees(text) {
  const out = [];
  let cur = null;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('worktree ')) { cur = { path: line.slice(9), branch: null, head: '' }; out.push(cur); }
    else if (cur && line.startsWith('HEAD ')) cur.head = line.slice(5, 12);
    else if (cur && line.startsWith('branch ')) cur.branch = line.slice(7).replace(/^refs\/heads\//, '');
    else if (cur && line === 'detached') cur.branch = '(detached)';
  }
  return out;
}

/** Build the (max 10) output lines. */
export function formatState({ status, head, stashes, locks, worktrees }) {
  const up = status.upstream ? `${status.upstream} ahead ${status.ahead} behind ${status.behind}` : 'none';
  const lines = [
    `branch: ${status.branch}`,
    `head: ${head}`,
    `upstream: ${up}`,
    `staged: ${status.staged}  modified: ${status.modified}  untracked: ${status.untracked}`,
    `stashes: ${stashes}`,
    `locks: ${locks.length ? locks.join(', ') : 'none'}`,
    `worktrees: ${worktrees.length}`,
  ];
  const room = 10 - lines.length;
  const wt = worktrees.map((w) => `  ${w.path} [${w.branch ?? '?'}] ${w.head}`);
  if (wt.length <= room) lines.push(...wt);
  else lines.push(...wt.slice(0, room - 1), `  +${wt.length - (room - 1)} more`);
  return lines;
}
