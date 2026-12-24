# Milestone 3: owner-supervised live interoperability rehearsal

Baseline `main` = `cfb485a840f27623eacfb7d093b915a25078ee40` (verified equal to `origin/main` and to GitHub's `main` before work began).
Worktree: `feature/m3-live-interop`, separate from the owner's `feature/permissions-hardening` checkout (untouched, still dirty and unpushed).
Nothing in this milestone enables posting, polling, scheduling, or Claude/Qwen launch. `registry.json` rules are unchanged.

## Status at a glance
| Item | Status |
|---|---|
| Real GitHub state read (gh, read-only) | **Completed** |
| Poller run against live issue #16 (dry-run, read-only) | **Completed** |
| ChatGPT -> Qwen exchange | **Partly evidenced.** Qwen was run once by the owner via `qwen-run.mjs` and its raw report is stored; the ChatGPT-authored T16-101 request envelope and a report envelope were never captured, so the exchange is not validated as a thread |
| ChatGPT -> Claude handoff | **Relayed by the owner (T16-102) and reviewed by Claude** (see "Owner-mediated exchange"). The fenced handoff copy is stored and **parses**, but check-thread **refuses** it (unknown parent: no T16-101 request in the thread). Full-thread validation is **outstanding** |
| Live Qwen call | **Run once by the owner** (exit 0, 282 s, local model); raw report stored in `docs/agents/rehearsal/`. Its accuracy was assessed by ChatGPT as partial and corroborated by Claude; see "Owner-mediated exchange" |
| Claude bounded handoff | **Completed** as an owner-relayed read-only review; stored as the unmarked `docs/agents/rehearsal/T16-102-claude-review.md`. Offline fixtures cover the protocol path |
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

## Owner-mediated exchange: T16-101 and T16-102 (recorded afterwards; documentation only)
- **T16-101 (Qwen report):** independently assessed by ChatGPT as **partially accurate**. Production-code descriptions and cited `poll-core.mjs` conditions were correct; test references contained errors; the integrity escalation description omitted the accompanying `agents:halt`, and the failed-task branch condition of `needs-owner`. No Qwen rerun or code change was needed. Claude reviewed the emission behavior in source and tests, but not the Qwen report text, which was not available to it at the time; the raw report is now stored under `docs/agents/rehearsal/`.
- **T16-102 (ChatGPT -> owner handoff, parent T16-101, dedup `handoff:claude-review-needs-owner:1`):** relayed by the owner to Claude as a read-only review. Claude inspected `scripts/lib/agents/poll-core.mjs`, `policy.mjs` and the tests and **independently corroborated** the `needs-owner` emission conditions against source and tests. Claude could **not** inspect the original Qwen report (not available to it at the time; now stored under `docs/agents/rehearsal/`), so it did not assess that report's wording.
- **`needs-owner` emission (corroborated):** (1) `poll-core.mjs:72`: an accepted `handoff` or `decision-request` with `to: owner` from a trusted author, not rejected, deferred or halted; (2) `poll-core.mjs:99-101`: a **failed** Qwen run that reached `max_attempts` or had `integrity: violated`.
- **Integrity precision:** `integrity: violated` with `status: ok` emits `agents:halt` (line 89) but **not** `needs-owner`: the escalation branch (`else if` after `if (!failed)`) requires `failed`. Tests cover only the failed-status case (`agents-poll.test.mjs`, "integrity violation fails the task...").
- **Identity precision:** the comment **author** is checked against `trusted_authors`; the envelope `from` is **self-declared** (limitation 4). A trusted account can claim any `from`; impact is label noise, bounded by dedup and hop limits.
- **Meaning of the label:** `needs-owner` is a **local label request** (dry-run outbox), not authorization and not a launch of Claude. Claude acts only when the owner opens a session.
- **Label not created:** the GitHub `needs-owner` label does not exist yet and remains an **activation prerequisite** (with `agents:queue` and `agents:halt`).
- **Artifacts** (`docs/agents/rehearsal/`):
  - `T16-102-handoff.recovered-first-malformed.md`: the first copy as received in the Claude session, byte-for-byte, **unchanged**. No `yaml` fence.
  - `T16-102-handoff.resent-second-copy.md`: the second copy supplied by ChatGPT via the owner, as received (not the verbatim original, and **not repaired**). It differs from the first only in the "Scope and cost" line ("existing evidence and tests" instead of "existing evidence and relevant source/tests"). It also has **no `yaml` fence**, so no fenced "corrected" envelope has been supplied yet.
  - `T16-102-handoff.fenced-third-copy.md`: the third copy supplied by ChatGPT via the owner, as received (not the verbatim original). It **has** the `yaml` fence; body text matches the second copy apart from markdown bold/bullet formatting and straight instead of typographic apostrophes.
  - `T16-102-claude-review.md`: Claude's review as the owner-held, **unmarked** artifact (835 B). `check-thread` classifies it `human/unmarked | ignored` (exit 1 only because the tool counts ignored files as not accepted), i.e. it creates no agent message or ledger state.
  - `T16-101-qwen-report.raw.md`: Qwen's raw output from the owner-authorized `qwen-run.mjs` run (exit 0, 282 s), without the harness footer. It is bare report text, **not an envelope**.
- **Validation status (diagnostic only):** `node scripts/agents/check-thread.mjs docs/agents/rehearsal/T16-102-handoff.resent-second-copy.md` -> `malformed | rejected: missing yaml block directly after marker`, exit 1 (`envelope.mjs:73` requires a ```` ```yaml ```` fence directly after the marker; the first copy fails the same way). The T16-101 request and report **envelopes were never captured** (the request above is a Claude-authored illustration; Qwen was run directly). **Fenced third copy, diagnostic alone:** `node scripts/agents/check-thread.mjs docs/agents/rehearsal/T16-102-handoff.fenced-third-copy.md` -> `T16-102 handoff chatgpt->owner | 1381 B, 24 lines | reject: unknown parent`, exit 1. The envelope **parses** (marker, fence and fields are accepted); the only refusal is the rule that a handoff's `parent` (T16-101) must exist in the thread, and no request or report envelope for T16-101 is available. **No full three-file thread validation is claimed**, and no T16-102 handoff has been accepted by the pipeline. Outstanding: real T16-101 request and report envelopes (the fenced handoff is now available), then `node scripts/agents/check-thread.mjs request.md report.md handoff.md`.
- **Unchanged by this closeout:** no code, permissions, autonomous behavior, registry rules or GitHub state.

## Remaining limitations
1. **A Claude report on T16-102 cannot be recorded as an agent message.** The `claude -> owner` route **exists** in `registry.json` (kinds `report`, `decision-request`, `halt`); it is not missing. The **party rule** (`policy.decide`) refuses it: a `report` is accepted only from a task's executor to its requester, and T16-102's parties are chatgpt and owner, so Claude is not a party (reproduced earlier: "not a party"). There is also no chatgpt -> claude route, by design. Claude's output today is owner-relayed free text.
   **Recommended (no permission change, nothing implemented):** an owner-held, **unmarked** review artifact. The owner saves Claude's review, e.g. `docs/investigations/T16-102-claude-review.md` or a local file, with task ID, baseline commit and `Verified by: Claude (owner-relayed)`, at most ~1 KB, no secrets, no pasted report bodies and **no `<!-- agent-msg` marker**, so the parser treats it as human text and it creates no ledger state. The owner relays it to ChatGPT, which may post an ordinary `review` of T16-101 citing it (route chatgpt -> qwen, already allowed). It grants Claude no authority; the cost is that provenance is owner-attested only (limitation 4). A protocol exception (a parent-based party rule for `claude -> owner`) is **not required** to close Milestone 3 and stays an activation-milestone decision, because it changes the Claude-reach security model.
2. Labels `agents:queue`, `agents:halt`, `needs-owner` do not exist; posting is unimplemented; no ledger comment exists.
3. Qwen live behaviour was observed once only (one run, exit 0, 282 s, not envelope-wrapped); ChatGPT/Codex Free limits and Claude compliance remain unverified.
4. `check-thread` treats every file as authored by the trusted owner account and cannot detect a lie in `from` (self-declared by protocol rule 2).

## Readiness
Milestone 3 is **closed with a documented limitation** (owner decision, option A; merged as PR #26). Not achieved: real T16-101 request and report envelopes (the fenced T16-102 handoff parses but is refused for its missing parent; see "Validation status"). The raw Qwen report and the owner-held Claude review are now stored. The ChatGPT -> owner -> Claude relay is demonstrated; the only unmet milestone item is envelope-level thread validation, which needs originals that no longer exist (they must not be reconstructed). Follow-ups were handled in Milestone 4 (see `PLAN.md`): the `integrity: violated` + `status: ok` edge case is fixed, and the three labels now exist on GitHub (see `PLAN.md`; the M3-time statements that they were absent were true when written). The captured real thread remains a prerequisite for enabling posting.
