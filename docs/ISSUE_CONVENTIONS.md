# Issue conventions

The one canonical place for how issues are opened, labelled and closed (issue #4, approved 2026-12-21). Agents and people follow it the same way. Do not invent labels; `gh label list` shows the set.

## Labels

**`type:`** exactly one: `type: bug`, `type: feature`, `type: task`, `type: epic`, `type: research`.

**`priority:`** exactly one, and the only priority notation (no P1/P2 in titles or bodies):
- `priority: critical`: Dev or production is broken, or a security problem. Drop other work.
- `priority: high`: next up.
- `priority: medium`: planned.
- `priority: low`: when time allows.
- `priority: deferred`: parked by the owner.

**`area:`** at least one; several only when genuinely cross-cutting: `area: backend`, `area: frontend`, `area: extractor`, `area: music`, `area: videos`, `area: archive`, `area: infrastructure`, `area: tooling`, `area: security`.

**Status** (zero or one; remove it when it stops applying):
- `status: needs-triage`: new, labels incomplete.
- `needs-owner`: waits for the owner's approval or decision. It replaces the `status: awaiting-approval` named in issue #4.
- `status: ready`: approved and unblocked.
- `status: blocked`: say on what, in a comment.
- `status: needs-review`: a PR is open.

There is no "in progress" label: an assignee or a linked open PR says that. The roadmap board (`docs/ROADMAP_BOARD.md`) tracks lifecycle status in its own Status field, but the labels above are kept: cloud sessions cannot write to GitHub Projects, so the labels remain the agents' interface to the board.

Priority, authorization and status are separate. A priority label authorizes nothing.

**Legacy labels** `bug`, `enhancement`, `documentation`, `question`, `good first issue`, `help wanted`, `regression`, `security`, `breaking-change`, `accessibility` still exist. Do not apply `bug` or `enhancement` to new issues (use `type:`); the others may be added as extra tags. Do not delete any label without the owner's OK.

## Before creating an issue

Search open and closed issues for 2-4 keywords:

```
gh api -X GET search/issues -f q='repo:TuyauEtanche/ChruPipe is:issue <keywords>'
```

On a match, comment on the existing issue instead of creating a new one.

## Lifecycle

1. Work happens on a `feature/*` branch (or the session's assigned branch).
2. The PR targets `main`. If it completes the issue, its body says `Closes #N` (one keyword per issue, e.g. `Closes #4, closes #6`); if it is partial work, it says `Refs #N`. GitHub closes a `Closes` issue when the PR merges into `main` (the default branch), so the issue closes by itself (decision 0012).
3. Merge means the change is on Dev. Comment "On Dev in vX.Y.Z".
4. The owner verifies on Dev. A problem found there is reported as a new issue or by reopening the issue.
5. Closing is automatic. Do not close an issue by hand to mean "accepted"; reaching `stable` is a separate production step and not the closing bar.

The keyword works only in a PR body or commit message that lands on `main`; it does nothing in a PR to `stable` or in a comment. Use `Refs #N` whenever the issue must stay open, such as a tracking issue or a task with later parts.

## Commands

Claude Code skills in `.claude/skills/` (all use `gh api` REST, which works locally and in cloud sessions): `create-issue`, `plan-to-issues`, `start-issue`, `sync-issue`, `review-issue`, `create-pr`. They report the real result: the URL, or the exact error. Every comment they post ends with the Claude Code footer.

## Templates

`.github/ISSUE_TEMPLATE/` has `bug_report.yml`, `feature_request.yml` and `task.yml`. Each applies one `type:` label and `status: needs-triage`. `scripts/tests/issue-templates.test.mjs` checks that every label a template uses is listed in this file.
