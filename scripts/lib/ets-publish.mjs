// ETS publish/read (issue #3): share the PC's ETS mode with cloud threads through ONE issue comment that is
// edited in place (no notifications). Repository variables are unreadable from cloud sessions (Actions API is
// blocked by the proxy), issue comments are readable. Never throws; every failure degrades to "no data".
import { spawnSync } from 'node:child_process'

export const PUBLISH_DEFAULTS = { publish_repo: 'TuyauEtanche/ChruPipe', publish_comment_id: null, heartbeat_hours: 12, remote_stale_hours: 36 }
const MARK = /<!-- ets-state:(\{.*?\}) -->/s

/** Comment body for a probe sample. Only rate-limit numbers and the timestamp: no session content. */
export function encodeBody(sample, mode) {
  const state = { ts: sample.ts, mode, rate_limits_present: !!sample.rate_limits_present, five_hour: sample.five_hour ?? null, seven_day: sample.seven_day ?? null }
  return `<!-- ets-state:${JSON.stringify(state)} -->\nETS mode **${mode}**, published by the owner's PC. This comment is edited in place by a script; please do not reply.`
}

/** The sample object inside a comment body, or null. */
export function decodeBody(body) {
  try {
    const m = MARK.exec(String(body))
    if (!m) return null
    const o = JSON.parse(m[1])
    return o && typeof o === 'object' ? o : null
  } catch { return null }
}

/** Publish on a mode change, or as a heartbeat when the last publish is older than heartbeat_hours. */
export function shouldPublish(prev, mode, now, heartbeatHours = PUBLISH_DEFAULTS.heartbeat_hours) {
  if (!prev || typeof prev !== 'object' || prev.mode !== mode) return true
  const t = Date.parse(prev.ts)
  return !Number.isFinite(t) || now - t >= heartbeatHours * 3600_000
}

/** Edit the comment. `run` is injectable for tests. Returns true on success. */
export function publish(cfg, body, run = spawnSync) {
  const c = { ...PUBLISH_DEFAULTS, ...cfg }
  if (!c.publish_comment_id) return false
  try {
    const r = run('gh', ['api', '-X', 'PATCH', `repos/${c.publish_repo}/issues/comments/${c.publish_comment_id}`, '-f', `body=${body}`], { timeout: 8000, stdio: 'ignore' })
    return r.status === 0
  } catch { return false }
}

/** Fetch the published sample via gh; null when disabled, gh is missing or offline. */
export function fetchRemote(cfg, run = spawnSync) {
  const c = { ...PUBLISH_DEFAULTS, ...cfg }
  if (!c.publish_comment_id) return null
  try {
    const r = run('gh', ['api', `repos/${c.publish_repo}/issues/comments/${c.publish_comment_id}`, '--jq', '.body'], { timeout: 5000, encoding: 'utf8' })
    return r.status === 0 ? decodeBody(r.stdout) : null
  } catch { return null }
}
