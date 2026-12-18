---
name: milestone-report
description: Template for the end-of-milestone report to the owner (max 20 lines). Use when finishing a milestone or work package.
---
# Milestone report

Run first: `node scripts/check.mjs` (add `--full` at milestone end) and `node scripts/repo-state.mjs`.
Give the report in your final reply; no report file. Never restate the assignment. Max 20 lines. Facts only, no hedging. No code or diffs: give file:line refs and commit hashes.

## Template
1. **Result**: one sentence: done / not done, and what the owner must decide.
2. **Commits**: hash + one line each.
3. **Checks**: the per-suite lines of `check.mjs` verbatim (PASS / FAIL / KNOWN / NOT RUN), whether `--full`, base ref.
4. **Mutation results**: per new test, the break you made and whether it failed (reverted). "None done" if none.
5. **NOT RUN and limitations**: each with its reason; what is unverified; follow-ups out of scope.
6. **Git state**: `repo-state.mjs` output in a code block. Never hand-type it.
