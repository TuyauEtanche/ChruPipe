# 0005: Agent M5 (interoperability rehearsal) authorized; M5.5 is not

- **Status:** Approved (M5). M5.5: not approved.
- **Date / context:** 2026-12-17. After M4 (PR #27) the owner authorized M5 in ChatGPT. The verbatim instruction is not stored in this repository; this record relies on the owner's statements relayed for PR #28 and on the evidence below. Do not read more scope into it than is evidenced.
- **Decision owner:** Owner (explicit authorization of "the entirety of M5").
- **Options considered:** not recorded.
- **Decision:** M5 is authorized as a whole. Approved scope as evidenced: an owner-supervised interoperability rehearsal on branch `feature/m5-interop-rehearsal`, running the Qwen task T16-201 (dry-run, local model, read-only), followed by Claude's investigation and fix of the regression the rehearsal exposed. No other scope or acceptance criteria are recorded; none are invented here.
- **Preparation, execution, completion (kept distinct):**
  1. *Preparation:* worktree and preflight. M5 had **not formally begun** at this stage.
  2. *Execution:* T16-201 was then actually run (audit entries 2026-12-17 22:22-22:25 UTC; request from a local fixture, not a ChatGPT-authored thread; report stored as `docs/investigations/T16-201.md`, `unverified`, status ok). Claude then investigated and implemented the fix: a repeated `dedup_key` with a different scope is new work, not a pointer to another scope's report (`scripts/lib/agents/policy.mjs`, tests in `scripts/tests/agents-handoff.test.mjs`).
  3. *Completion:* **not reached.** That work was merged to `main` via PR #30 (merge commit `f57926e`); merging is not owner acceptance of M5 as complete. Closeout: `docs/investigations/M5-closeout.md` (partially met; blocked on the real thread of 0004). M5 is complete only when the owner says so.
- **Consequences and constraints:** M5.5 (assisted-automation pilot) remains **proposed only**. Posting, polling, scheduling, autonomous Claude and hosted fallback stay disabled (0003, 0004); M5 authorization does not touch them. The captured real ChatGPT-authored thread required by 0004 is not satisfied by a fixture.
- **Supersedes:** none.
- **Canonical records:** issue #16; PR #28; `PLAN.md`; `docs/investigations/T16-201.md` and `docs/investigations/M5-closeout.md` (on `main` since PR #30).
