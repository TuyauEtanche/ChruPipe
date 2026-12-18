# Agent M5 closeout report (2026-12-17) — prepared for owner review, not a completion claim

Scope: decision 0005. Branch `feature/m5-interop-rehearsal`, worktree `worktrees/m5`, base `08ebea1`. Naming: this is *agent* M5 (issue #16), not redesign M5.x.

## What was rehearsed
T16-201 (dry-run, local `ollama/qwen3.5:4b`, read-only, one run): `poll.mjs --once --issue 16` over a **local fixture** thread (`fixture-T16-201`, wrapper JSON authored locally, `from: chatgpt` is self-declared). Audit: process at 22:22:31Z, report/ledger written to the dry-run outbox at 22:25:36Z. Nothing posted, no polling, no Claude invocation.
Artifacts (outside the repo, `scratch/m5-artifacts/`): request, fixture wrapper, poll stdout/audit/state/outbox, `T16-201-claude-review.md`, `probe.mjs`. Stored report: `docs/investigations/T16-201.md` (untracked, `verified_by: unverified`).

## Qwen report quality (independently re-checked against source at 08ebea1)
- Correct: `policy.mjs:110/111/112` (other dedup_key, sender/recipient, scope on a *same-task_id* retry are refused); `:95-97` ownership checks.
- Weak: quoted code is paraphrased/elided (omits line 96); "Uncertainties: None" and "no further action required" are unjustified.
- Missed (the real finding): a **new task_id reusing an existing dedup_key** was not examined. Original `policy.mjs:118` matched on dedup_key alone, so a different scope got a `reuse` pointer to a report about another scope. Reproduced by `probe.mjs` per the Claude review; independent re-verification here: the regression test below fails when the fix is removed.
- Report text has mojibake (UTF-8 en dashes read as `â€“`) from the runner output path; cosmetic, not investigated.

## Defect and fix
`scripts/lib/agents/policy.mjs:119`: duplicate lookup now also requires `sameSet(t.scope, msg.scope)`. Same dedup_key + same scope (any sender) is still a pointer (intended, existing test "concurrent identical requests from two agents run once"); different scope is new work; same-task_id retries unchanged.

## Regression coverage (verified here)
- Focused agent suites (handoff, policy, poll, guards, envelope, checkthread): 87 tests, 87 pass, 0 fail, 0 skipped.
- Full `node --test scripts/tests/`: 1218 tests, 1216 pass, 0 fail, **2 skipped** (opencode-binary-required assertion and the LIVE real-Qwen enforcement test, both gated by `OPENCODE_REQUIRED=1`; not run in this pass).
- Mutation check (fix removed, copy restored byte-identical afterwards): handoff file 26/27 pass, **1 fail** — the unit-level test "with proven-fresh evidence, a reused dedup_key is a pointer only for the same scope…". 
- **Gap:** the other new test (poll-level, "new task_id reusing a dedup_key with a different scope is new work") **passes even with the fix removed**, because the fake git gives no proven-fresh evidence, so it does not guard this defect. Only the `decide()` unit test does. Suggest strengthening or dropping it (owner/Claude follow-up; not changed in this pass).

## What the rehearsal proves / does not
Proves: the dry-run poll → local Qwen → report → ledger path works on a real run; the Qwen→Claude review loop caught an actual policy defect the 4B model missed; fix is regression-tested at unit level.
Does not prove: real ChatGPT authorship or a real GitHub thread; `check-thread.mjs` on real evidence; Qwen reliability (it missed the issue and overstated certainty); anything about posting, polling, or M5.5.

## Real-thread validation: BLOCKED
No protocol-valid ChatGPT-authored thread exists (only the local fixture). `check-thread.mjs` was therefore **not** run, and a fixture run would not count under decision 0004. Posting and polling remain disabled.

## Acceptance
Decision 0005 records no acceptance criteria. Against what it does evidence (rehearsal executed; defect found, fixed, tested; full suite green): met. Against decision 0004's still-open prerequisite (real captured thread): **blocked**. M5 is **partially met; not complete**.

## Owner decisions remaining
1. Declare M5 complete as-is (documenting the fixture limitation, as M3 did), or require a real ChatGPT-authored thread first.
2. Authorize commit/push/PR of: `policy.mjs`, `agents-handoff.test.mjs`, `docs/investigations/T16-201.md`, this report (nothing is committed).
3. Whether to tidy the non-guarding poll-level test.
4. After merge, `PLAN.md` and decision 0005 (still say "uncommitted, no PR") need a matching update; not edited here.
