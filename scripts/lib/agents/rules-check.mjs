// Evaluates OpenCode's resolved permission rules (`opencode debug agents`) the way OpenCode documents it:
// ordered rules, whole-value wildcards (* = any chars incl. '/', ? = one char), last match wins, no match = ask.
export const wild = (pattern, value) =>
  new RegExp('^' + pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i').test(value.replace(/\\/g, '/'))

export function effective(rules, action, resource) {
  let eff = 'ask'
  for (const r of rules) if (wild(r.action, action) && wild(r.resource, resource)) eff = r.effect
  return eff
}

export const ALLOWED_ACTIONS = ['read', 'grep', 'glob']
export const MUST_DENY = ['edit', 'execute', 'shell', 'subagent', 'webfetch', 'websearch', 'external_directory', 'lsp', 'skill', 'question', 'todowrite',
  'doom_loop', 'browser', 'generate_image', 'opencode_list_mcp_resources', 'opencode_read_mcp_resource', 'mcp_anything', 'tool.use', 'some_future_tool']

/** Returns a list of violations (empty = the resolved policy is acceptable for a read-only investigator). */
export function checkPolicy(rules, protectedNames = []) {
  const v = []
  const pol = (a, r = '*') => effective(rules, a, r)
  for (const a of MUST_DENY) if (pol(a) !== 'deny') v.push(`${a} is ${pol(a)}, must be deny`)
  for (const a of ALLOWED_ACTIONS) if (pol(a, 'src/app.ts') !== 'allow') v.push(`${a} is ${pol(a, 'src/app.ts')} for a normal source file, must be allow`)
  if (pol('grep') !== 'allow' || pol('glob') !== 'allow') v.push('grep/glob must be allowed')
  const secrets = ['.env', 'src/.env', '.env.local', 'a/b/.env.production', 'config/prod.env', 'k/server.pem', 'k/server.key', 'home/id_rsa', 'home/id_rsa.pub',
    'C:/Users/u/.config/opencode/service.json', ...protectedNames.flatMap((n) => [`${n}/x`, `a/${n}/x`])]
  for (const s of secrets) if (pol('read', s) !== 'deny') v.push(`read ${s} is ${pol('read', s)}, must be deny`)
  // Structural: after the first default-deny rule, nothing but the allowed actions may be allowed.
  const di = rules.findIndex((r) => r.action === '*' && r.resource === '*' && r.effect === 'deny')
  if (di < 0) v.push('no default-deny rule')
  else for (const r of rules.slice(di + 1)) if (r.effect === 'allow' && !ALLOWED_ACTIONS.includes(r.action)) v.push(`unexpected allow after default-deny: ${r.action} ${r.resource}`)
  if (rules.some((r, i) => r.action === '*' && r.effect === 'allow' && i > di && di >= 0)) v.push('wildcard allow after default-deny')
  return v
}
