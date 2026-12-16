// Pure command analysis for scripts/git-guard.mjs (PreToolUse hook for Bash and PowerShell).
// decide(command) -> { decision: 'allow' | 'ask' | 'deny', reason }
// Deterministic; no I/O. Deny > ask > allow across all parts of a compound command.

const RANK = { allow: 0, ask: 1, deny: 2 };
const WRAPPERS = new Set(['command', 'sudo', 'env', 'time', 'nohup', 'exec', 'builtin', 'xargs']);
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'cmd', 'powershell', 'pwsh']);
const EVALS = new Set(['eval', 'iex', 'invoke-expression']);
const SHELL_RM = new Set(['rm', 'del', 'erase', 'rd', 'rmdir', 'ri', 'remove-item', 'unlink']);

const GLOBAL_WITH_ARG = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--super-prefix', '--config-env', '--attr-source']);
const GLOBAL_NO_ARG = new Set([
  '--no-pager', '-p', '--paginate', '--bare', '--no-replace-objects', '--literal-pathspecs', '--glob-pathspecs',
  '--noglob-pathspecs', '--icase-pathspecs', '--no-optional-locks', '--no-lazy-fetch', '--help', '--version', '-h', '-v',
]);
// Allowlist: only these read-only git forms run without asking. Everything else that invokes git asks (force push: deny).
const READ_ONLY = new Set([
  'status', 'log', 'diff', 'show', 'rev-parse', 'ls-files', 'ls-tree', 'ls-remote', 'cat-file', 'blame', 'grep',
  'describe', 'merge-base', 'shortlog', 'fetch', 'help', 'version',
]);
// Everyday writes that run without asking (owner decision 2026-12-15). Push is handled separately: force = deny, remote deletion = ask.
// Branch/tag deletion, reset, rebase, stash, worktree changes and config writes still ask.
const NORMAL_WRITE = new Set(['add', 'commit', 'pull', 'switch', 'checkout', 'merge', 'restore']);
// Options of otherwise read-only commands that write files or run programs.
const EXEC_OPT = /^--(output|open-files-in-pager|upload-pack|receive-pack|exec|ext-diff|config-env)(=|$)/;
const INDIRECT = new Set(['find', 'xargs', 'fd', 'fdfind', 'parallel', 'watch', 'timeout', 'nice', 'ionice', 'setsid', 'stdbuf', 'busybox', 'script', 'ssh']);
const ALIASERS = new Set(['alias', 'set-alias', 'new-alias', 'sal', 'function']);
const GIT_ENV_EXEC = /^GIT_(EXTERNAL_DIFF|PAGER|SSH|SSH_COMMAND|ASKPASS|EDITOR|SEQUENCE_EDITOR|PROXY_COMMAND|EXEC_PATH|CONFIG[A-Z_]*|SSH_VARIANT)=/;
const BRANCH_FLAGS = /^(-a|-r|-v|-vv|-l|--all|--remotes|--verbose|--list|--show-current|--contains|--no-contains|--merged|--no-merged|--points-at|--sort|--format|--column|--no-column|--color|--no-color|--abbrev|--no-abbrev|-i|--ignore-case)(=.*)?$/;
const BRANCH_FILTERS = new Set(['--contains', '--no-contains', '--merged', '--no-merged', '--points-at']);
const TAG_FLAGS = /^(-l|-n\d*|--list|--contains|--no-contains|--merged|--no-merged|--points-at|--sort|--format|--column|--no-column|--color|--no-color|-i|--ignore-case)(=.*)?$/;
const CONFIG_SCOPE = new Set(['--global', '--local', '--system', '--worktree', '--show-origin', '--show-scope', '--null', '-z', '--includes', '--no-includes']);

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

function worse(a, b) { return RANK[b.decision] > RANK[a.decision] ? b : a; }
const ALLOW = { decision: 'allow', reason: '' };
const ask = (reason) => ({ decision: 'ask', reason });
const deny = (reason) => ({ decision: 'deny', reason });

function forcePushArg(a) {
  return a === '--force' || a === '-f' || a.startsWith('--force') || /^-[a-zA-Z]*f[a-zA-Z]*$/.test(a) || a.startsWith('+') || /:\+/.test(a);
}

// Remote branch deletion: --delete, -d, --prune, or a ":branch" refspec.
function deleteRefArg(a) {
  return a === '--delete' || a === '-d' || a === '--prune' || /^:[^:]/.test(a);
}

function gitDecision(args, envExec = false) {
  let i = 0;
  let cfg = false;
  while (i < args.length && args[i].startsWith('-')) {
    const a = args[i];
    if (a === '-c' || a === '--config-env' || /^--config-env=/.test(a) || (/^-c.+/.test(a) && !a.startsWith('--'))) cfg = true;
    if (GLOBAL_WITH_ARG.has(a)) i += 2;
    else if (GLOBAL_NO_ARG.has(a) || /^--(git-dir|work-tree|namespace|super-prefix|config-env|exec-path|attr-source)=/.test(a) || a === '--exec-path') i += 1;
    else if (/^-[Cc].+/.test(a) && !a.startsWith('--')) i += 1; // -Cpath / -ckey=val attached form
    else return ask(`git with unrecognized global option ${a}`);
  }
  const sub = args[i];
  if (!sub) return ALLOW;
  const rest = args.slice(i + 1);
  if (sub === 'push') {
    const f = rest.find(forcePushArg);
    if (f !== undefined) return deny(`git push with force (${f}) is not allowed`);
    const d = rest.find(deleteRefArg);
    if (d !== undefined) return ask(`git push deleting a remote branch (${d}) needs the owner's OK`);
    if (cfg) return ask('git with -c/--config-env can set aliases or run programs; needs the owner\'s OK');
    if (envExec) return ask('git with a program-running GIT_* variable needs the owner\'s OK');
    return ALLOW;
  }
  if (cfg) return ask('git with -c/--config-env can set aliases or run programs; needs the owner\'s OK');
  if (envExec) return ask('git with a program-running GIT_* variable needs the owner\'s OK');
  if (readOnlyForm(sub, rest)) return ALLOW;
  if (NORMAL_WRITE.has(sub)) return ALLOW;
  return ask(`git ${sub} is not on the read-only allowlist; needs the owner's OK`);
}

function segmentDecision(tokens, depth, mentionsGit) {
  let t = tokens.slice();
  let envExec = false;
  for (;;) {
    if (t.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(t[0])) { if (GIT_ENV_EXEC.test(t[0])) envExec = true; t.shift(); continue; }
    break;
  }
  if (!t.length) return ALLOW;
  if (mentionsGit && /[$%]/.test(t[0])) return ask('command name comes from a variable and the command mentions git; needs the owner\'s OK');
  const exe0 = exeName(t[0]);
  if (INDIRECT.has(exe0) && t.slice(1).some((a) => /(^|[\\/\s=])git(\.exe)?(\s|$)/i.test(a))) return ask(`git reached indirectly through ${exe0}; needs the owner's OK`);
  if (mentionsGit && ALIASERS.has(exe0)) return ask(`${exe0} with git could create a git alias; needs the owner's OK`);
  for (;;) {
    if (t.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(t[0])) { if (GIT_ENV_EXEC.test(t[0])) envExec = true; t.shift(); continue; }
    if (t.length && WRAPPERS.has(exeName(t[0]))) { t.shift(); while (t.length && t[0].startsWith('-')) t.shift(); continue; }
    break;
  }
  if (!t.length) return ALLOW;
  if (mentionsGit && /[$%]/.test(t[0])) return ask('command name comes from a variable and the command mentions git; needs the owner\'s OK');
  const exe = exeName(t[0]);
  if (exe === 'git') return gitDecision(t.slice(1), envExec);
  if (SHELL_RM.has(exe)) return ask(`${t[0]} deletes files and needs the owner's OK`);
  if (EVALS.has(exe) && depth < 3) return decide(t.slice(1).join(' '), depth + 1);
  if (SHELLS.has(exe) && depth < 3) {
    const idx = t.findIndex((a, k) => k > 0 && /^(-c|-command|\/c|-lc|-ec)$/i.test(a));
    if (idx > 0 && t[idx + 1] !== undefined) return decide(t.slice(idx + 1).join(' '), depth + 1);
  }
  return ALLOW;
}

export function decide(command, depth = 0) {
  if (typeof command !== 'string' || !command.trim()) return ALLOW;
  const { segments, unparseable } = tokenize(command);
  const mentionsGit = /git/i.test(command);
  let result = ALLOW;
  for (const s of segments) result = worse(result, segmentDecision(s, depth, mentionsGit));
  if (unparseable && mentionsGit) result = worse(result, ask('command mentions git and could not be parsed safely'));
  return result;
}
