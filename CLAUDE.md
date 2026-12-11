# ChruPipe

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
- `node scripts/check.mjs` tests for what changed vs `origin/test` (`--base <ref>`, `--full` for everything). Prints one line per suite plus failure excerpts; logs in `logs/`.
- `node scripts/repo-state.mjs` Git state in 10 lines (read-only).
- `node scripts/review-bundle.mjs` writes `review/<timestamp>/` for an independent reviewer.
- `node scripts/env-check.mjs` versions and missing tools; installs nothing.
- `node --test scripts/tests/*.test.mjs` (glob form; the directory form fails on Node 22, which CI uses) tests for the scripts themselves.

## Gotchas
- `FeedAndDownloadsTest` "phones get an MP4 without subtitles..." fails on Windows only. Known; do not fix. `check.mjs` reports it as KNOWN on Windows; on Linux/WSL it is a FAIL.
- `LibraryApiTest` "watching again moves a video to the top" is intermittent. `check.mjs` reruns just that test once: PASS (flaky, passed on retry) or FAIL. A build that fails for any other reason is a FAIL.
- Backend mapping: any change under `backend/src/main/**` or build files runs the full backend suite; the podcast subset runs only for changes under `backend/src/test/**/podcast/**`.
- Deploy Python tests run on `python3`; `--full` adds each of python3.11/3.12/3.13 that exists.
- `scripts/git-guard.mjs` (PreToolUse hook) is an allowlist: only read-only git forms (status, log, diff, show, rev-parse, ls-files, ls-tree, ls-remote, cat-file, blame, grep, describe, merge-base, shortlog, reflog show/list, fetch, remote -v/get-url, branch/tag list forms, stash list, worktree list, config get/list, help, version) run without asking. Every other git use asks (add, pull, apply, gc, config writes, aliases, `-c`), force pushes are denied, and indirect use (`find/xargs -exec git`, `$VAR` as command, unparseable text mentioning git) asks. Also asks before rm/Remove-Item.
- `*.sh` files must be LF (`.gitattributes` enforces it). CRLF breaks them in WSL/Linux.
- The `lint` script is broken (ESLint is not installed). Do not use it.
- Read big files by line range or grep, never whole. Never read `node_modules`, build output, `data/`, `downloads/`, `backups/` (denied in settings).
- NOT RUN is not a pass. Report a skipped suite as NOT RUN with the reason.

## Branches
`feature/*` -> `test` (Dev; fast-forward only; never force-push) -> `main` (release, by PR) -> `stable` (production).

## Authorization
Without the owner's explicit OK in the current conversation, do not: stage, commit, push, create/delete/rename branches, merge, rebase, reset, stash, change CI workflows, touch the server or deploy setup, or delete files. Preserve unrelated work (other checkouts and worktrees, untracked files). Each milestone ends at an owner review gate.

## Docs
Read `docs/STATUS.md` first (current state, known issues, queue, open owner decisions). Product decisions: `docs/UX_REDESIGN_IMPLEMENTATION_PLAN.md` by section (binding decisions: section 3; roadmap: section 14; owner decisions: section 16): grep the heading, then read a line range. `docs/archive/` holds history; read it only when asked.

## Reporting
End a milestone with the `milestone-report` skill (`.claude/skills/milestone-report/`). Paste `repo-state.mjs` output; never hand-type Git state. Use `review-bundle` when handing off for independent review and `ci-status` to read CI runs.
