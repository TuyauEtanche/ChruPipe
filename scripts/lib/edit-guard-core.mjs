// Edit/Write path rules for the guard hook. editDecision(toolName, toolInput, ctx) -> decision (see guard-common.mjs).
//   deny : secrets, .git internals, protected data directories
//   ask  : infrastructure, deployment, CI, security and configuration paths, dependency manifests and lockfiles, the guard itself
//   allow+explicit : a pure version bump in frontend/package.json or backend/build.gradle.kts
//   otherwise no opinion (static allow rules in .claude/settings.json cover ordinary source paths)
import { ALLOW, OK, ask, deny, worse } from './guard-common.mjs';

const DENY_DIRS = ['data/', 'downloads/', 'backups/'];
const ASK_PREFIXES = ['.github/', 'deploy/', '.claude/rules/', '.claude/agents/', '.claude/skills/', 'backend/gradle/wrapper/'];
const ASK_EXACT = new Set([
  '.claude/settings.json', '.claude/settings.local.json', 'scripts/git-guard.mjs', 'scripts/git-guard-baseline.mjs',
  'scripts/lib/git-guard-core.mjs', 'scripts/lib/gh-guard-core.mjs', 'scripts/lib/edit-guard-core.mjs',
  'scripts/lib/guard-common.mjs', 'scripts/lib/git-state.mjs',
  'docker-compose.yml', 'security.md', '.gitignore', '.gitattributes', 'backend/build.gradle.kts', 'frontend/package.json',
]);
const ASK_BASENAMES = [
  /^package\.json$/, /^pnpm-lock\.yaml$/, /^pnpm-workspace\.yaml$/, /^package-lock\.json$/, /^yarn\.lock$/, /^\.npmrc$/,
  /^build\.gradle(\.kts)?$/, /^settings\.gradle(\.kts)?$/, /^gradle\.properties$/, /^gradle-wrapper\.properties$/,
  /^dockerfile$/, /^docker-compose.*\.ya?ml$/, /^nginx\.conf$/, /^vite\.config\./, /^tsconfig.*\.json$/, /^tailwind\.config\./, /^postcss\.config\./,
];
const VERSION_FILES = new Set(['frontend/package.json', 'backend/build.gradle.kts']);
const VERSION_RE = { 'frontend/package.json': /("version"\s*:\s*")(\d+\.\d+\.\d+)(")/g, 'backend/build.gradle.kts': /^(version\s*=\s*")(\d+\.\d+\.\d+)(")/gm };

/** Classify one repo-relative path (any case/slashes already normalised to lowercase posix by the caller). */
function classify(rel) {
  const base = rel.split('/').pop();
  if (rel.split('/').includes('.git')) return deny(`${rel} is inside .git`);
  if (/^\.env(\..+)?$/.test(base) && base !== '.env.example') return deny(`${rel} may hold secrets`);
  if (DENY_DIRS.some((d) => rel.startsWith(d))) return deny(`${rel} is protected data`);
  if (ASK_PREFIXES.some((p) => rel.startsWith(p)) || ASK_EXACT.has(rel) || ASK_BASENAMES.some((re) => re.test(base))) return ask(`${rel} is an infrastructure, CI, security, configuration or dependency file; needs the owner's OK`);
  return ALLOW;
}

/** Text after applying the tool input to the current content. null when it cannot be computed. */
export function applyEdit(toolName, input, before) {
  if (toolName === 'Write') return typeof input.content === 'string' ? input.content : null;
  const edits = toolName === 'MultiEdit' ? input.edits : [input];
  if (!Array.isArray(edits) || before === null) return null;
  let text = before;
  for (const e of edits) {
    if (typeof e?.old_string !== 'string' || typeof e?.new_string !== 'string' || e.old_string === '') return null;
    const n = text.split(e.old_string).length - 1;
    if (n === 0 || (n > 1 && !e.replace_all)) return null;
    text = e.replace_all ? text.split(e.old_string).join(e.new_string) : text.replace(e.old_string, () => e.new_string);
  }
  return text;
}

/** True only if `after` is `before` with the single top-level version number changed to another x.y.z. */
export function versionOnly(rel, before, after) {
  const re = VERSION_RE[rel];
  if (!re || typeof before !== 'string' || typeof after !== 'string') return false;
  const found = [...before.matchAll(re)];
  if (found.length !== 1) return false;
  const next = [...after.matchAll(re)];
  if (next.length !== 1 || next[0][2] === found[0][2]) return false;
  re.lastIndex = 0;
  return before.replace(re, (_m, a, _v, c) => `${a}${next[0][2]}${c}`) === after;
}

export function editDecision(toolName, input, ctx) {
  const p = input?.file_path ?? input?.notebook_path;
  if (typeof p !== 'string' || !p) return ALLOW;
  // Judge the path as written and with symlinks resolved; the stricter result wins. Lowercased on every platform (over-protects, never under-protects).
  const rels = [ctx.rel(p), ctx.realRel(p)].filter((r) => typeof r === 'string').map((r) => r.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase());
  let result = ALLOW;
  for (const rel of rels) result = worse(result, classify(rel));
  if (result.decision === 'ask' && rels.length && rels.every((r) => r === rels[0]) && VERSION_FILES.has(rels[0])) {
    const before = ctx.readFile(ctx.abs(p));
    if (versionOnly(rels[0], before, applyEdit(toolName, input, before))) return OK(`version-only edit of ${rels[0]}`);
    return ask(`${rels[0]}: only a pure version bump is pre-authorized; dependency, script, plugin and other changes need the owner's OK`);
  }
  return result;
}
