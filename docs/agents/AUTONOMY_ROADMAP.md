# Autonomy roadmap and readiness assessment (agent Block 3)

**Status: PROPOSED. Nothing here is approved, enabled or scheduled.** Readiness snapshot reconciled 2026-12-18 against `main` = `caf2c3e` (PR #38 merged; current `main` checks passed). Earlier readiness measurements below are updated where live GitHub state has changed. Direction: `AUTONOMY_DIRECTION.md`; decisions `0002`-`0005`. Per `AUTONOMY_DIRECTION.md` section 8, every phase below needs its own owner approval and decision record before any work. This file authorizes nothing.

Naming: "agent M-n" = agent-coordination milestones (#16), not redesign milestones.

## 1. Readiness assessment (verified against the repository)

| Area | State | Evidence |
|---|---|---|
| Message protocol, registry, routes, ledger | **Exists, offline-validated** | `PROTOCOL.md`, `registry.json`, `scripts/lib/agents/`, tests `agents-*.test.mjs` |
| Qwen read-only runner with integrity backstop | **Exists, prototype** (not an isolation boundary) | `SECURITY.md` "Status", `scripts/lib/agents/qwen.mjs` |
| Report store, freshness-based reuse, dedup | **Exists** | `reports.mjs`, `PROTOCOL.md` "Task identity" |
| Loop caps, halt, audit log, interruption recovery | **Exists** | `SECURITY.md` rows Loops, Halt, Audit, Recovery |
| GitHub reads | **Partial**: `gh issue list/view` only. No PR, commit or CI-run reads in the agent code | `SECURITY.md` "No posting" |
| Posting, polling, autonomous Claude | **Disabled by decision** | `registry.json` `posting_enabled:false`; decision 0004 |
| Real captured ChatGPT-authored thread | **Missing** (fixtures only) | decision 0004, `M3_REHEARSAL.md` |
| ETS (#3) | **In progress; signal not yet validated.** Owner-enabled local collector is configured for 1,000 samples / 240 s; PR #32 synchronized the repository copy with the installed collector. The live log is outside the repository, so this document cannot assert its current sample count or signal reliability | issue #3, `docs/ets/ASSESSMENT.md`, PR #32 |
| Agent M5 | **Approved, partially met; implementation merged.** The scope-aware dedup fix and T16-201 evidence are in PR #30. M5 is not complete: the qualifying real ChatGPT-authored, owner-supervised thread and `check-thread.mjs` validation remain outstanding | decision 0005, PR #30, `docs/investigations/M5-closeout.md` |
| Branch protection on `main`/`stable` | **Configured and active.** Repository rulesets Protect main (29726645) and Protect stable (29726435) require PRs, review-thread resolution, merge commits only, deletion/non-fast-forward protection, and the `scripts`, `backend`, `frontend` checks; no bypass actors | issue #2; live rulesets 29726645 and 29726435 |
| CI | Latest `main` Build check jobs `scripts`, `backend`, `frontend` and Screenshots/publish jobs all passed on `caf2c3e`. PR #21 added `stable` to the Build check push trigger on `main`; `stable` still has the older workflow without that push trigger, so stable push verification remains open in #19. PR size-label startup failure remains open in #18 | live check-runs and workflow files on `main`/`stable`; issues #18-#19; PR #21 |
| Claude session cost control | **Exists as policy** (owner-opened sessions) plus static guards; no usage-aware mode until ETS | `SECURITY.md` "Claude token spend" |

Not proven anywhere: that real ChatGPT/Qwen/Claude produce valid envelopes on live GitHub; real Qwen report quality; `poll.mjs` end to end.

## 2. Reusable as is
Envelope parser, policy, ledger, report freshness check, Qwen runner, halt and audit, `check.mjs`, `repo-state.mjs`, `review-bundle`, `ci-status` skill, milestone-report skill, `.claude/lead-inbox|outbox` convention, decision records. Do not build a second queue, state store or protocol: extend `scripts/lib/agents/` and the issue-comment transport.

## 3. Proposed phases (all **Proposed**)

Common gate for every phase: ETS signal validated (or, if the signal cannot be validated, the owner explicitly accepts Conservation-only: this lets the readiness assessment proceed with no automatic Tight/Critical modes and no automatic mode changes, and waives no other Phase 0 prerequisite), M5 resolved by the owner, a decision record, an owner-approved scope. Acceptance of a phase is the owner's.

### Phase 0: baseline and readiness (documentation and measurement; no new capability)
- Work: review the merged M5 implementation and let the owner decide whether its documented partial completion is acceptable; collect and review the ETS evidence window; define the readiness metrics below; follow up on remaining CI issues #18 and #19; review the documented security limitations.
- Readiness metrics: ETS evidence reviewed; one real ChatGPT-authored thread captured and validated by `check-thread.mjs` (validation is evidence only; it does not enable posting or polling, which stay disabled under decision 0004 until a separate owner decision); active `main`/`stable` rulesets verified with required `scripts`, `backend`, and `frontend` checks; all agent tests green in CI; known limitations in `SECURITY.md` each marked accepted or fixed.
- Already completed: probe source synchronization (PR #32), branch rulesets and required checks (issue #2), M5 implementation merge (PR #30).
- Acceptance: owner signs the readiness list. Remaining dependencies: ETS evidence, owner M5 closeout decision, real-thread evidence, and outstanding CI follow-up where required.

### Phase 1: read-only GitHub monitoring (manual `--once` runs only)
- Work: add read-only collectors (`gh pr list/view`, `gh run list`, commit log) feeding one compact status digest: open PRs and checks, failing or stale tasks, blockers, missing information. Digest keyed by head SHA so unchanged state is never re-read or re-reported. Output to `logs/agents/outbox/`, not GitHub.
- Acceptance: digest correct on a recorded fixture and on live repo; second run with no change makes no `gh` call beyond one cheap state probe and produces no new output; no write call exists (static guard extended). Depends on: Phase 0.

### Phase 2: coordination and routing
- Work: validate envelopes and handoffs on a real ChatGPT-authored thread (closes decision 0004 gap); route read-only requests to Qwen; reuse reports before running; unsafe-retry prevention already exists, add cross-agent duplicate detection against the digest.
- Acceptance: one owner-supervised real thread passes `check-thread.mjs`; duplicate request answered by pointer; no Claude start path exists (guards stay green). Passing `check-thread.mjs` does not enable posting or polling; they stay off unless the owner separately decides (0004). Depends on: Phase 1.

### Phase 3: bounded execution
- Work: owner-approved task envelope (scope, acceptance criteria, budget) drives a Claude session that the **owner opens**; Claude implements on a `feature/*` branch, runs `check.mjs`, opens a PR; an independent `reviewer` agent and CI verify. Agents prepare PRs and verify checks; merging stays owner-controlled. Agents never deploy.
- Acceptance: a full approved feature runs with no scope outside the envelope (diff vs declared paths checked mechanically); any failure or ambiguity ends in `halt` plus one owner request; protections verified by an attempted-violation test. Depends on: Phase 2, #2 enforced, #19.

### Phase 4: milestone lifecycle automation
- Work: milestone record (objective, scope, criteria, evidence list) in the repo; progress and completion checks run from evidence (merged PRs, passing checks, report ids); agents prepare the next approved step inside the milestone. Completion is a checklist the owner signs.
- Acceptance: a completion check an independent reviewer can replay from GitHub alone; no new milestone or scope without an owner decision record. Depends on: Phase 3.

## 4. Authorization matrix (proposed; current rules in `registry.json` and `CLAUDE.md` still govern)

| Action | Owner | Claude | ChatGPT | Qwen | Runner/scripts |
|---|---|---|---|---|---|
| Approve milestone scope, completion, architecture, security, cost | yes | no | no | no | no |
| Read repo, issues, PRs, CI | yes | yes | yes (session) | repo only, not protected paths | yes (`gh` read) |
| Investigate (read-only) | yes | yes | yes | yes, bounded | n/a |
| Coordinate, review (advice) | yes | yes | yes | claims/reports | validates |
| Implement, test, commit to feature branch, open PR | yes | **only inside an owner-approved feature, owner-opened session** | no | no | no |
| Post comments | yes | yes (human-directed) | no (decision 0004) | no | no (disabled) |
| Merge to `main` | yes | **no under this roadmap**: prepares the PR and verifies checks; the owner merges. (`CLAUDE.md` today lets Claude merge an approved feature; this roadmap proposes no change and does not expand it, but Phase 3 agents do not rely on it) | no | no | no |
| Promote to `stable`, deploy production | yes, explicitly | no | no | no | no |
| Start Claude, enable polling/posting/scheduling, change models, secrets, CI, protections | yes | no | no | no | no |

Phase 3 does not change this matrix. A proposal to relax any cell needs a superseding decision.

## 5. Failure handling and recovery (extends existing mechanisms)
- Missing, stale or malformed input resolves to the restrictive outcome (existing fail-closed rules).
- Any integrity violation, unreadable state, CI red on an agent PR, or scope diff outside the envelope: `halt` (file or label), one `needs-owner` request, no retries beyond attempt 2.
- All work is on branches and PRs, reversible by revert; additive schema only.
- Recovery after interruption uses the existing write-ahead `inflight` record. New collectors must be idempotent and keyed by SHA.
- A failed phase never advances the next; owner decides retry, rescope or stop.

## 6. Token and cost strategy
- Conservation stays the floor (ETS). The usage signal only ever adds permissions in future; absent or stale signal means Conservation.
- Digest keyed by SHA, reports keyed by `dedup_key` plus freshness, handoffs by reference (<= 8000 chars), Qwen first for discovery, Claude reads 20-line reports not code.
- Test evidence reuse: record `check.mjs` result with commit SHA; reuse while the diff since that SHA touches no mapped path. (Proposed; `check.mjs` already maps paths to suites.)
- Hard bounds already enforced: comments/24 h, open tasks, hop, attempt. No hosted or paid fallback; nothing spends Claude tokens without an owner-opened session.

## 7. Proposed GitHub changes (not yet made; owner to decide)
Sequenced; none duplicates an existing issue.
1. **Update #3**: add "gates agent autonomy Phase 0" and the exit criteria (sample count, one 5-hour reset, `/usage` agreement). No new issue.
2. **Update #16**: link this roadmap and mark M5 and M5.5 status; keep as the umbrella.
3. **Create**: "Autonomy Phase 0: readiness baseline" (depends on #3, M5, #2).
4. **Create later, one per phase, only after the previous is approved**: Phases 1-4.
5. **Prerequisite issues still open**: #19 (Build check on `stable` pushes) and #18 (PR size-label startup failure). #2 remains open as a tracking issue, but both branch rulesets and required checks are already active; do not describe branch protection as missing.
Order: #3 evidence, M5 close, #2, Phase 0, Phase 1, 2, 3, 4.

## 8. Recommended first milestone after ETS: Phase 1 slice, "read-only status digest"
Smallest useful, lowest risk, no new authority: one manual command that reads PRs, checks and open agent tasks via `gh` (read only) and writes a SHA-keyed digest to the local outbox. Acceptance: section 3 Phase 1. It exercises monitoring, reuse and token discipline before any routing or execution. Precondition: Phase 0 items (M5 closed, one real thread captured, `main` protected). Needs the owner's explicit approval; this document does not give it.

## 9. Confirmation
Preparing this document enabled nothing: `posting_enabled` is `false`, no poll or schedule exists, no Claude invocation path, no hosted fallback, no settings or security files changed.
