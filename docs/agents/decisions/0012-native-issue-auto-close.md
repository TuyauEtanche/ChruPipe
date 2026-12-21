# 0012: Issues close through GitHub's native closing keywords

- **Status:** Approved
- **Date / context:** 2026-12-21. The conventions from issue #4 said a merge to `main` never closes an issue and closing waited for owner acceptance, so issues stayed open after their work merged.
- **Decision owner:** Owner, in the Claude project chat on 2026-12-21 ("I think we wanted issues to resolve themselves when a PR related to them was merged, can we do that? Using github's features").
- **Options considered:** (a) keep manual closing after owner acceptance; (b) a workflow that closes issues; (c) GitHub's closing keywords in the PR body.
- **Decision:** (c). A PR that completes an issue says `Closes #N` in its body; merging into `main` (the default branch) closes the issue. Partial work says `Refs #N`.
- **Rationale:** no workflow or token to maintain, and the PR to issue link is visible in both places. Dev is the bar; the owner tests on Dev and reopens or files a new issue on a problem.
- **Consequences and constraints:** the keyword only acts on merges into `main`, not `stable` or comments. Tracking issues and multi-part tasks use `Refs`. Existing open issues are not closed by this decision; the owner decides those separately. Rules: `docs/ISSUE_CONVENTIONS.md` "Lifecycle", `PROTOCOL.md` "Progress on GitHub issues".
- **Supersedes:** none (replaces the closure rule written under `0008`/issue #4, which this record does not otherwise change).
- **Canonical records:** issue #4.
