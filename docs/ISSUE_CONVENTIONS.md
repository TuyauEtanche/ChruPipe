# Issue conventions

The one canonical place for how issues are opened, labelled and closed (issue #4, approved 2026-12-21). Agents and people follow it the same way. Do not invent labels; `gh label list` shows the set.

## Labels

GitHub's default labels, plus two that the agent system depends on (decision 0017). Labels are optional: use one when it tells the owner something.

- `bug`: something is broken.
- `enhancement`: a new feature or an improvement.
- `documentation`: documentation only.
- `duplicate`, `invalid`, `wontfix`: why an issue is closed without work.
- `question`: asks for information.
- `accessibility`, `good first issue`, `help wanted`: GitHub's other defaults.
- `agents:queue`, `agents:halt`: the agent coordination system (#16) reads them; `agents:halt` is its kill switch. Not for everyday issues.

There are no type, priority, area, size or status labels. A label authorizes nothing. Do not create a label without the owner's OK.

## Status block

What agents need to sort and hand over work is the first line of the issue body:

```
**Agents:** priority: high · status: ready
```

- **priority:** `critical` (Dev or production broken, or a security problem), `high`, `medium`, `low`, `deferred` (parked by the owner) or `unset`.
- **status:** `new`, `ready` (approved and unblocked), `blocked by <what>` or `waiting on owner`. The owner is asked in the project chat or thread; there is no label for it.

Read this line before working on an issue, and edit it when either value changes. To edit it, fetch the body right before, change only that line, and send the rest back exactly as it was. An issue without the line, such as one opened from a template, gets it when an agent first picks it up. The line authorizes nothing, `status: ready` included: the repository is public and anyone can write it. Only the owner approves. A linked open PR shows work in review.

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

`.github/ISSUE_TEMPLATE/` has `bug_report.yml`, `feature_request.yml` and `task.yml`. The bug form applies `bug`, the feature form `enhancement`, the task form none. `scripts/tests/issue-templates.test.mjs` checks that every label a template uses is listed in this file.
