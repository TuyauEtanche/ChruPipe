// Pure command analysis for scripts/git-guard.mjs (PreToolUse hook for Bash and PowerShell).
// decide(command, ctx) -> { decision: 'allow' | 'ask' | 'deny', reason, explicit? }
// explicit = a routine operation the rules fully understand, which the hook pre-authorizes. Deny > ask > allow across all parts of a
// compound command; explicit survives only if every part is explicit (or a harmless cd). No I/O: repository facts (branch, staged files,
// dirty-file baseline, PR checks) come from `ctx` (scripts/lib/git-state.mjs); tests pass fakes.
// This is a safety net against mistakes and prompt injection, not a security boundary (see CLAUDE.md "Gotchas").
import { ALLOW, OK, ask, deny, worse, parseOpts } from './guard-common.mjs';
import { ghDecision } from './gh-guard-core.mjs';

const WRAPPERS = new Set(['command', 'sudo', 'env', 'time', 'nohup', 'exec', 'builtin', 'xargs']);
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'cmd', 'powershell', 'pwsh']);
const EVALS = new Set(['eval', 'iex', 'invoke-expression']);
const SHELL_RM = new Set(['rm', 'del', 'erase', 'rd', 'rmdir', 'ri', 'remove-item', 'unlink']);
const NEUTRAL = new Set(['cd', 'pushd', 'popd', 'set-location', 'sl', 'push-location', 'pop-location', 'chdir', 'true']);
// Commands that change the working directory. The hook only knows the directory it started in, so any git write in an invocation
// that contains one of these cannot have its paths or branch checked and asks.
const CWD_CHANGE = new Set(['cd', 'chdir', 'pushd', 'popd', 'set-location', 'sl', 'push-location', 'pop-location']);
const CWD_TOKEN = /^(cd|chdir|sl)(\.\.|[\\/])|^[a-z]:$/i; // cd.. / cd\ / cmd drive switch (D:)
const GIT_WRITES = ['push', 'add', 'commit', 'restore', 'checkout', 'switch', 'pull', 'merge'];

const GLOBAL_WITH_ARG = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--super-prefix', '--config-env', '--attr-source']);
const GLOBAL_NO_ARG = new Set([
  '--no-pager', '-p', '--paginate', '--bare', '--no-replace-objects', '--literal-pathspecs', '--glob-pathspecs',
  '--noglob-pathspecs', '--icase-pathspecs', '--no-optional-locks', '--no-lazy-fetch', '--help', '--version', '-h', '-v',
]);
// Allowlist: only these read-only git forms run without asking. Everything else that invokes git is decided per subcommand below or asks.
const READ_ONLY = new Set([
  'status', 'log', 'diff', 'show', 'rev-parse', 'ls-files', 'ls-tree', 'ls-remote', 'cat-file', 'blame', 'grep',
  'describe', 'merge-base', 'shortlog', 'fetch', 'help', 'version',
]);
// Options of otherwise read-only commands that write files or run programs.
const EXEC_OPT = /^--(output|open-files-in-pager|upload-pack|receive-pack|exec|ext-diff|config-env)(=|$)/;
const INDIRECT = new Set(['find', 'xargs', 'fd', 'fdfind', 'parallel', 'watch', 'timeout', 'nice', 'ionice', 'setsid', 'stdbuf', 'busybox', 'script', 'ssh']);
const ALIASERS = new Set(['alias', 'set-alias', 'new-alias', 'sal', 'function']);
const GIT_ENV_EXEC = /^GIT_(EXTERNAL_DIFF|PAGER|SSH|SSH_COMMAND|ASKPASS|EDITOR|SEQUENCE_EDITOR|PROXY_COMMAND|EXEC_PATH|CONFIG[A-Z_]*|SSH_VARIANT)=/;
const BRANCH_FLAGS = /^(-a|-r|-v|-vv|-l|--all|--remotes|--verbose|--list|--show-current|--contains|--no-contains|--merged|--no-merged|--points-at|--sort|--format|--column|--no-column|--color|--no-color|--abbrev|--no-abbrev|-i|--ignore-case)(=.*)?$/;
const BRANCH_FILTERS = new Set(['--contains', '--no-contains', '--merged', '--no-merged', '--points-at']);
const TAG_FLAGS = /^(-l|-n\d*|--list|--contains|--no-contains|--merged|--no-merged|--points-at|--sort|--format|--column|--no-column|--color|--no-color|-i|--ignore-case)(=.*)?$/;
const CONFIG_SCOPE = new Set(['--global', '--local', '--system', '--worktree', '--show-origin', '--show-scope', '--null', '-z', '--includes', '--no-includes']);

// Push policy: only feature/* branches on origin are pre-authorized. main and stable are reached through a PR (denied here).
const FEATURE_BRANCH = /^feature\/[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/;
const PROTECTED_BRANCHES = new Set(['main', 'stable']);

/** Neutral context for tests and for callers with no repository: clean tree, on a feature branch, no baseline conflicts. */
export const NEUTRAL_CTX = {
  state: () => ({ toplevel: '/repo', branch: 'feature/test', upstream: 'origin/feature/test', staged: [], pushDefault: null, remotePush: false }),
  baseline: () => ({ ok: true, reason: '', paths: [] }),
  rel: (p) => {
    const parts = [];
    for (const seg of p.replace(/\\/g, '/').split('/')) {
      if (seg === '' || seg === '.') continue;
      if (seg === '..') { if (!parts.length) return null; parts.pop(); } else parts.push(seg);
    }
    return parts.join('/');
  },
  fold: (s) => s,
  isBranch: (n) => /^(main|stable|feature\/[\w./-]+)$/.test(n),
  prFacts: () => null,
};

function listForm(rest, flagRe, filters) {
  // List forms have only known flags; bare names are allowed only as a --list pattern or a filter's value.
  let positional = false;
  let listing = false;
  for (const a of rest) {
    if (a.startsWith('-')) {
      if (!flagRe.test(a)) return false;
      if (a === '-l' || a === '--list' || filters.has(a.split('=')[0])) listing = true;
    } else positional = true;
  }
  return !positional || listing;
}

function readOnlyForm(sub, rest) {
  if (rest.some((a) => EXEC_OPT.test(a) || (sub === 'grep' && /^-O/.test(a)))) return false;
  if (READ_ONLY.has(sub)) return true;
  switch (sub) {
    case 'remote': return rest.length === 0 || (rest.length === 1 && /^(-v|--verbose)$/.test(rest[0])) || (rest[0] === 'get-url' && rest.slice(1).every((a) => !a.startsWith('-') || a === '--all' || a === '--push'));
    case 'branch': return listForm(rest, BRANCH_FLAGS, BRANCH_FILTERS);
    case 'tag': return listForm(rest, TAG_FLAGS, BRANCH_FILTERS);
    case 'stash': return rest[0] === 'list';
    case 'worktree': return rest[0] === 'list';
    case 'reflog': return rest.length === 0 || ['show', 'list'].includes(rest[0]) || !/^(expire|delete|exists)$/.test(rest[0]);
    case 'config': {
      const r = rest.filter((a) => !CONFIG_SCOPE.has(a));
      return ['--get', '--get-all', '--list', '-l'].includes(r[0]) && !r.some((a) => /^(--file|-f|--unset|--add|--replace-all|--edit|-e)/.test(a));
    }
    default: return false;
  }
}

/** Split a command into segments of unquoted tokens. Flags unparseable input (open quote, substitution). */
export function tokenize(cmd) {
  const segments = [];
  let seg = [];
  let tok = null;
  let quote = null;
  let unparseable = false;
  const endTok = () => { if (tok !== null) { seg.push(tok); tok = null; } };
  const endSeg = () => { endTok(); if (seg.length) segments.push(seg); seg = []; };

  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i];
    const n = cmd[i + 1];
    if (quote === "'") {
      if (c === "'") quote = null; else tok += c;
      continue;
    }
    if (quote === '"') {
      if (c === '"') quote = null;
      else if (c === '\\' && (n === '"' || n === '\\' || n === '$')) { tok += n; i++; }
      else if (c === '`') { unparseable = true; tok += c; }
      else if (c === '$' && n === '(') { unparseable = true; tok += c; }
      else tok += c;
      continue;
    }
    if (c === "'" || c === '"') { quote = c; tok ??= ''; continue; }
    if (c === '`') { unparseable = true; tok = (tok ?? '') + c; continue; }
    if (c === '$' && n === '(') { unparseable = true; tok = (tok ?? '') + c; continue; }
    if (c === '<' && n === '(') { unparseable = true; tok = (tok ?? '') + c; continue; }
    if (c === ' ' || c === '\t' || c === '\r') { endTok(); continue; }
    if (c === '\n' || c === ';' || c === '(' || c === ')' || c === '{' || c === '}') { endSeg(); continue; }
    if (c === '|') { if (n === '|') i++; endSeg(); continue; }
    if (c === '&') {
      if (n === '&') { i++; endSeg(); continue; }
      if (tok === null && seg.length === 0) continue; // PowerShell call operator at statement start
      endSeg();
      continue;
    }
    tok = (tok ?? '') + c;
  }
  if (quote) unparseable = true;
  endSeg();
  return { segments, unparseable };
}

function exeName(t) {
  return t.split(/[\\/]/).pop().toLowerCase().replace(/\.(exe|cmd|bat|ps1)$/, '');
}

function forcePushArg(a) {
  return a === '--force' || a === '-f' || a.startsWith('--force') || /^-[a-zA-Z]*f[a-zA-Z]*$/.test(a) || a.startsWith('+') || /:\+/.test(a);
}

// Remote branch deletion: --delete, -d, --prune, or a ":branch" refspec.
function deleteRefArg(a) {
  return a === '--delete' || a === '-d' || a === '--prune' || /^:[^:]/.test(a);
}

// ---- per-subcommand rules -------------------------------------------------------------------------------------------------

const BASELINE_HINT = 'files that were already modified before this feature started';

/** Does a repo-relative path (or directory) overlap anything in the dirty-file baseline? Returns the baseline path or null. */
function baselineOverlap(ctx, bl, rel) {
  const f = ctx.fold;
  const r = f(rel).replace(/\/+$/, '');
  return bl.paths.find((bp) => { const b = f(bp); return b === r || b.startsWith(`${r}/`); }) ?? null;
}

const ADD_OK = new Set(['-v', '--verbose', '-n', '--dry-run', '-N', '--intent-to-add']);
function addDecision(rest, ctx, redirected) {
  if (redirected) return ask('git add with -C/--git-dir/--work-tree: paths cannot be checked against the baseline; needs the owner\'s OK');
  const paths = [];
  let afterDD = false;
  for (const a of rest) {
    if (!afterDD && a === '--') { afterDD = true; continue; }
    if (!afterDD && a.startsWith('-')) {
      if (!ADD_OK.has(a)) return ask(`git add ${a} stages broadly, forces or is interactive; stage explicit file paths instead`);
      continue;
    }
    paths.push(a);
  }
  if (!paths.length) return ask('git add needs explicit file paths');
  const bl = ctx.baseline();
  if (!bl.ok) return ask(`git add: ${bl.reason}`);
  for (const p of paths) {
    if (/[*?[\]{}]/.test(p) || p.startsWith(':') || p === '-') return ask(`git add ${p}: globs and pathspec magic can stage unrelated files; name each file`);
    const r = ctx.rel(p);
    if (r === null) return ask(`git add ${p}: path is outside the repository`);
    if (r === '' || r === '.') return ask(`git add ${p}: stages the whole directory; name each file`);
    const hit = baselineOverlap(ctx, bl, r);
    if (hit) return ask(`git add ${p} would include ${hit}, one of the ${BASELINE_HINT}; stage only this feature's files or get the owner's OK`);
  }
  return OK('explicit paths, none pre-existing');
}

const COMMIT_BAD_LONG = new Set(['--all', '--amend', '--no-verify', '--include', '--only', '--patch', '--interactive', '--pathspec-from-file', '--fixup', '--squash', '--reset-author']);
const COMMIT_OK_LONG = new Set(['--no-edit', '--allow-empty', '--allow-empty-message', '--signoff', '--no-signoff', '--quiet', '--verbose', '--no-gpg-sign', '--edit', '--status', '--no-status', '--dry-run', '--short', '--porcelain']);
const COMMIT_VAL_LONG = new Set(['--message', '--file', '--author', '--date', '--cleanup', '--template', '--trailer', '--reuse-message', '--reedit-message']);
function commitDecision(rest, ctx, redirected) {
  if (redirected) return ask('git commit with -C/--git-dir/--work-tree: staged files cannot be checked; needs the owner\'s OK');
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '--') return ask('git commit with a pathspec commits working-tree content outside the index; needs the owner\'s OK');
    if (a.startsWith('--')) {
      const name = a.split('=')[0];
      if (COMMIT_BAD_LONG.has(name)) return ask(`git commit ${name} can include unstaged or rewritten work; needs the owner's OK`);
      if (COMMIT_VAL_LONG.has(name)) { if (!a.includes('=')) i++; continue; }
      if (COMMIT_OK_LONG.has(name)) continue;
      return ask(`git commit ${a} is not on the allowlist`);
    }
    if (a.startsWith('-') && a.length > 1) {
      for (let k = 1; k < a.length; k++) {
        const ch = a[k];
        if ('aniop'.includes(ch)) return ask(`git commit -${ch} can include unstaged work, skip hooks or is interactive; needs the owner's OK`);
        if ('mFcCt'.includes(ch)) { if (k === a.length - 1) i++; break; }
        if ('Su'.includes(ch)) break; // attached optional value
        if (!'qsve'.includes(ch)) return ask(`git commit ${a} is not on the allowlist`);
      }
      continue;
    }
    return ask('git commit with a pathspec commits working-tree content outside the index; needs the owner\'s OK');
  }
  const bl = ctx.baseline();
  if (!bl.ok) return ask(`git commit: ${bl.reason}`);
  const staged = ctx.state()?.staged;
  if (!staged) return ask('git commit: could not read the staged file list');
  for (const s of staged) {
    const hit = baselineOverlap(ctx, bl, s);
    if (hit) return ask(`git commit would include staged ${s}, one of the ${BASELINE_HINT}; unstage it or get the owner's OK`);
  }
  return OK('staged files are all new to this feature');
}

const RESTORE_OK = /^(--staged|-S|--quiet|-q|--progress|--no-progress|--source=.*)$/;
function restoreDecision(rest) {
  const opts = rest.filter((a) => a.startsWith('-') && a !== '--');
  if (opts.some((a) => !RESTORE_OK.test(a))) return ask('git restore with this option can discard working-tree changes; needs the owner\'s OK');
  if (!opts.some((a) => a === '--staged' || a === '-S')) return ask('git restore without --staged discards uncommitted work; needs the owner\'s OK');
  return OK('git restore --staged only unstages');
}

const SWITCH_NOVAL = new Set(['-q', '--quiet', '-t', '--track', '--no-track', '--guess', '--no-guess']);
function checkoutDecision(rest, ctx, redirected) {
  if (redirected) return ask('git checkout with -C/--git-dir/--work-tree: branch cannot be verified; needs the owner\'s OK');
  const { pos, opts, bad } = parseOpts(rest, SWITCH_NOVAL, new Set(['-b']));
  if (bad) return ask(`git checkout ${bad} can discard or overwrite uncommitted work; needs the owner's OK`);
  if ('-b' in opts) {
    if (!opts['-b'] || opts['-b'].startsWith('-') || pos.length > 1) return ask('git checkout -b with unexpected arguments');
    return OK('new branch');
  }
  if (pos.length !== 1) return ask('git checkout needs exactly one branch name');
  if (!ctx.isBranch(pos[0])) return ask(`git checkout ${pos[0]}: not an existing branch, so it may be a file path that discards changes; needs the owner's OK`);
  return OK('switch to an existing branch');
}

function switchDecision(rest, ctx, redirected) {
  if (redirected) return ask('git switch with -C/--git-dir/--work-tree: needs the owner\'s OK');
  const { pos, opts, bad } = parseOpts(rest, SWITCH_NOVAL, new Set(['-c', '--create']));
  if (bad) return ask(`git switch ${bad} can discard or overwrite uncommitted work; needs the owner's OK`);
  const create = '-c' in opts || '--create' in opts;
  if (create) {
    const name = opts['-c'] ?? opts['--create'];
    if (!name || name.startsWith('-') || pos.length > 1) return ask('git switch -c with unexpected arguments');
    return OK('new branch');
  }
  if (pos.length !== 1) return ask('git switch needs exactly one branch name');
  return OK('switch to a branch');
}

function pullDecision(rest) {
  const { opts, bad } = parseOpts(rest, new Set(['--ff-only', '-q', '--quiet', '-v', '--verbose', '--no-edit', '--no-rebase']));
  if (bad) return ask(`git pull ${bad} can rebase, autostash or rewrite work; needs the owner's OK`);
  if (!opts['--ff-only']) return ask('git pull without --ff-only can merge or rebase depending on config; use `git pull --ff-only`');
  return OK('fast-forward only');
}

function mergeDecision(rest, ctx, redirected) {
  if (redirected) return ask('git merge with -C/--git-dir/--work-tree: the target repository cannot be verified; needs the owner\'s OK');
  const { pos, opts, bad } = parseOpts(rest, new Set(['--ff-only', '-q', '--quiet', '-v', '--verbose', '--no-edit']));
  if (bad) return ask(`git merge ${bad} needs the owner's OK`);
  if (pos.length !== 1) return ask('git merge needs exactly one source ref');
  const branch = ctx.state()?.branch;
  if (branch?.startsWith('feature/') && pos[0] === 'origin/main') {
    return OK('sync origin/main into the current feature branch; this does not update main or stable');
  }
  return ask('git merge is pre-authorized only for `git merge origin/main` while on a feature/* branch; protected branches receive changes through an owner-authorized PR merge');
}

const PUSH_OK_OPT = /^(--set-upstream|--quiet|--verbose|--no-verify|--verify|--dry-run|--atomic|--no-atomic|--progress|--thin|--no-thin|--porcelain|-[uqvn]+)$/;
function pushDecision(rest, ctx, redirected) {
  const f = rest.find(forcePushArg);
  if (f !== undefined) return deny(`git push with force (${f}) is not allowed`);
  const d = rest.find(deleteRefArg);
  if (d !== undefined) return ask(`git push deleting a remote branch (${d}) needs the owner's OK`);
  if (rest.includes('--mirror') || rest.includes('--all')) return deny('git push --all/--mirror would push main and stable too; push one feature branch');
  if (redirected) return ask('git push with -C/--git-dir/--work-tree: target cannot be resolved; needs the owner\'s OK');
  const opt = rest.find((a) => a.startsWith('-') && !PUSH_OK_OPT.test(a));
  if (opt !== undefined) return ask(`git push ${opt} is not on the allowlist (tags, receive-pack, repo and push options need the owner's OK)`);
  const pos = rest.filter((a) => !a.startsWith('-'));
  const remote = pos[0];
  const specs = pos.slice(1);
  if (remote !== undefined && remote !== 'origin') return ask(`git push to ${remote}: only origin is pre-authorized`);
  const st = ctx.state();
  if (!st) return ask('git push: could not read the repository state to resolve the target');
  if (st.remotePush) return ask('git push: remote.origin.push is configured, so the target cannot be resolved');

  let targets;
  if (specs.length) {
    targets = [];
    for (const spec of specs) {
      if (/[*?[]/.test(spec)) return ask(`git push ${spec}: glob refspecs cannot be resolved`);
      const i = spec.indexOf(':');
      let dst = i < 0 ? spec : spec.slice(i + 1);
      if (dst === '') return ask(`git push ${spec}: empty destination`);
      dst = dst.replace(/^refs\/heads\//, '');
      if (dst === 'HEAD') { if (!st.branch) return ask('git push HEAD from a detached HEAD cannot be resolved'); dst = st.branch; }
      targets.push(dst);
    }
  } else {
    if (st.pushDefault && !['simple', 'current'].includes(st.pushDefault)) return ask(`git push with push.default=${st.pushDefault} cannot be resolved`);
    if (!st.branch) return ask('git push from a detached HEAD cannot be resolved');
    let t = st.branch;
    if (remote === undefined && st.upstream) {
      const m = /^([^/]+)\/(.+)$/.exec(st.upstream);
      if (!m || m[1] !== 'origin') return ask(`git push: upstream ${st.upstream} is not on origin`);
      if (m[2] !== st.branch) return ask(`git push: upstream ${st.upstream} differs from branch ${st.branch}; name the target explicitly`);
      t = m[2];
    }
    targets = [t];
  }
  let result = OK('feature branch on origin');
  for (const t of targets) {
    if (PROTECTED_BRANCHES.has(t)) return deny(`git push to ${t} is not allowed: ${t} receives changes through a pull request that passes the required checks`);
    if (!FEATURE_BRANCH.test(t) || t.includes('..')) result = worse(result, ask(`git push to ${t}: only feature/* branches are pre-authorized`));
  }
  return result;
}

function gitDecision(args, ctx, envExec = false, cwdChanged = false) {
  let i = 0;
  let cfg = false;
  let redirected = false;
  while (i < args.length && args[i].startsWith('-')) {
    const a = args[i];
    if (a === '-c' || a === '--config-env' || /^--config-env=/.test(a) || (/^-c.+/.test(a) && !a.startsWith('--'))) cfg = true;
    if (a === '-C' || /^-C.+/.test(a) || /^--(git-dir|work-tree)(=|$)/.test(a)) redirected = true;
    if (GLOBAL_WITH_ARG.has(a)) i += 2;
    else if (GLOBAL_NO_ARG.has(a) || /^--(git-dir|work-tree|namespace|super-prefix|config-env|exec-path|attr-source)=/.test(a) || a === '--exec-path') i += 1;
    else if (/^-[Cc].+/.test(a) && !a.startsWith('--')) i += 1; // -Cpath / -ckey=val attached form
    else return ask(`git with unrecognized global option ${a}`);
  }
  const sub = args[i];
  if (!sub) return ALLOW;
  const rest = args.slice(i + 1);
  const writes = GIT_WRITES.includes(sub);
  if (writes && cwdChanged) {
    // Paths, branch and staged files are resolved from the hook's starting directory, which the command changes. Deny stays deny.
    const base = gitDecision(args, ctx, envExec, false);
    return base.decision === 'deny' ? base : ask(`git ${sub} in a command that changes the working directory (cd/pushd/Set-Location): paths and branch cannot be checked; run it from the repository without cd, or get the owner's OK`);
  }
  if (writes || readOnlyForm(sub, rest)) {
    if (cfg) return ask('git with -c/--config-env can set aliases or run programs; needs the owner\'s OK');
    if (envExec) return ask('git with a program-running GIT_* variable needs the owner\'s OK');
  }
  switch (sub) {
    case 'push': return pushDecision(rest, ctx, redirected);
    case 'add': return addDecision(rest, ctx, redirected);
    case 'commit': return commitDecision(rest, ctx, redirected);
    case 'restore': return restoreDecision(rest);
    case 'checkout': return checkoutDecision(rest, ctx, redirected);
    case 'switch': return switchDecision(rest, ctx, redirected);
    case 'pull': return pullDecision(rest);
    case 'merge': return mergeDecision(rest, ctx, redirected);
    default: break;
  }
  if (cfg) return ask('git with -c/--config-env can set aliases or run programs; needs the owner\'s OK');
  if (envExec) return ask('git with a program-running GIT_* variable needs the owner\'s OK');
  if (readOnlyForm(sub, rest)) return OK('read-only git');
  return ask(`git ${sub} is not on the read-only allowlist; needs the owner's OK`);
}

function stripPrefix(tokens) {
  const t = tokens.slice();
  for (;;) {
    if (t.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(t[0])) { t.shift(); continue; }
    if (t.length && WRAPPERS.has(exeName(t[0]))) { t.shift(); while (t.length && t[0].startsWith('-')) t.shift(); continue; }
    return t;
  }
}

/** Does this invocation change the working directory anywhere, including inside recognized shell wrappers and eval? */
function containsCd(command, depth = 0) {
  if (typeof command !== 'string' || !command.trim()) return false;
  for (const seg of tokenize(command).segments) {
    const t = stripPrefix(seg);
    if (!t.length) continue;
    if (CWD_CHANGE.has(exeName(t[0])) || CWD_TOKEN.test(t[0])) return true;
    if (depth < 3) {
      const exe = exeName(t[0]);
      if (EVALS.has(exe) && containsCd(t.slice(1).join(' '), depth + 1)) return true;
      if (SHELLS.has(exe)) {
        const idx = t.findIndex((a, k) => k > 0 && /^(-c|-command|\/c|-lc|-ec)$/i.test(a));
        if (idx > 0 && t[idx + 1] !== undefined && containsCd(t.slice(idx + 1).join(' '), depth + 1)) return true;
      }
    }
  }
  return false;
}

const BASELINE_WRITES = new Set(['bind', 'rebind', 'replace']);
function segmentDecision(tokens, ctx, depth, mentionsGit, cwdChanged) {
  let t = tokens.slice();
  let envExec = false;
  for (;;) {
    if (t.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(t[0])) { if (GIT_ENV_EXEC.test(t[0])) envExec = true; t.shift(); continue; }
    break;
  }
  if (!t.length) return ALLOW;
  if (mentionsGit && /[$%]/.test(t[0])) return ask('command name comes from a variable and the command mentions git/gh; needs the owner\'s OK');
  const exe0 = exeName(t[0]);
  if (INDIRECT.has(exe0) && t.slice(1).some((a) => /(^|[\\/\s=])(git|gh)(\.exe)?(\s|$)/i.test(a))) return ask(`git/gh reached indirectly through ${exe0}; needs the owner's OK`);
  if (mentionsGit && ALIASERS.has(exe0)) return ask(`${exe0} with git could create a git alias; needs the owner's OK`);
  for (;;) {
    if (t.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(t[0])) { if (GIT_ENV_EXEC.test(t[0])) envExec = true; t.shift(); continue; }
    if (t.length && WRAPPERS.has(exeName(t[0]))) { t.shift(); while (t.length && t[0].startsWith('-')) t.shift(); continue; }
    break;
  }
  if (!t.length) return ALLOW;
  if (mentionsGit && /[$%]/.test(t[0])) return ask('command name comes from a variable and the command mentions git/gh; needs the owner\'s OK');
  const exe = exeName(t[0]);
  if (exe === 'git') return gitDecision(t.slice(1), ctx, envExec, cwdChanged);
  if (exe === 'gh') { const g = ghDecision(t.slice(1), ctx); return cwdChanged && g.explicit && /^(PR targeting|required checks)/.test(g.reason) ? ask('gh pr create/merge in a command that changes the working directory: the repository cannot be verified; needs the owner\'s OK') : g; }
  if (SHELL_RM.has(exe)) return ask(`${t[0]} deletes files and needs the owner's OK`);
  if (EVALS.has(exe) && depth < 3) return decideAt(t.slice(1).join(' '), ctx, depth + 1, cwdChanged);
  if (SHELLS.has(exe) && depth < 3) {
    const idx = t.findIndex((a, k) => k > 0 && /^(-c|-command|\/c|-lc|-ec)$/i.test(a));
    if (idx > 0 && t[idx + 1] !== undefined) return decideAt(t.slice(idx + 1).join(' '), ctx, depth + 1, cwdChanged);
  }
  if (NEUTRAL.has(exe)) return OK('directory change');
  if (exe === 'node' && t.some((x) => /git-guard-baseline/.test(x)) && t.some((x) => BASELINE_WRITES.has(x.toLowerCase()))) return ask('changing the dirty-file baseline (bind/rebind/replace) changes which session and which files are protected; needs the owner\'s OK');
  return ALLOW;
}

function decideAt(command, ctx, depth, cwdChanged) {
  if (typeof command !== 'string' || !command.trim()) return ALLOW;
  const { segments, unparseable } = tokenize(command);
  const mentionsGit = /git|\bgh\b/i.test(command);
  let result = null;
  for (const s of segments) {
    const d = segmentDecision(s, ctx, depth, mentionsGit, cwdChanged);
    result = result ? worse(result, d) : d;
  }
  result ??= ALLOW;
  if (unparseable && mentionsGit) result = worse(result, ask('command mentions git/gh and could not be parsed safely'));
  return result;
}

export function decide(command, ctx = NEUTRAL_CTX) {
  return decideAt(command, ctx, 0, containsCd(command));
}
