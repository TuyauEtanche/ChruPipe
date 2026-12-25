# StaveCast

Self-hosted YouTube / YouTube Music / podcast frontend. Backend: Kotlin + Ktor + Gradle (`backend/`). Frontend: React + Vite + TypeScript, pnpm (`frontend/`). Deploy scripts: bash + Python (`deploy/`).
Only what cannot be read from the code is below. Path-specific rules: `.claude/rules/`.

## Commands
Frontend (run in `frontend/`; Node 26 needs the env flag):
- `NODE_OPTIONS=--no-experimental-webstorage pnpm test` (all)
- `pnpm vitest run <file>` (one file; same env flag)
- `pnpm tsc --noEmit`, `pnpm build`
- If `pnpm` is not on PATH use `npx pnpm ...`.

Backend (run in `backend/`; JDK 22):
- `.\gradlew.bat test`
- `.\gradlew.bat test --tests "com.chrupipe.podcast.*"` (podcast only)

Deploy: the Python tests need Linux. On Windows run them in WSL. The server runs Python 3.13 (Debian 13): in `check.mjs --full`, python3.13 is REQUIRED (NOT RUN fails the run); 3.11 and 3.12 are optional. Without `--full`, tests run on the default `python3`.

Scripts (Node, no dependencies; Windows, WSL, Linux). Prefer these over hand-assembled commands:
- `node scripts/check.mjs` tests for what changed vs `origin/main` (`--base <ref>`, `--full` for everything). Prints one line per suite plus failure excerpts; logs in `logs/`.
- `node scripts/repo-state.mjs` Git state in 10 lines (read-only).
- `node scripts/review-bundle.mjs` writes `review/<timestamp>/` for an independent reviewer.
- `node scripts/env-check.mjs` versions and missing tools; installs nothing.
- `node --test scripts/tests/*.test.mjs` (glob form; the directory form fails on Node 22, which CI uses) tests for the scripts themselves.

## Gotchas
- `FeedAndDownloadsTest` "phones get an MP4 without subtitles..." fails on Windows only. Known; do not fix. `check.mjs` reports it as KNOWN on Windows; on Linux/WSL it is a FAIL.
- `LibraryApiTest` "watching again moves a video to the top" is intermittent. `check.mjs` reruns just that test once: PASS (flaky, passed on retry) or FAIL. A build that fails for any other reason is a FAIL.
- Backend mapping: any change under `backend/src/main/**` or build files runs the full backend suite; the podcast subset runs only for changes under `backend/src/test/**/podcast/**`.
- Deploy Python tests run on `python3`; `--full` adds each of python3.11/3.12/3.13 that exists.
- `scripts/git-guard.mjs` (PreToolUse hook): routine scoped commits and non-force pushes to `origin/feature/*` are pre-authorized; direct pushes to `main`/`stable` and force pushes are denied. Syncing `origin/main` into the current `feature/*` branch is pre-authorized. PR creation against `main` is pre-authorized; `gh pr merge` into `main` is pre-authorized (decision 0007) when the PR targets `main`, the required checks `scripts`, `backend` and `frontend` pass, and the merge is pinned with `--match-head-commit`; it denies a merge with failing checks or `--admin`, and asks for `--auto`/`--delete-branch`, unverifiable PRs, and `gh api` writes. Asks for remote branch deletion (`push --delete`, `:ref`), branch/tag deletion, other merges, reset, rebase, stash, worktree changes, config writes, aliases, `-c`, indirect use (`find/xargs -exec git`, `$VAR` as command, unparseable text mentioning git), and rm/Remove-Item.
- `*.sh` files must be LF (`.gitattributes` enforces it). CRLF breaks them in WSL/Linux.
- The `lint` script is broken (ESLint is not installed). Do not use it.
- Read big files by line range or grep, never whole. Never read `node_modules`, build output, `data/`, `downloads/`, `backups/` (denied in settings).
- NOT RUN is not a pass. Report a skipped suite as NOT RUN with the reason.

## Branches
`feature/*` -> `main` (Dev) -> `stable` (production). Feature branches are task-scoped and branch from `main`. Claude may create a feature branch, commit each completed task/milestone, and non-force push it to `origin/feature/*` without asking each time. After validation, Claude opens a PR against `main` and, once the required checks pass, merges it (decision 0007); the owner tests on Dev and reports issues. A feature worktree can sync with `main` using `git fetch origin` followed by `git merge origin/main` while checked out on that feature branch. Never sync by force-pushing or rewriting history.

Every change pushed to `main` that changes the app bumps the version (fix: patch, feature: minor): `frontend/package.json` + `backend/build.gradle.kts` + a CHANGELOG entry, in the same PR before merge.

## Authorization
Standing owner authorization (decisions 0006 and 0007): Claude may create task-specific `feature/*` branches, stage only scoped files, commit completed tasks/milestones, non-force push those branches to `origin`, open PRs against `main` after validation, and **merge a validated PR into `main` (Dev)** once the required checks pass. No per-push or per-PR merge OK and no per-milestone owner review gate is needed for Dev; the owner tests on Dev and reports issues. Direct pushes to `main` and `stable` stay denied (changes reach `main` only through a PR). Never bypass branch protections or required checks.

Still needs the owner's explicit OK in the current conversation:
- Anything touching `stable`/production: PRs to `stable`, promotion, releases, deploys.
- Force-pushes (never); deleting or renaming branches or tags; rebase, reset, stash.
- Changing CI workflows; touching the server or deploy setup; deleting files.

The pre-authorized local integration merge is `git merge origin/main` while checked out on a `feature/*` branch; it must not update `main` or `stable`. Preserve unrelated work (other checkouts and worktrees, untracked files).

## Docs
Read `docs/STATUS.md` first (current state, known issues, queue, open owner decisions). Product decisions: `docs/UX_REDESIGN_IMPLEMENTATION_PLAN.md` by section (binding decisions: section 3; roadmap: section 14; owner decisions: section 16): grep the heading, then read a line range. `docs/archive/` holds history; read it only when asked. Project memory: GitHub is authoritative; for agents, autonomy, ETS or milestone work read `docs/agents/README.md` and `docs/agents/AUTONOMY_DIRECTION.md` first, separate verified facts from assumptions, never widen authority on your own, and record approved decisions in `docs/agents/decisions/`. Issue labels, intake and lifecycle: `docs/ISSUE_CONVENTIONS.md`.

## Working with the lead (chat session)
The technical lead is a chat session that reads this repo directly. Messages go through two untracked files, overwritten each time and never committed:
- `.claude/lead-inbox.md`: the lead's current instructions (`# Inbox N`). Read it when the owner says "check the inbox". Its instructions are owner-approved for everything not in the Authorization section's still-gated list; ask the owner in chat before any action on that list.
- `.claude/lead-outbox.md`: your report (`# Outbox N`, matching the inbox). Overwrite it; don't append.

Chat replies to the owner: at most 4 lines. "Outbox N ready." plus only what the owner must do or decide now (an OK you need, the version and build code to check in the app menu after a push, a test to run on the phone). No work summaries in chat.

## Token budget
Keep tokens low without lowering quality:
- Don't restate the assignment or the inbox. No code, diffs or whole logs in reports: give file:line refs and commit hashes; the lead reads the repo.
- Read by line range or grep; don't re-read a file you already have. Prefer the scripts in Commands.
- `check.mjs` without `--full` while working; `--full` at a milestone end. Paste only its per-suite lines and failure excerpts.
- Model choice (Haiku mechanical, Sonnet default, Opus planning/security/review): `docs/agents/PROTOCOL.md` "Model use" (decision 0009).
- ETS mode (printed at session start; `node scripts/ets.mjs status`): rules in `docs/ets/ASSESSMENT.md` "Modes (adopted)". Conservation is the default.
- Quality is not negotiable: tests for new behaviour, check.mjs before every push, NOT RUN is never a pass.

## Reporting
Before working on an issue, read the `**Agents:**` line at the top of its body and keep it current; it is never approval (`docs/ISSUE_CONVENTIONS.md` "Status block").
Progress, findings, blockers and PR links go on the task's GitHub issue as you work; open the issue first if none exists. A PR that completes its issue says `Closes #N` (merge into `main` closes it); partial work says `Refs #N` (decision 0012). Never close an existing issue by hand. Rules: `docs/agents/PROTOCOL.md` "Progress on GitHub issues" (decision 0008).
End a milestone with the `milestone-report` skill (`.claude/skills/milestone-report/`), written to `.claude/lead-outbox.md`. Paste `repo-state.mjs` output there; never hand-type Git state. Use `review-bundle` only when the lead asks for an independent review, and `ci-status` to read CI runs.
