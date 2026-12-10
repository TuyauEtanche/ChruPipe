---
name: milestone-report
description: Template for the end-of-milestone report (max 30 lines). Use when finishing a milestone or work package and reporting to the owner.
---
# Milestone report

Run first: `node scripts/check.mjs` (add `--full` at milestone end) and `node scripts/repo-state.mjs`.
Never restate the assignment. Max 30 lines. Facts only, no hedging.

## Template
1. **Result**: one sentence: done / not done, and what the owner must decide.
2. **Files changed**: one line per file with its SHA-256 (from `files.sha256` of `node scripts/review-bundle.mjs`, or `sha256sum`). Group by area.
3. **Checks**: paste the per-suite lines of `check.mjs` verbatim (PASS / FAIL / KNOWN / NOT RUN with counts and time). Say whether it was `--full` and the base ref.
4. **Mutation results**: for each new test, the deliberate break you made, whether the test failed, and that you reverted it. "None done" if none.
5. **NOT RUN**: each item with its reason. NOT RUN is never a pass.
6. **Limitations**: what is unverified (devices, live YouTube, other OS), known failures left alone, follow-ups out of scope.
7. **Git state**: paste the output of `node scripts/repo-state.mjs` in a code block. Never hand-type it.
8. **Review bundle**: path of the `review/<timestamp>/` folder, when one was made.
