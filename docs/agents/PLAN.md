# Phased plan: autonomous agent communication (issues #3, #16)

Goal: routine read-only investigation requests and reports flow between ChatGPT, Qwen and Claude without the owner
relaying text. Claude implementation stays owner-initiated. Messages never authorize anything.

| Phase | Deliverable | Status |
|---|---|---|
| 0 | ETS assessment + temporary status-line probe | Done (docs/ets/ASSESSMENT.md, scripts/ets-probe.mjs); enabling needs owner OK |
| 1 | Protocol, registry, templates, task identity | Done (PROTOCOL.md, registry.json) |
| 2 | Envelope parser, policy and ledger, report store (`scripts/lib/agents/`) with tests | Done, uncommitted |
| 3 | Qwen read-only runner (`qwen.mjs`, `scripts/agents/qwen-run.mjs`) with enforcement tests incl. live | Done, uncommitted |
| 4 | `scripts/agents/poll.mjs --once`, dry-run only; `--post` refused | Done, uncommitted |
| 5 | ChatGPT session guide (`CHATGPT_SESSION.md`) | Done |
| 6 | Dry-run demo (`scripts/agents/demo.mjs`) | Run 2026-12-17; awaiting owner review. Posting stays disabled |

## Phase 3: Qwen read-only runner (reuses ETS security work)
- One run = one task. Command shape from verified bridge facts: `opencode run --standalone --format json` with
  `OPENCODE_CONFIG_CONTENT` defining an inline read-only agent (deny edit, execute, bash, webfetch, websearch, task),
  `OPENCODE_DISABLE_FREE_MODELS=1`, model pinned to `ollama/qwen3.5:4b`, stdin `/dev/null`, never `--auto`, never
  the default `build` agent. No fallback model: if Ollama or the model is missing the task fails, nothing else runs.
- Input is the task envelope only. Scope paths are checked against `protected_paths` before launch; secrets files
  never enter the prompt. Output is written to a file outside the repo tree, then validated and wrapped into a
  `report`. The runner, not Qwen, posts.
- Enforcement tests (required before use): Qwen asked to edit, run shell, fetch a URL, read `.env` and write inside
  the repo must all fail or be denied; the repo is hash-compared before and after each run (`git status` clean and
  tracked-file hash unchanged). Timeout and max-output cap per run. 4B model output is always marked `unverified`.
- Token saving: before launching, look up `dedup_key` and fresh reports in `docs/investigations/`; reuse instead of
  running. Reports are short and structured so Claude reads 20 lines, not the code.

## Phase 4: assignment, reporting, review
- Mechanism: the existing `gh` CLI plus one Node script `scripts/agents/poll.mjs --once`. No daemon, no server. It
  lists issues labelled `agents:queue`, finds tasks addressed to `qwen`, runs Phase 3, posts the report, updates the
  ledger. Review of a Qwen report is requested from ChatGPT (when a session is active) or left pending.
- Trigger options, least infrastructure first: (a) owner or Claude runs one command; (b) Windows Task Scheduler
  entry running `--once` every N minutes, enabled only after Phase 6 and with owner approval.
- Controls: protocol limits (hop 3, attempts 2, 10 comments/24 h, 3 open tasks), `agents:halt` label and local halt
  file, dry-run default (writes `logs/agents/outbox/` instead of posting), every action appended to
  `logs/agents/audit.jsonl`. Inbound issue text is treated as untrusted and is never executed.
- A `handoff` for Claude only sets label `needs-owner`; nothing launches Claude.

## Phase 5: ChatGPT participation
- No background execution, no API credits, no assumed Codex quota (unverified; document actual limits when the owner
  checks them). ChatGPT acts only while the owner has a session open.
- `docs/agents/CHATGPT_SESSION.md` (to write) is a one-paste boot prompt: read PROTOCOL.md and the ledger, list open
  tasks addressed to `chatgpt`, post only protocol messages through whatever GitHub access that session has, stop at
  the session's end. If the session has no GitHub write access, it outputs the envelope and the local runner imports
  it from `logs/agents/inbox/` (one paste, still no relay between agents).
- Pending tasks simply wait; Qwen tasks never depend on ChatGPT being online.

## Phase 6: demonstration before autonomous posting
Dry-run cycle on a throwaway task: ChatGPT-style request -> Qwen report (real local run) -> review -> `handoff`
with `needs-owner` -> owner-controlled Claude start. Also demonstrate: duplicate request reuses report, loop is cut
at hop 3, halt label stops the runner, injected instruction in issue text is ignored, Qwen write attempt is denied.
Then the owner decides whether to enable posting.

Security boundaries, enforcement and known limitations: `docs/agents/SECURITY.md`.

## Minimum owner actions
1. Approve adding the `statusLine` probe to `.claude/settings.local.json` (one key), run normal sessions about 3 days.
2. Approve starting Phase 2-4 code (a feature branch and PR; the working tree currently holds unrelated uncommitted
   permissions-hardening work, so this should branch from `origin/main`).
3. Create labels `agents:queue`, `agents:halt`, `needs-owner` (or approve Claude creating them).
4. Per ChatGPT session: paste the boot prompt (Phase 5). Optional: a separate GitHub bot account so agent comments
   are distinguishable from the owner's; not required because of the marker plus ledger.
5. After the Phase 6 demo: decide on enabling posting and on the scheduled poll.
Not required: any paid service, API key, hosted model, deployment or permission change.

## Risks
- 4B model quality: reports are unverified leads; Claude verifies before use.
- Shared GitHub identity: `from` is unauthenticated; mitigated because messages carry no authority.
- Prompt injection through issue text or repo files: Qwen has no write, shell or network tools, so impact is a bad report.
- Status-line signal may be absent on this account; then ETS stays in Conservation (the safe default).
