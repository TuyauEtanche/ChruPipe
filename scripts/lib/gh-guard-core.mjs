// GitHub CLI rules for the guard hook. ghDecision(args, ctx) -> decision (see guard-common.mjs).
// Allowed without asking: read-only inspection and `pr create --base main`.
// PR merges always ask for the owner's explicit authorization; passing required checks is necessary but not sufficient.
// Everything else (api writes, secrets, workflows, repo settings, branch protection, releases...) asks.
import { ALLOW, OK, ask, deny, parseOpts } from './guard-common.mjs';

export const REQUIRED_CHECKS = ['scripts', 'backend', 'frontend'];

const READ_ONLY = {
  pr: ['view', 'list', 'status', 'diff', 'checks'],
  run: ['list', 'view'],
  issue: ['list', 'view', 'status'],
  repo: ['view'],
  workflow: ['list', 'view'],
  release: ['list', 'view'],
  label: ['list'],
  auth: ['status'],
};
const REPO_OVERRIDE = /^(-R|--repo|--hostname)(=|$)|^-R.+/;

/** Pure: decide from raw PR facts. Returns { status: 'pass' | 'fail' | 'unknown', head, detail }. */
export function evaluatePr(facts) {
  if (!facts || !facts.view || !Array.isArray(facts.checks)) return { status: 'unknown', detail: 'could not read the PR or its checks' };
  const { view, checks } = facts;
  if (view.state !== 'OPEN') return { status: 'unknown', detail: `PR is ${view.state}` };
  if (view.baseRefName !== 'main') return { status: 'unknown', detail: `PR targets ${view.baseRefName}, not main` };
  const bad = [];
  for (const name of REQUIRED_CHECKS) {
    const runs = checks.filter((c) => c.name === name);
    if (!runs.length) bad.push(`${name}: missing`);
    else for (const r of runs) if (r.bucket !== 'pass') bad.push(`${name}: ${r.bucket}`);
  }
  if (bad.length) return { status: 'fail', detail: bad.join(', ') };
  return { status: 'pass', head: view.headRefOid, detail: '' };
}

const MERGE_NOVAL = new Set(['--squash', '-s', '--merge', '-m', '--rebase', '-r']);
const MERGE_VAL = new Set(['--match-head-commit', '--subject', '-t', '--body', '-b', '--body-file', '-F']);

function mergeDecision(rest, ctx) {
  const { pos, opts, bad } = parseOpts(rest, new Set([...MERGE_NOVAL, '--admin', '--auto', '--disable-auto', '--delete-branch', '-d']), MERGE_VAL);
  if (opts['--admin']) return deny('gh pr merge --admin bypasses branch protection and is not allowed');
  if (opts['--auto'] || opts['--disable-auto'] || opts['--delete-branch'] || opts['-d']) return ask('gh pr merge with --auto/--delete-branch needs the owner\'s OK');
  if (bad) return ask(`gh pr merge with ${bad} needs the owner's OK`);
  if (pos.length !== 1) return ask('gh pr merge needs exactly one explicit PR number, URL or branch');
  const ev = evaluatePr(ctx.prFacts?.(pos[0]) ?? null);
  if (ev.status === 'fail') return deny(`gh pr merge blocked: required checks are not all passing (${ev.detail})`);
  if (ev.status === 'unknown') return ask(`gh pr merge cannot be verified (${ev.detail}); needs the owner's OK`);
  if (opts['--match-head-commit'] !== ev.head) return ask(`checks pass on head ${ev.head}; add --match-head-commit ${ev.head} so the merge is pinned to the verified commit`);
  return ask(`required checks pass on ${ev.head}, but merging this PR advances protected branch ${ev.head ? 'main' : 'a protected branch'}; the owner must explicitly authorize the merge`);
}

function apiDecision(rest) {
  const noVal = new Set(['--paginate', '--slurp', '-i', '--include', '--silent', '--verbose']);
  const withVal = new Set(['-H', '--header', '--jq', '-q', '--template', '-t', '--cache']);
  let endpoint = null;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '-X' || a === '--method') { if ((rest[++i] ?? '').toUpperCase() !== 'GET') return ask('gh api with a non-GET method writes to GitHub; needs the owner\'s OK'); continue; }
    if (/^--method=get$/i.test(a)) continue;
    if (/^(-f|-F|--field|--raw-field|--input|-X)/.test(a) || a.startsWith('--method')) return ask('gh api with a body, field or method writes to GitHub; needs the owner\'s OK');
    if (withVal.has(a.split('=')[0])) { if (!a.includes('=')) i++; continue; }
    if (noVal.has(a)) continue;
    if (a.startsWith('-')) return ask(`gh api option ${a} is not on the read-only list`);
    if (endpoint !== null) return ask('gh api with several endpoints');
    endpoint = a;
  }
  if (!endpoint) return ask('gh api without an endpoint');
  if (/^\/?graphql/.test(endpoint)) return ask('gh api graphql can write; needs the owner\'s OK');
  return OK('read-only gh api GET');
}

export function ghDecision(args, ctx) {
  if (args.some((a) => REPO_OVERRIDE.test(a))) return ask('gh with -R/--repo/--hostname targets another repository; needs the owner\'s OK');
  const words = args.filter((a) => !a.startsWith('-'));
  const [cmd, sub] = words;
  if (!cmd) return args.every((a) => /^(--version|-h|--help)$/.test(a)) ? ALLOW : ask('gh with unrecognized options');
  if (cmd === 'version') return ALLOW;
  if (cmd === 'api') return apiDecision(args.slice(args.indexOf('api') + 1));
  if (cmd === 'pr' && sub === 'create') {
    const rest = args.slice(args.indexOf('create') + 1);
    let base = null;
    for (let i = 0; i < rest.length; i++) {
      if (rest[i] === '-B' || rest[i] === '--base') base = rest[++i];
      else if (/^--base=/.test(rest[i])) base = rest[i].slice(7);
      else if (/^-B.+/.test(rest[i])) base = rest[i].slice(2);
      else if (rest[i] === '--web' || rest[i] === '-w') return ask('gh pr create --web opens a browser; needs the owner\'s OK');
    }
    return base === 'main' ? OK('PR targeting main') : ask('gh pr create must say --base main explicitly');
  }
  if (cmd === 'pr' && sub === 'merge') return mergeDecision(args.slice(args.indexOf('merge') + 1), ctx);
  if (READ_ONLY[cmd]?.includes(sub)) return OK('read-only gh');
  return ask(`gh ${[cmd, sub].filter(Boolean).join(' ')} is not on the allowlist (writes, secrets, workflows, settings and protection changes need the owner's OK)`);
}
