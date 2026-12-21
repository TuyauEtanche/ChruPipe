# Plan and actual status (issues #3, #16)

Direction: `AUTONOMY_DIRECTION.md`. Index and rules for keeping this file current: `README.md`. Last reconciled with GitHub: 2026-12-18, `main` = `caf2c3e` (PRs #31, #32 and #38 merged after the prior reconciliation). Operational state below is a snapshot; re-check GitHub before each new task. Status words: **Done** (merged, evidence cited), **In progress** (work exists, not merged or not accepted), **Authorized, not started** (owner approved, no work), **Proposed** (not approved), **Needs separate authorization**.

## Strategic sequence (decision 0002)
| Step | State |
|---|---|
| 1. ETS (#3) | **Built, awaiting merge/acceptance.** Permanent rolling probe, `scripts/ets.mjs` (status, floor), pure evaluator with tests, SessionStart hook, adopted modes (docs/ets/ASSESSMENT.md). Remaining: owner points `statusLine` at the repo probe. Issue open |
| 2. GitHub-based memory | **Done.** The authoritative memory index, direction, decisions, session initialization and maintenance rules are merged (PR #28). The separate autonomy roadmap (PR #29) remains **Proposed** and authorizes nothing |
| 3. Progressive autonomy (#16) | **In progress**, milestone by milestone below; every further milestone needs its own owner approval |

## Agent-coordination milestones (issue #16): actual status
| Milestone | Status | Evidence |
|---|---|---|
| Phases 0-6, M1, M2, M3, M4 | **Done** (see table below). M3 closed with a documented limitation (no captured real T16-101 thread) | PRs #22-#27 merged |
| M5 (interoperability rehearsal; branch `feature/m5-interop-rehearsal`) | **Approved and in progress; not complete.** The owner authorized the whole of M5 (decision 0005). It had not formally begun during worktree preparation and preflight; the T16-201 rehearsal was then actually executed (2026-12-17, local Qwen, dry-run), and Claude investigated and implemented a fix for the regression it exposed (scope-aware duplicate check, `policy.mjs`, with tests). That work was merged to `main` in PR #30 (`f57926e`): **M5 implementation merged; M5 partially met, not complete**. Paused by decision 0011 (ChatGPT suspended); blocked on decision 0004's real ChatGPT-authored, owner-supervised thread (the rehearsal used a local fixture); `check-thread.mjs` has not passed against a qualifying real thread. Merging does not declare completion; that is the owner's call | decision 0005; `docs/investigations/T16-201.md`, `docs/investigations/M5-closeout.md` (merged via PR #30) |
| M5.5 assisted-automation pilot | **Proposed.** Future work only; not authorized by this documentation task or anywhere else. Needs the owner's explicit approval and a decision record before any work. Posting, polling, scheduling and autonomous Claude stay disabled until then | none |

Still unmet before posting may be enabled (decision 0004; cannot be met while ChatGPT is suspended, decision 0011): one real ChatGPT-authored, owner-supervised thread captured and checked by `check-thread.mjs`.

## Other open issues (live GitHub inventory, 2026-12-18)

The following issues were open on the reconciliation date. Their open state does not itself authorize implementation; use the issue body, owner comments and approved decision records for scope and authority.

| Issue | Current subject / note |
|---|---|
| [#2](https://github.com/TuyauEtanche/ChruPipe/issues/2) | Protect `main` and `stable`; both rulesets and required checks are active, but the issue remains open for its outstanding verification/follow-up |
| [#4](https://github.com/TuyauEtanche/ChruPipe/issues/4) | GitHub issue-management workflow |
| [#5](https://github.com/TuyauEtanche/ChruPipe/issues/5) | Roadmap board and automation; owner approved 2026-12-21, board built (`docs/ROADMAP_BOARD.md`), open until the owner accepts |
| [#6](https://github.com/TuyauEtanche/ChruPipe/issues/6) | Claude model-selection and delegation policy |
| [#7](https://github.com/TuyauEtanche/ChruPipe/issues/7) | Videos/Music product-redesign umbrella |
| [#8](https://github.com/TuyauEtanche/ChruPipe/issues/8) | M5.1c: owner authorization is recorded in an owner comment; implementation merged in PR #38; issue remains open |
| [#9](https://github.com/TuyauEtanche/ChruPipe/issues/9) | M5.2 scope; owner authorized the podcast feature incl. M5.2a on 2026-12-21 (decision 0010) |
| [#13](https://github.com/TuyauEtanche/ChruPipe/issues/13) | Debian IPv4 routing investigation |
| [#14](https://github.com/TuyauEtanche/ChruPipe/issues/14) | Popular/Home feed pagination; awaiting approval |
| [#18](https://github.com/TuyauEtanche/ChruPipe/issues/18) | PR size-label workflow startup failure |
| [#19](https://github.com/TuyauEtanche/ChruPipe/issues/19) | Build checks on `stable` pushes |
| [#20](https://github.com/TuyauEtanche/ChruPipe/issues/20) | Recover playback after failed retries |
| [#33](https://github.com/TuyauEtanche/ChruPipe/issues/33) | Show publication date on watch page; awaiting approval |
| [#34](https://github.com/TuyauEtanche/ChruPipe/issues/34) | Channel navigation from video author/avatar; awaiting approval |
| [#35](https://github.com/TuyauEtanche/ChruPipe/issues/35) | Mobile landscape fullscreen; awaiting approval |
| [#36](https://github.com/TuyauEtanche/ChruPipe/issues/36) | Desktop fullscreen state after video completion; awaiting approval |
| [#37](https://github.com/TuyauEtanche/ChruPipe/issues/37) | Scheduled live-event start information |
| [#39](https://github.com/TuyauEtanche/ChruPipe/issues/39) | NewPipeExtractor 0.27.x upgrade roadmap; planning only, implementation unauthorized |

Product state and the complete issue inventory are also summarized in `docs/STATUS.md`. None of these issues is authorized by this file.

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
  lists issues labelled `agents:queue`, finds tasks addressed to `qwen`, runs Phase 3, validates the report and writes it to the local dry-run outbox/state. It does not post to GitHub or update a GitHub ledger. Review of a Qwen report is requested from ChatGPT (when a session is active) or left pending.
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

## Phase 6: dry-run demonstration (completed; posting remains disabled)
The dry-run cycle was run and reviewed on 2026-12-17: request -> local Qwen report -> review -> owner handoff. Duplicate reuse, loop limits, halt handling, prompt-injection handling and Qwen write denial were demonstrated. This did not satisfy decision 0004's real ChatGPT-authored-thread prerequisite. It did not enable posting, polling or scheduling; each remains disabled unless the owner makes a separate decision.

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
- **Still deliberately disabled:** agent-protocol posting and comments (plain progress comments by owner-started sessions are separate, decision 0008), scheduled polling, autonomous Claude invocation, any live model call, unattended runs.
- **Known leftovers:** the registry `may_send_to` mismatch was fixed in M4; the inbox import described for ChatGPT is not implemented.
- **Historical next step (superseded):** the proposed owner-supervised rehearsal was subsequently carried out in M3 and M5. A qualifying real ChatGPT-authored thread is still missing; see decision 0004 and the current M5 row above.

## Milestone 4: activation prerequisites, posting still disabled
Decisions (security first; the owner approved M4 and delegated them):
- **Posting and scheduled polling stay disabled** (`rules.posting_enabled: false`, `--post` refused). Reason: all comments would carry the owner's GitHub identity, `from` is self-declared, and 4B-model reports are unverified; an unattended loop adds risk with no benefit while the owner is the only relay that matters. Enabling needs a separate decision after a captured real thread (below).
- **No path for this system to spend Claude tokens.** Primary guarantee: no code launches Claude (static guard: no `claude` spawn or CLI string) and Claude sessions stay owner-initiated. Supplementary tripwire, not a network sandbox: the agent sources name no Anthropic/OpenAI endpoint, SDK import, key variable or literal `fetch(` call (other network access is not detected). Claude receives only `report` data and acts only in owner-opened sessions. Cost bounds on what reaches the owner: handoff text <= 8000 characters, <= 3 open tasks and <= 10 comments per issue per 24 h, one `needs-owner` per ask, hop <= 3, attempt <= 2. Handoffs cite reports by task id and commit, never paste them. Owner practice: open a Claude session only for a `needs-owner` item and give it the handoff, not the thread.
- **Claude reports:** the owner-held, unmarked review artifact (see `M3_REHEARSAL.md`, limitation 1). No `claude -> owner` party-rule exception.
- **Fixes:** a Qwen run with `integrity: violated` is now always a failed task (`poll-core.mjs`), so it halts, escalates with `needs-owner`, and is never stored for reuse even if the run claimed `status: ok` (test plus mutation check); `registry.json` `may_send_to` now matches the routes (guard added; the old pinned exception is gone).
- **Labels:** `needs-owner`, `agents:queue`, `agents:halt` exist on GitHub (verified 2026-12-17 with `gh label list`; description "Agent coordination (#16)", so they were created by the owner after the M3 read, which found none). No issue carries `agents:queue` or `agents:halt`; nothing polls automatically.
- **Still needed before enabling posting:** one real, owner-supervised thread from a ChatGPT-authored fenced request through `poll.mjs --once --issue 16` (dry-run, local Qwen) with the request, report and handoff envelopes saved and checked by `check-thread.mjs`; this closes the M3 gap. That needs ChatGPT to author the request; it cannot be produced by Claude without forging `from`.

## Historical owner-action checklist (superseded)

The 2026-12-17 checklist was a pre-M4 planning snapshot. Its probe and label actions were completed, and its Phase 2-4 work was subsequently implemented and merged. Do not use that checklist as a current task list. Current authority and remaining work are described by the milestone status, decisions 0004-0005, and live issues above.

## Risks
- 4B model quality: reports are unverified leads; Claude verifies before use.
- Shared GitHub identity: `from` is unauthenticated; mitigated because messages carry no authority.
- Prompt injection through issue text or repo files: Qwen has no write, shell or network tools, so impact is a bad report.
- Status-line signal may be absent on this account; then ETS stays in Conservation (the safe default).
