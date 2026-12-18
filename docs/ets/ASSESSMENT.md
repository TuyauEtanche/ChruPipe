# ETS assessment (issue #3)

Status: assessment and probe prepared 2026-12-17. Nothing enabled. No settings changed.

## Verified (2026-12-17)
- Claude Code 2.1.351 is installed. OpenCode v2.5.1, Ollama with `qwen3.5:4b` present.
- No `statusLine` exists in user, project or local settings, so there is nothing to preserve or chain.
- Documented status-line stdin (https://code.claude.com/docs/en/statusline): `rate_limits.five_hour` and
  `rate_limits.seven_day`, each with `used_percentage` (0-100) and `resets_at` (epoch seconds).
- Documented limits of that signal: present only for claude.ai Pro/Max/Ultra (or a gateway with a spend limit),
  only after the first API response of a session, each window may be absent, and a window is dropped after its
  `resets_at`. No weekly token or cost totals are documented. `cost.total_cost_usd` is a client-side list-price
  estimate per session, not a quota signal.
- The status line runs locally, costs no API tokens, refreshes on assistant messages and optionally on
  `refreshInterval` (min 1 s).
- Qwen read-only invocation facts are in CLAUDE.md "Delegation to Qwen/OpenCode" and the bridge notes
  (stdin must be `/dev/null`, inline read-only agent, deny edit/execute/bash/webfetch/websearch/task).

## Not verified (assumptions)
- That this account's sessions actually receive `rate_limits` (plan type unknown to me).
- That `seven_day.used_percentage` matches what `/usage` shows, and how stale it can get.
- How `/clear`, resume and subagents affect the signal.
The probe below answers these from real data. No undocumented or private files are read.

## Probe (temporary, enabled locally since 2026-12-17)
`scripts/ets-probe.mjs` reads the status-line JSON on stdin and records only the version (max 32 chars) and the two rate-limit
windows (`used_percentage`, `resets_at`). It prints one status line, always exits 0, imports only Node built-ins (no network,
no child processes, no environment access), and stops after 1000 samples or 2027-01-07, whichever comes first (the expiry is independent of the cap). At most one sample per 4 minutes (240 s; the status line refreshes every 5 minutes, so about 3.5 days of open Claude Code fits in 1000 samples). A corrupt log
tail does not stop recording. Tests: `scripts/tests/ets-probe.test.mjs`.

### Probe path and transition to the merged repository
The status line must not depend on a branch checkout. The enabled setting therefore points at an installed copy outside every repository
and writes its log there too (so the log can never reach CI artifacts, review bundles or commits):
```json
"statusLine": { "type": "command", "command": "node C:/Users/admin/.claude/ets/ets-probe.mjs --log C:/Users/admin/.claude/ets/ets-probe.jsonl", "refreshInterval": 300 }
```
(in `.claude/settings.local.json`; the `permissions` key is untouched). Transition after the PR is merged:
1. Delete the untracked pre-merge copies in the permissions-hardening tree (`scripts/ets-probe.mjs`, `docs/ets/`, `docs/agents/`); otherwise
   `git switch` to a branch containing those files fails with "untracked working tree files would be overwritten".
2. Repoint the setting to the tracked script and keep the same log: change only `command` to
   `node F:/Claude/Repositories/ChruPipe/scripts/ets-probe.mjs --log C:/Users/admin/.claude/ets/ets-probe.jsonl`. Data collection continues in one file.
3. Remove `C:/Users/admin/.claude/ets/ets-probe.mjs`. When the probe period ends (2027-01-07 or after review), delete the `statusLine` key.
Until step 2, edits to the repo script do not affect the running probe; re-copy the file to the installed location if it changes.
The installed copy is the active collector; the repository file is its reviewed source and must stay behaviourally identical (same cap, gap and expiry). They were out of sync (repo 300 samples / 60 s, installed 1000 / 240 s) until this was corrected; the installed values are the intended ones. Historical observation only: the first few samples in the log (2026-12-17 to 2026-12-18) include three gaps of 1.1-2.4 minutes, below the current 4-minute minimum, probably from before the 240 s gap was installed. The log is unmodified and those entries are valid.

## Proposed modes (to adopt only if the probe shows the signal is reliable)
Conservation is the permanent floor at any usage. Stricter modes can only add restraint, never relax it.
Config `.claude/ets.json` (to be created in implementation), all thresholds configurable:
| Mode | Trigger | Effect |
|---|---|---|
| conservation (default) | always; also when the signal is missing, stale (> 15 min), malformed or the file is absent | Qwen first for suitable read-only investigation, reuse reports, no duplicate exploration |
| tight | `seven_day.used_percentage` >= 70, or >= elapsed share of the window + 10 points | also: owner confirmation before any new Claude investigation that a stored report could answer |
| critical | `seven_day.used_percentage` >= 90 | Claude only on owner-initiated work; investigation only via Qwen reports |
Manual `ets on|off|status` override can only move toward stricter. Implementation lands after the probe review.

## Acceptance mapping (open items)
Thresholds justified by measured reliability (after probe) · stale/missing tests (with implementation) ·
Qwen read-only proof (Phase 3 runner tests) · concise usage demo (Phase 6).
