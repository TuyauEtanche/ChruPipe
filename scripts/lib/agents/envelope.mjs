// Agent message envelope: strict parser/validator (docs/agents/PROTOCOL.md). No dependencies.
// Everything in a comment is untrusted data. Only the envelope fields are ever interpreted; free text never is.
export const MARKER = '<!-- agent-msg v1 -->'
export const KINDS = ['request', 'claim', 'report', 'review', 'handoff', 'decision-request', 'halt']
export const STATUSES = ['ok', 'partial', 'failed']
const REQUIRED = ['task_id', 'kind', 'from', 'to', 'hop', 'attempt', 'dedup_key', 'ttl_hours']
const OPTIONAL = ['parent', 'scope', 'evidence_commit', 'status']
export const MAX_BODY = 8000
export const MAX_TEXT_LINES = 40
const DEFAULT_PROTECTED = ['.git', 'node_modules', 'data', 'downloads', 'backups']

const TASK_RE = /^T\d{1,6}-\d{3}$/
const ID_RE = /^[a-z][a-z0-9_-]{1,31}$/
const DEDUP_RE = /^[a-z0-9][a-z0-9:._\/-]{2,120}$/
const SHA_RE = /^[0-9a-f]{7,40}$/

/** A scope path is a safe, relative, forward-slash path outside every protected location. */
export function safeScopePath(p, protectedNames = DEFAULT_PROTECTED) {
  if (typeof p !== 'string' || !p || p.length > 200) return false
  if (/[\u0000-\u001f\\:*?"<>|~$`]/.test(p) || p.startsWith('/') || p.startsWith('-')) return false
  const parts = p.split('/').filter((s) => s !== '')
  if (!parts.length) return false
  for (const seg of parts) {
    if (seg === '.' || seg === '..') return false
    const low = seg.toLowerCase()
    if (low === '.env' || low.startsWith('.env.') || low.endsWith('.env')) return false
    if (protectedNames.some((n) => low === n.replace(/\/$/, '').toLowerCase())) return false
  }
  return true
}

const NUMERIC = new Set(['hop', 'attempt', 'ttl_hours'])
function scalar(k, v) {
  const s = v.replace(/\s+#.*$/, '').trim()
  if (NUMERIC.has(k) && /^-?\d+$/.test(s)) return Number(s)
  return s
}

const ALLOWED_KEYS = new Set([...REQUIRED, ...OPTIONAL])
function parseYaml(block) {
  const out = Object.create(null)
  for (const raw of block.split('\n')) {
    const line = raw.replace(/\r$/, '')
    if (!line.trim() || line.trim().startsWith('#')) continue
    const m = /^([a-z_]+):[ \t]*(.*)$/.exec(line)
    if (!m) throw new Error(`unparseable line: ${line.slice(0, 40)}`)
    const [, key, rest] = m
    if (!ALLOWED_KEYS.has(key)) throw new Error(`unknown field: ${key}`)
    if (Object.prototype.hasOwnProperty.call(out, key)) throw new Error(`duplicate key: ${key}`)
    const r = rest.replace(/\s+#.*$/, '').trim()
    if (r.startsWith('[')) {
      if (!r.endsWith(']')) throw new Error(`bad list: ${key}`)
      const inner = r.slice(1, -1).trim()
      out[key] = inner ? inner.split(',').map((x) => x.trim()) : []
    } else out[key] = scalar(key, rest)
  }
  return out
}

/**
 * Parse a GitHub comment body. Returns { ok:true, msg, text } or { ok:false, errors:[...] }.
 * Never throws. A body without the marker as its first line is not an agent message (human comment).
 */
export function parseEnvelope(body, opts = {}) {
  const protectedNames = opts.protectedNames ?? DEFAULT_PROTECTED
  const fail = (...errors) => ({ ok: false, errors })
  if (typeof body !== 'string') return fail('body not a string')
  const text0 = body.replace(/^\uFEFF/, '')
  if (!text0.startsWith(MARKER + '\n') && !text0.startsWith(MARKER + '\r\n')) return { ok: false, human: true, errors: ['no marker'] }
  if (text0.length > MAX_BODY) return fail('body too large')
  if (text0.split(MARKER).length !== 2) return fail('marker appears more than once')
  const after = text0.slice(MARKER.length).replace(/^\r?\n/, '')
  const m = /^```yaml\r?\n([\s\S]*?)\r?\n```[ \t]*(?:\r?\n|$)/.exec(after)
  if (!m) return fail('missing yaml block directly after marker')
  let f
  try { f = parseYaml(m[1]) } catch (e) { return fail(e.message) }
  const errors = []
  for (const k of Object.keys(f)) if (!REQUIRED.includes(k) && !OPTIONAL.includes(k)) errors.push(`unknown field: ${k}`)
  for (const k of REQUIRED) if (!(k in f)) errors.push(`missing field: ${k}`)
  if (errors.length) return { ok: false, errors }
  if (!TASK_RE.test(String(f.task_id))) errors.push('bad task_id')
  if (!KINDS.includes(f.kind)) errors.push('bad kind')
  if (!ID_RE.test(String(f.from))) errors.push('bad from')
  if (!ID_RE.test(String(f.to))) errors.push('bad to')
  if (!Number.isInteger(f.hop) || f.hop < 0 || f.hop > 99) errors.push('bad hop')
  if (!Number.isInteger(f.attempt) || f.attempt < 1 || f.attempt > 99) errors.push('bad attempt')
  if (!DEDUP_RE.test(String(f.dedup_key))) errors.push('bad dedup_key')
  if (!Number.isInteger(f.ttl_hours) || f.ttl_hours < 1 || f.ttl_hours > 168) errors.push('bad ttl_hours')
  if ('parent' in f && !TASK_RE.test(String(f.parent))) errors.push('bad parent')
  if ('evidence_commit' in f && !SHA_RE.test(String(f.evidence_commit))) errors.push('bad evidence_commit')
  if ('status' in f && !STATUSES.includes(f.status)) errors.push('bad status')
  if ('scope' in f) {
    if (!Array.isArray(f.scope) || f.scope.length > 20) errors.push('bad scope')
    else for (const p of f.scope) if (!safeScopePath(p, protectedNames)) errors.push(`unsafe scope path: ${String(p).slice(0, 60)}`)
  }
  if (f.kind === 'request' && !(Array.isArray(f.scope) && f.scope.length)) errors.push('request needs scope')
  if (f.kind === 'report' && !('evidence_commit' in f)) errors.push('report needs evidence_commit')
  if (f.from === f.to) errors.push('from equals to')
  if (errors.length) return { ok: false, errors }
  const text = after.slice(m[0].length)
  if (text.split('\n').length > MAX_TEXT_LINES + 1) return fail('free text exceeds line limit')
  return { ok: true, msg: Object.freeze({ ...f, scope: f.scope ?? [] }), text }
}

/** Render an envelope (used for outbox messages). */
export function renderEnvelope(f, text = '') {
  const order = [...REQUIRED, ...OPTIONAL]
  const lines = order.filter((k) => f[k] !== undefined).map((k) => `${k}: ${Array.isArray(f[k]) ? `[${f[k].join(', ')}]` : f[k]}`)
  const safe = String(text).replaceAll('<!-- agent-', '[marker removed] ').trim()
  return `${MARKER}\n\`\`\`yaml\n${lines.join('\n')}\n\`\`\`\n${safe}\n`
}
