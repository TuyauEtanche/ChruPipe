# Milestone 3: owner-supervised live interoperability rehearsal

Baseline `main` = `cfb485a840f27623eacfb7d093b915a25078ee40` (verified equal to `origin/main` and to GitHub's `main` before work began).
Worktree: `feature/m3-live-interop`, separate from the owner's `feature/permissions-hardening` checkout (untouched, still dirty and unpushed).
Nothing in this milestone enables posting, polling, scheduling, or Claude/Qwen launch. `registry.json` rules are unchanged.

## Status at a glance
| Item | Status |
|---|---|
| Real GitHub state read (gh, read-only) | **Completed** |
| Poller run against live issue #16 (dry-run, read-only) | **Completed** |
| ChatGPT -> Qwen exchange | **Prepared, pending owner relay.** No ChatGPT reply was provided; none is claimed |
| ChatGPT -> Claude handoff | **Prepared, pending owner relay.** Route is chatgpt -> owner only (no direct route, by design) |
| Live Qwen call | **Pending owner execution** (payload below). Not run |
| Claude bounded handoff | **Pending**: needs an owner-provided handoff. Offline fixtures only |
| Failure and recovery | **Completed offline** (fixtures + real validator process); live state never written |
| Token measurements | **Completed** for fixtures (bytes); model token counts not measurable here |
| Defect found and fixed | 1 (below) |

## Phase A: real GitHub state (all read-only: `gh issue list/view`, `gh pr list`, `gh label list`, `gh api .../branches`)
- GitHub `main` = `cfb485a`; `stable` = `6b32559`; `feature/permissions-hardening` does **not exist on the remote** (404), only locally.
- Open PRs: none. Merged: #22, #23, #24 (agent coordination, safety guards, handoff validation).
- Issue #16 (epic) is open with two owner status comments, **no `<!-- agent-msg v1 -->` comments, no ledger comment**. Labels `agents:queue`, `agents:halt`, `needs-owner` **do not exist** in the repo, and no issue is labelled `agents:queue`.
- `node scripts/agents/poll.mjs --once --issue 16` (dry-run; reads via gh, writes only gitignored `logs/agents/`): `processed 0, qwen runs 0, skipped 0`. This matches GitHub: the system correctly sees zero tasks. The activation milestone must create these labels.

## Phase B/D: handoff payloads (illustrative content, authored by Claude, not agent output)
Validate any reply the owner pastes back: save each message to a file, oldest first, and run
`node scripts/agents/check-thread.mjs request.md report.md handoff.md [claude-report.md]` (offline; stub instead of Qwen).

**ChatGPT -> Qwen request (579 B, 17 lines)**
```
<!-- agent-msg v1 -->
```yaml
task_id: T16-101
kind: request
from: chatgpt
to: qwen
hop: 0
attempt: 1
dedup_key: investigate:needs-owner-label-emission:1
ttl_hours: 24
scope: [scripts/lib/agents/poll-core.mjs, docs/agents/PROTOCOL.md]
```
question: In poll-core.mjs, under which conditions is the needs-owner label emitted? Cite file:line (quote <=5 lines).
expected_output: Answer (3 lines) · Evidence · Tests/logs examined · Uncertainties · Next steps · Verified by
budget: 1 Qwen run, 5 minutes
not_allowed: edits, secrets, hosted models, escalation to Claude, new tasks
```
(The outer fence above is documentation only; the message starts at the marker line.)

**Owner executes Qwen (pending; costs only local compute):** `node scripts/agents/qwen-run.mjs --scope scripts/lib/agents/poll-core.mjs,docs/agents/PROTOCOL.md "In poll-core.mjs, under which conditions is the needs-owner label emitted? Cite file:line."`
Pass criteria: report <= 36 lines / 4000 chars, cites `path:line`, no edits (exit 0, not 3), no new tasks, no Claude mention as an action.

**ChatGPT -> owner handoff for Claude (587 B, 19 lines)**: `task_id: T16-102`, `kind: handoff`, `from: chatgpt`, `to: owner`, `parent: T16-101`, `dedup_key: handoff:claude-review-needs-owner:1`, `ttl_hours: 48`; body: ask, why Claude, evidence = `T16-101` + commit `cfb485a`, ruled out, estimated scope, cost note. Claude starts only if the owner opens a session on it.

Validated with the real pipeline (request, report, handoff in one thread): all accepted, one `needs-owner` label would be requested, Qwen was a stub. This proves the envelopes conform; it is **not** evidence that ChatGPT or Qwen produced them.

## Phase E: failure and recovery (offline, real code, fixtures only)
Covered by `agents-handoff.test.mjs` (M2, ~25 cases) and the new `agents-checkthread.test.mjs`, which runs the validator as a process: forged owner sender, wrong-direction report, malformed YAML, report without evidence, duplicate report, unmarked "approval" text, direct chatgpt -> claude handoff. All refused with exit 1; none touches `logs/` or GitHub.

## Phase F: size and token measurements (bytes; ~4 bytes/token is an estimate only)
| Message | Bytes | Lines |
|---|---|---|
| Request | 579 | 17 |
| Qwen report (typical, hard cap 4000 chars/36 lines) | 723 | 21 |
| Handoff by reference (task id + commit) | 587 | 19 |
| Same handoff with the report pasted twice | 1174 | n/a |
| Source Claude would otherwise read (`poll-core.mjs` + `policy.mjs`) | 19025 | |

Reference-based handoff is 2.0x smaller than even a duplicated-report handoff and ~32x smaller than re-reading the two source files. Model tokens, Codex Free limits and Qwen runtime were **not measured** (no live call). Recommended: keep reports <= 1 KB, always cite `T<issue>-<NNN>` plus commit, never paste report bodies.

## Model routing
Qwen (local 4B) for file discovery and tracing only; ChatGPT for review and coordination; Claude only after an owner handoff, scoped to the smallest tier that fits (the handoff's `estimated scope` and `cost note` carry this, per #3/#6). Routing is enforced by the registry routes; there is no automated model selection, so the tier hint is advisory text only.

## Defect fixed
**Duplicate report/review accepted within one poll pass.** `pollIssue` updated its in-memory ledger only when a task was first created, so a second `report` (or `review`) for the same task in the same pass passed the "one report/review per task" rule (it was caught only on the next rebuild). Fix: shared `applyMessage()` (policy.mjs) now updates the task in-pass exactly as `buildLedger` does. Reproduced by `check-thread` fixture "duplicate report"; reverting the fix makes that test fail (mutation checked). Also mutation-checked: adding a chatgpt -> claude route makes the direct-handoff test fail.

## Remaining limitations
1. **No protocol-valid way to record a Claude report.** A `report` is accepted only from the task's executor to its requester. Claude is never an executor of a chatgpt request (no chatgpt -> claude route, by design), and a handoff's parties are chatgpt/owner, so `claude -> owner report` is rejected ("not a party"; reproduced). Claude's output today is owner-relayed free text. A decision for the activation milestone: e.g. let `claude -> owner` report/decision-request reference a handoff parent. Not changed here because it alters the Claude-reach security model.
2. Labels `agents:queue`, `agents:halt`, `needs-owner` do not exist; posting is unimplemented; no ledger comment exists.
3. Qwen live behaviour, ChatGPT/Codex Free limits and Claude compliance remain unverified.
4. `check-thread` treats every file as authored by the trusted owner account and cannot detect a lie in `from` (self-declared by protocol rule 2).

## Readiness
Not yet ready for an activation milestone: complete the pending owner-run Qwen and ChatGPT/Claude relays first, record their results here, then decide limitation 1 and create the labels.
