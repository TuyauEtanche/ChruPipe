# Plan and actual status (issues #3, #16)

Direction: `AUTONOMY_DIRECTION.md`. Index and rules for keeping this file current: `README.md`. Last reconciled with GitHub: `main` = `f57926e` (PRs #27-#30 merged; PR #30 merge commit `f57926e`). Re-check GitHub for current state. Status words: **Done** (merged, evidence cited), **In progress** (work exists, not merged or not accepted), **Authorized, not started** (owner approved, no work), **Proposed** (not approved), **Needs separate authorization**.

## Strategic sequence (decision 0002)
| Step | State |
|---|---|
| 1. ETS (#3) | **In progress.** Assessment and local status-line probe done; probe enabled locally by the owner (about 3 days of data wanted). Not built: the `ets` command, thresholds, stale/missing-signal tests. Issue open |
| 2. GitHub-based memory | **In progress.** This documentation (decisions 0001-0004, `README.md`, `AUTONOMY_DIRECTION.md`, session init) was delivered in PR #28 (merged); the roadmap proposal (PR #29, merged) is Proposed only and authorizes nothing |
| 3. Progressive autonomy (#16) | **In progress**, milestone by milestone below; every further milestone needs its own owner approval |

## Agent-coordination milestones (issue #16): actual status
| Milestone | Status | Evidence |
|---|---|---|
| Phases 0-6, M1, M2, M3, M4 | **Done** (see table below). M3 closed with a documented limitation (no captured real T16-101 thread) | PRs #22-#27 merged |
| M5 (interoperability rehearsal; branch `feature/m5-interop-rehearsal`) | **Approved and in progress; not complete.** The owner authorized the whole of M5 (decision 0005). It had not formally begun during worktree preparation and preflight; the T16-201 rehearsal was then actually executed (2026-12-17, local Qwen, dry-run), and Claude investigated and implemented a fix for the regression it exposed (scope-aware duplicate check, `policy.mjs`, with tests). That work was merged to `main` in PR #30 (`f57926e`): **M5 implementation merged; M5 partially met, not complete**. Blocked on decision 0004's real ChatGPT-authored, owner-supervised thread (the rehearsal used a local fixture); `check-thread.mjs` has not passed against a qualifying real thread. Merging does not declare completion; that is the owner's call | decision 0005; `docs/investigations/T16-201.md`, `docs/investigations/M5-closeout.md` (merged via PR #30) |
| M5.5 assisted-automation pilot | **Proposed.** Future work only; not authorized by this documentation task or anywhere else. Needs the owner's explicit approval and a decision record before any work. Posting, polling, scheduling and autonomous Claude stay disabled until then | none |

Still unmet before posting may be enabled (decision 0004): one real ChatGPT-authored, owner-supervised thread captured and checked by `check-thread.mjs`.

## Other open issues (not part of this sequence)
#2, #4, #5, #6 (tooling/infra, not started or partial), #7-#9 and #14 (product redesign and features awaiting approval), #13, #18-#20 (bugs). See GitHub; `docs/STATUS.md` for product state. None is authorized by this file.

## Phase history (reference)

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
| M3 | Owner-supervised rehearsal: real GitHub reads, `scripts/agents/check-thread.mjs`, in-pass ledger fix | Done, merged (PR #26), closed with a documented limitation: no real T16-101 request/report envelopes were captured, so no full-thread validation (see `M3_REHEARSAL.md`) |
| M4 | Activation prerequisites and token-safety hardening, posting still disabled | Done, merged (PR #27), see "Milestone 4" below |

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
- **Historical Phase 4 plan, partly superseded by decision 0004 (posting and scheduled polling are disabled; not approved):** trigger options, least infrastructure first: (a) owner or Claude runs one command; (b) Windows Task Scheduler
  entry running `--once` every N minutes, enabled only after Phase 6 and with owner approval.
- Controls: protocol limits (hop 3, attempts 2, 10 comments/24 h, 3 open tasks), `agents:halt` label and local halt
  file, dry-run default (writes `logs/agents/outbox/` instead of posting), every action appended to
  `logs/agents/audit.jsonl`. Inbound issue text is treated as untrusted and is never executed.
- A `handoff` for Claude only sets label `needs-owner`; nothing launches Claude.

## Phase 5: ChatGPT participation (historical plan; current rules in `CHATGPT_SESSION.md` and decision 0004)
Superseded details below: posting is disabled (`posting_enabled: false`), nothing polls on a schedule, and ChatGPT only emits envelopes for the owner to paste. Enabling posting or scheduling is a separate owner decision that requires the captured, validated real thread (decision 0004).
- No background execution, no API credits, no assumed Codex quota (unverified; document actual limits when the owner
  checks them). ChatGPT acts only while the owner has a session open.
- `docs/agents/CHATGPT_SESSION.md` is a one-paste startup prompt (written; now also does session initialization from GitHub memory): read PROTOCOL.md and the ledger, list open
  tasks addressed to `chatgpt`, emit protocol messages (the owner pastes them; ChatGPT does not post, see the note above), stop at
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
- **Known leftovers:** the registry `may_send_to` mismatch was fixed in M4; the inbox import described for ChatGPT is not implemented.
- **Next logical milestone:** owner-supervised live rehearsal in dry-run (real `gh` reads, real ChatGPT session pasting envelopes, outbox review),
  plus the registry cleanup above. Enabling posting or polling stays a separate owner decision.

## Milestone 4: activation prerequisites, posting still disabled
Decisions (security first; the owner approved M4 and delegated them):
- **Posting and scheduled polling stay disabled** (`rules.posting_enabled: false`, `--post` refused). Reason: all comments would carry the owner's GitHub identity, `from` is self-declared, and 4B-model reports are unverified; an unattended loop adds risk with no benefit while the owner is the only relay that matters. Enabling needs a separate decision after a captured real thread (below).
- **No path for this system to spend Claude tokens.** Primary guarantee: no code launches Claude (static guard: no `claude` spawn or CLI string) and Claude sessions stay owner-initiated. Supplementary tripwire, not a network sandbox: the agent sources name no Anthropic/OpenAI endpoint, SDK import, key variable or literal `fetch(` call (other network access is not detected). Claude receives only `report` data and acts only in owner-opened sessions. Cost bounds on what reaches the owner: handoff text <= 8000 characters, <= 3 open tasks and <= 10 comments per issue per 24 h, one `needs-owner` per ask, hop <= 3, attempt <= 2. Handoffs cite reports by task id and commit, never paste them. Owner practice: open a Claude session only for a `needs-owner` item and give it the handoff, not the thread.
- **Claude reports:** the owner-held, unmarked review artifact (see `M3_REHEARSAL.md`, limitation 1). No `claude -> owner` party-rule exception.
- **Fixes:** a Qwen run with `integrity: violated` is now always a failed task (`poll-core.mjs`), so it halts, escalates with `needs-owner`, and is never stored for reuse even if the run claimed `status: ok` (test plus mutation check); `registry.json` `may_send_to` now matches the routes (guard added; the old pinned exception is gone).
- **Labels:** `needs-owner`, `agents:queue`, `agents:halt` exist on GitHub (verified 2026-12-17 with `gh label list`; description "Agent coordination (#16)", so they were created by the owner after the M3 read, which found none). No issue carries `agents:queue` or `agents:halt`; nothing polls automatically.
- **Still needed before enabling posting:** one real, owner-supervised thread from a ChatGPT-authored fenced request through `poll.mjs --once --issue 16` (dry-run, local Qwen) with the request, report and handoff envelopes saved and checked by `check-thread.mjs`; this closes the M3 gap. That needs ChatGPT to author the request; it cannot be produced by Claude without forging `from`.

## Minimum owner actions (historical, 2026-12-17: items 1 and 3 are done; the labels exist and the probe is enabled; the rest stay open and are owner decisions)
1. Approve adding the `statusLine` probe to `.claude/settings.local.json` (one key), run normal sessions about 3 days.
2. Approve starting Phase 2-4 code (a feature branch and PR; the working tree currently holds unrelated uncommitted
   permissions-hardening work, so this should branch from `origin/main`).
   (Historical list: it describes the pre-M4 plan; item 5 below remains open and unauthorized.)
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
