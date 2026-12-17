# Phased plan: autonomous agent communication (issues #3, #16)

Goal: routine read-only investigation requests and reports flow between ChatGPT, Qwen and Claude without the owner
relaying text. Claude implementation stays owner-initiated. Messages never authorize anything.

| Phase | Deliverable | Status |
|---|---|---|
| 0 | ETS assessment + temporary status-line probe | Done (docs/ets/ASSESSMENT.md, scripts/ets-probe.mjs); the probe is enabled locally by the owner |
| 1 | Protocol, registry, templates, task identity | Done (PROTOCOL.md, registry.json) |
| 2 | Envelope parser, policy and ledger, report store (`scripts/lib/agents/`) with tests | Done, merged (PR #22) |
| 3 | Qwen read-only runner (`qwen.mjs`, `scripts/agents/qwen-run.mjs`) with enforcement tests incl. live | Done, merged (PR #22); hardened, see SECURITY.md |
| 4 | `scripts/agents/poll.mjs --once`, dry-run only; `--post` refused | Done, merged (PR #22) |
| 5 | ChatGPT session guide (`CHATGPT_SESSION.md`) | Done |
| 6 | Dry-run demo (`scripts/agents/demo.mjs`) | Run and reviewed 2026-12-17. Posting stays disabled |
| M1 | Offline safety guards (`scripts/tests/agents-guards.test.mjs`): registry validation, static "stays disabled" guards, token-efficiency assertions | Done, merged (PR #23) |
| M2 | Offline handoff validation (`scripts/tests/agents-handoff.test.mjs`): ownership, duplicates, stale and malformed input, bounded payloads, restart consistency | Done, see "Milestone 2" below |
| M3 | Owner-supervised rehearsal: real GitHub reads, `scripts/agents/check-thread.mjs`, in-pass ledger fix | Done except owner-run Qwen/ChatGPT/Claude relays (pending), see `M3_REHEARSAL.md` |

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

## Milestone 2: offline handoff validation (done)
Scope: prove the real coordination logic (envelope parser, routing, ledger, poll core, report store, runner clamp) with fake agents, a fake
Qwen process, a fake git and an in-memory issue thread. Nothing is posted, no model runs, no network or credentials.
- **Defects found and fixed** (each has a regression test and a mutation check): responses were not tied to the task's two parties, so a
  misdirected report or review was recorded; a retry could be taken over by another sender or widened in scope; a handoff could reference a
  non-existent or foreign task; a repeated handoff raised one `needs-owner` request per repetition; pointer replies to duplicate requests
  bypassed the 10-comments/24 h cap; and messages the policy refused still entered the ledger on the next poll (and after a restart),
  poisoning attempt counters and task states. Refused message ids are now kept in `state.rejected` (persisted by `poll.mjs`).
- **What the offline tests prove:** a full chatgpt -> qwen -> review -> handoff-to-owner cycle with Claude never addressed; the complete
  sender/recipient/kind routing matrix; ownership and retry rules; duplicate and conflicting work (concurrent identical requests, task id
  reuse, repeated handoffs, a 40-request flood); stale evidence re-investigates; malformed, contradictory and incomplete handoffs are refused
  and start nothing; a failed task is retried once by its owner then escalated once to the owner; an integrity violation halts everything;
  payload bounds (40 text lines, 8000 characters, 20 scope paths) hold at their exact limits; handoffs reference reports by task id and are
  a fraction of their size; stored reports round-trip and are reused only by dedup key and scope; replays after restarts add nothing.
- **Not proven:** that any real agent produces correct envelopes, reads the thread, or behaves on live GitHub; real `gh` and posting paths (not
  implemented); real Qwen output quality; ChatGPT session behavior; the `poll.mjs` CLI end to end (it has no offline stub and writes real
  state); wall-clock timing and concurrency of two pollers beyond the lock file.
- **Still deliberately disabled:** posting and comments, scheduled polling, autonomous Claude invocation, any live model call, unattended runs.
- **Known leftovers:** `registry.json` `qwen.may_send_to` omits the required `qwen -> claude` report route and `claude.may_send_to` lists
  `chatgpt` without a route (documentation mismatch, pinned in `agents-guards.test.mjs`); the inbox import described for ChatGPT is not implemented.
- **Next logical milestone:** owner-supervised live rehearsal in dry-run (real `gh` reads, real ChatGPT session pasting envelopes, outbox review),
  plus the registry cleanup above. Enabling posting or polling stays a separate owner decision.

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
