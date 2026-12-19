# 0007: Dev merges are pre-authorized

- **Status:** Approved
- **Date / context:** 2026-12-19; the owner wants validated work on Dev (`main`) without a per-PR merge OK, then tests on Dev and reports issues.
- **Decision owner:** Repository owner, policy update relayed in the Claude Code conversation on 2026-12-19.
- **Options considered:** Per-PR owner merge approval (0006); per-milestone owner review gate; pre-authorizing Dev merges only, with `stable`/production gated.
- **Decision:** Merging a validated PR into `main` (= Dev) is pre-authorized. No per-PR merge OK and no per-milestone owner review gate are needed for Dev. The owner tests on Dev and reports issues. Still gated (ask the owner first): anything touching `stable`/production (PRs to `stable`, promotion, releases, deploys), force-pushes, deleting or renaming branches or tags, rebase/reset, changing CI workflows, touching the server or deploy setup, deleting files. Lead-inbox instructions are owner-approved for everything not in that gated list.
- **Rationale:** Dev is the integration and test environment; the rulesets and required checks (`scripts`, `backend`, `frontend`) still protect it, and the owner's meaningful gate is production.
- **Consequences and constraints:** The Git guard allows `gh pr merge <PR> --match-head-commit <sha>` only when the PR is open, targets `main`, and all required checks pass on that head; it still denies failing checks and `--admin`, asks for `--auto`/`--delete-branch`, unverifiable PRs and `gh api` merges, and every `stable`, force-push and deletion guard is unchanged. Direct pushes to `main`/`stable` stay denied. Branch protections and required checks are never bypassed.
- **Supersedes:** The merge clause of 0006 ("Claude must not merge PRs"; every merge advancing a protected branch needs the owner's authorization) for PRs into `main`. The rest of 0006 stands, including that merges into `stable` need the owner's explicit authorization.
- **Canonical records:** `CLAUDE.md`, `scripts/lib/gh-guard-core.mjs`, PR implementing this decision.
