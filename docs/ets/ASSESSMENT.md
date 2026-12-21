# ETS assessment (issue #3)

Status (2026-12-21): signal validated, thresholds adopted, ETS built (see Modes). Earlier note (reconciled 2026-12-18): the owner-enabled local status-line probe is active outside the repository. PR #32 merged the repository probe source with the installed collector's 1,000-sample / 240-second settings. The active log and local Claude settings are not in GitHub, so their current sample count and account-level signal quality cannot be verified from this repository.

## Historical capability assessment (verified 2026-12-17)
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

## Probe (permanent, enabled locally since 2026-12-17)
`scripts/ets-probe.mjs` reads the status-line JSON on stdin and records only the version (max 32 chars) and the two rate-limit
windows (`used_percentage`, `resets_at`). It prints one status line, always exits 0, imports only Node built-ins (no network,
no child processes, no environment access), and keeps a rolling log of the newest 1000 samples (no expiry). At most one sample per 4 minutes (240 s; the status line refreshes every 5 minutes, so about 3.5 days of open Claude Code fits in 1000 samples). A corrupt log
tail does not stop recording. Tests: `scripts/tests/ets-probe.test.mjs`.

### Probe path and transition to the tracked repository

The status-line setting uses an installed copy outside every repository and writes its log outside the repository as well. The example below records the owner-local configuration documented in the assessment; current machine settings are not independently visible in GitHub.

```json
"statusLine": { "type": "command", "command": "node C:/Users/admin/.claude/ets/ets-probe.mjs --log C:/Users/admin/.claude/ets/ets-probe.jsonl", "refreshInterval": 300 }
```

PR #32 merged the repository source update. The remaining local migration is an owner-machine operation, and its completion is **not verified by GitHub**:
1. Confirm the owner-local setting points at the tracked repository script and keeps the existing external log path.
2. Only after confirming the tracked script is running from the expected checkout, remove the standalone installed script.
3. The probe is permanent: point `statusLine` at the repo copy (`node <repo>/scripts/ets-probe.mjs --log <log path>`).

The installed copy was the active collector when PR #32 was prepared. The repository source and installed copy were previously out of sync (repo 300 samples / 60 s, installed 1,000 / 240 s); PR #32 synchronized the repository source to 1,000 samples / 240 s. The historical early log includes three 1.1-2.4 minute gaps from before the 240-second setting was in force. No live log is stored in GitHub.

## Modes (adopted)
Adopted 2026-12-21 after the owner's "I approve ETS." Signal validated against `/usage` ([#3 comment](https://github.com/TuyauEtanche/ChruPipe/issues/3#issuecomment-7902567712)): the probe value is a lower bound with an age (cloud threads spend quota the local value cannot see). Config: `.claude/ets.json`. Evaluator: `scripts/lib/ets.mjs`; CLI: `node scripts/ets.mjs status|floor`; a SessionStart hook prints the mode and its rules.
Conservation is the permanent default and the fail-safe. Modes only add restraint; a manual floor (`ets floor tight|critical|off`, git-ignored `.claude/ets.local.json`) can only raise it.
| Mode | Trigger (7-day window) | Rules |
|---|---|---|
| conservation | default; signal missing, malformed or expired | CLAUDE.md "Token budget"; Qwen first for suitable read-only investigation on the owner's PC; reuse reports |
| tight | >= 70%, or >= 10 points ahead of the window's elapsed share | also: no exploratory investigation a stored report or issue comment answers; prefer Sonnet or Haiku (PROTOCOL "Model use"); Opus only for the Opus-first list; no optional subagents |
| critical | >= 85% | only owner-requested work; no new investigations except Qwen reports or existing notes; finish or park running work at a clean commit |
A sample older than 15 minutes is flagged stale (real usage may be higher); it can still raise the mode and never relaxes it. Every mode: tests, check.mjs and reviews are never skipped.

## Acceptance mapping (open items)
Thresholds justified by measured reliability (after probe) · stale/missing tests (with implementation) ·
Qwen read-only proof (Phase 3 runner tests) · concise usage demo (Phase 6).

## Data gap (2026-12-17 to 2026-12-19)
The `statusLine` entry was lost from the user `settings.json` on 2026-12-17 at about 20:41 local (cause unknown, the file was rewritten) and restored on 2026-12-19. The probe's last sample before the loss is 2026-12-18T01:36:44Z, so samples are missing for that window. Review the presence rate and staleness with this gap in mind.

## Sharing the mode with cloud threads
The PC probe edits ONE issue comment on #3 (id in `.claude/ets.json` `publish_comment_id`) when the mode changes, plus a heartbeat every `heartbeat_hours` (12) so the value is not stale; no new comments, so no notifications. Cloud threads (no local log) read it in the SessionStart hook via `gh api`; older than `remote_stale_hours` (36) is flagged stale (never relaxes the mode); gh missing or offline falls back to conservation. A repository variable was rejected: the cloud proxy blocks the Actions API (403). Code: `scripts/lib/ets-publish.mjs`, `maybePublish` in `ets-probe.mjs`. The PC needs `gh` signed in with `repo` scope; publishing is silent otherwise.
