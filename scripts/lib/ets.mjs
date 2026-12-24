// ETS evaluator (issue #3). Pure: no I/O, Node built-ins only.
// Conservation is the default and the fail-safe; modes only add restraint.
export const DEFAULTS = { tight_pct: 70, pace_margin: 10, critical_pct: 85, stale_minutes: 15 }
const RANK = { conservation: 0, tight: 1, critical: 2 }
const WEEK_S = 7 * 86400

export function stricter(a, b) {
  return (RANK[b] ?? 0) > (RANK[a] ?? 0) ? b : a
}

// A window counts only with a finite used_percentage and a resets_at that has not passed.
function readWindow(w, nowS) {
  if (!w || typeof w !== 'object') return null
  const used = Number(w.used_percentage)
  const resets = Number(w.resets_at)
  if (!Number.isFinite(used)) return null
  if (Number.isFinite(resets) && resets <= nowS) return null
  return { used, resets: Number.isFinite(resets) ? resets : null }
}

/** sample: one probe-log record (see ets-probe.mjs summarize). now: ms epoch. Never throws. */
export function evaluate(sample, config = {}, now = Date.now()) {
  const c = { ...DEFAULTS, ...(config && typeof config === 'object' ? config : {}) }
  const unknown = (reason = 'unknown') => ({ mode: 'conservation', reason, sevenDay: null, fiveHour: null, ageMinutes: null, stale: false, pace: null })
  try {
    if (!sample || typeof sample !== 'object' || !sample.rate_limits_present) return unknown()
    const nowS = now / 1000
    const d = readWindow(sample.seven_day, nowS)
    let f = readWindow(sample.five_hour, nowS)
    if (!d && !f) return unknown()
    const ts = Date.parse(sample.ts)
    const ageMinutes = Number.isFinite(ts) ? Math.max(0, Math.round((now - ts) / 60000)) : null
    const stale = ageMinutes === null || ageMinutes > c.stale_minutes
    if (d && !f) f = { used: 0, resets: null } // no active 5h window
    const sevenDay = d ? d.used : null
    const fiveHour = f ? f.used : null
    let pace = null
    if (d && d.resets !== null) pace = Math.min(100, Math.max(0, (1 - (d.resets - nowS) / WEEK_S) * 100))
    let mode = 'conservation'
    let reason = 'below thresholds'
    if (sevenDay !== null) {
      if (sevenDay >= c.critical_pct) { mode = 'critical'; reason = `7d >= ${c.critical_pct}%` }
      else if (sevenDay >= c.tight_pct) { mode = 'tight'; reason = `7d >= ${c.tight_pct}%` }
      else if (pace !== null && sevenDay >= pace + c.pace_margin) { mode = 'tight'; reason = `7d ${c.pace_margin}+ points ahead of pace` }
    } else {
      reason = '7d window unknown'
    }
    return { mode, reason, sevenDay, fiveHour, ageMinutes, stale, pace }
  } catch {
    return unknown()
  }
}

/** Effective mode = stricter of computed and floor. A floor can never relax. */
export function applyFloor(result, floor) {
  if (!(floor in RANK) || floor === 'conservation') return result
  const mode = stricter(result.mode, floor)
  return mode === result.mode ? result : { ...result, mode, reason: `manual floor ${floor}` }
}

const fmt = (n) => (n === null || n === undefined ? '?' : `${Math.round(n)}%`)

export function formatStatus(r) {
  if (r.reason === 'unknown' || r.reason === 'no probe log') return `ETS: conservation (unknown${r.reason === 'no probe log' ? ': no probe log' : ''})`
  const bits = [`7d ${fmt(r.sevenDay)}`]
  if (r.pace !== null) bits.push(`pace ${fmt(r.pace)}`)
  bits.push(`5h ${fmt(r.fiveHour)}`)
  bits.push(r.ageMinutes === null ? 'sample age unknown' : `sample ${r.ageMinutes} min old`)
  let line = `ETS: ${r.mode} (${bits.join(', ')})`
  if (r.stale) line += ' [stale: real usage may be higher]'
  return line
}

export const RULES = {
  conservation: ['Rules: CLAUDE.md "Token budget"; Qwen first for suitable read-only investigation; reuse reports.'],
  tight: [
    'Rules: no exploratory investigation that a stored report or issue comment already answers.',
    'Prefer Sonnet or Haiku (PROTOCOL "Model use"); Opus only for the Opus-first list; no optional subagents.',
  ],
  critical: [
    'Rules: only owner-requested work; no new investigations except via Qwen reports or existing notes.',
    'Finish or park running work at a clean commit.',
  ],
}
export const ALWAYS = 'Every mode: tests, check.mjs and reviews are never skipped.'
