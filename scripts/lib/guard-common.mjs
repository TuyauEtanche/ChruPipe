// Shared pieces of the guard rules (git, gh, edit paths). Pure; no I/O.
// A decision is { decision: 'allow' | 'ask' | 'deny', reason, explicit? }.
//   allow          : no opinion, the normal permission flow continues
//   allow+explicit : a routine operation the rules fully understood; the hook pre-authorizes it
export const RANK = { allow: 0, ask: 1, deny: 2 };
export const ALLOW = { decision: 'allow', reason: '' };
export const OK = (reason = '') => ({ decision: 'allow', reason, explicit: true });
export const ask = (reason) => ({ decision: 'ask', reason });
export const deny = (reason) => ({ decision: 'deny', reason });

/** Merge two decisions: deny > ask > allow. Explicit only survives if both sides are explicit. */
export function worse(a, b) {
  if (RANK[a.decision] !== RANK[b.decision]) return RANK[b.decision] > RANK[a.decision] ? b : a;
  if (a.decision === 'allow') return a.explicit && b.explicit ? a : { ...ALLOW };
  return a;
}

/**
 * Allowlist option parser. Options not in noVal/withVal are reported in `bad` (callers ask).
 * `--` stops parsing and is reported as bad (it introduces pathspecs). Attached short values (-bfoo) are bad.
 */
export function parseOpts(rest, noVal, withVal = new Set()) {
  const pos = [];
  const opts = {};
  let bad = null;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '--') { bad ??= '--'; break; }
    if (!a.startsWith('-') || a === '-') { pos.push(a); continue; }
    const long = a.startsWith('--');
    const name = long ? a.split('=')[0] : a;
    if (withVal.has(name)) {
      if (long && a.includes('=')) opts[name] = a.slice(a.indexOf('=') + 1);
      else opts[name] = rest[++i] ?? '';
    } else if (noVal.has(name) && !(long && a.includes('='))) opts[name] = true;
    else bad ??= a;
  }
  return { pos, opts, bad };
}
