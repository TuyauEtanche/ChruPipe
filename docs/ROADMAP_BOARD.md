# Roadmap board

Board: <https://github.com/users/TuyauEtanche/projects/1> ("ChruPipe Roadmap", private, user-level project linked to this repository). Built for issue #5.

## Status field

| Status | Meaning | Set by |
|---|---|---|
| Inbox | New issue, not yet approved | Automatic (item added) |
| Ready | Owner approved; may start | Manual |
| In Progress | Work started | Manual; automatic on reopen |
| In Review | A PR is open | Manual |
| Dev Verification | Issue closed, change merged to `main` (Dev); the owner tests on Dev | Automatic (item closed, PR merged) |
| Released | Reached `stable` (production) | Manual |
| Closed | Closed as not planned, duplicate or invalid; no release follows | Manual |

Since decision 0012, a PR with `Closes #N` closes its issue when it merges into `main`. "Issue closed" therefore means "on Dev", which is why closing moves the item to Dev Verification and not to Released.

## Other fields

No custom fields. Labels are GitHub's defaults plus a few (`docs/ISSUE_CONVENTIONS.md`). The board shows Labels, Assignees, Linked pull requests and Parent issue. Dependencies use GitHub's native "blocked by" relationships.

## Workflows (GitHub built-in only)

On: Auto-add to project (repo filter `is:issue`), Auto-add sub-issues, Item added (Status Inbox), Item closed (Dev Verification), Item reopened (In Progress), Pull request merged (Dev Verification), Auto-archive (default: closed issues after 2 weeks).
Off: Auto-close issue, Pull request linked to issue, Code changes requested, Code review approved.

Limits: auto-archive filters cannot use project fields, so it cannot be limited to Released or Closed; widen its window if closed items still in Dev Verification should stay visible. No GitHub Actions or CI changes are involved.

## Views

"Board". The "Needs owner" and "By priority" views have nothing to filter on since decision 0017. Views and workflow settings can only be edited in the GitHub UI.

## Manual moves

Ready (owner approved), In Progress (work started), In Review (PR open), Released (reached `stable`), Closed (not planned, duplicate or invalid).

## Cloud limitation

Cloud sessions cannot read or write GitHub Projects (the API returns 403). So agents use the status line in the issue body (`docs/ISSUE_CONVENTIONS.md`), and board changes that need the API run in a device thread on the owner's PC with `gh` (token scope `project`).
