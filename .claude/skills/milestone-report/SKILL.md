---
name: milestone-report
description: Template for the end-of-milestone report to the lead (max 20 lines), written to .claude/lead-outbox.md. Use when finishing a milestone or work package.
---
# Milestone report

Run first: `node scripts/check.mjs` (add `--full` at milestone end) and `node scripts/repo-state.mjs`.
Write the report to `.claude/lead-outbox.md` (overwrite; heading `# Outbox N` matching the inbox number).
Never restate the assignment. Max 20 lines. Facts only, no hedging. No code or diffs: the lead reads the repo.

## Template
1. **Result**: one sentence: done / not done, and what the owner or lead must decide.
2. **Commits**: hash + one line each.
3. **Checks**: the per-suite lines of `check.mjs` verbatim (PASS / FAIL / KNOWN / NOT RUN), whether `--full`, base ref.
4. **Mutation results**: per new test, the break you made and whether it failed (reverted). "None done" if none.
5. **NOT RUN and limitations**: each with its reason; what is unverified; follow-ups out of scope.
6. **Git state**: `repo-state.mjs` output in a code block. Never hand-type it.

Also post a short end-of-milestone comment on the task's GitHub issue (result, PR and commit links, check verdicts, what is still open) per `docs/agents/PROTOCOL.md` "Progress on GitHub issues". The outbox is untracked and is not project memory.

Chat reply to the owner: at most 4 lines, "Outbox N ready." plus only what the owner must do or decide now.
