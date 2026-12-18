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
- `scripts/git-guard.mjs` (PreToolUse hook): read-only git plus everyday writes (add, commit, pull, switch, checkout, merge, restore, non-force push) run without asking. Force pushes are denied. Asks for: remote branch deletion (`push --delete`, `:ref`), branch/tag deletion, reset, rebase, stash, worktree changes, config writes, aliases, `-c`, indirect use (`find/xargs -exec git`, `$VAR` as command, unparseable text mentioning git), and rm/Remove-Item.
- `*.sh` files must be LF (`.gitattributes` enforces it). CRLF breaks them in WSL/Linux.
- The `lint` script is broken (ESLint is not installed). Do not use it.
- Read big files by line range or grep, never whole. Never read `node_modules`, build output, `data/`, `downloads/`, `backups/` (denied in settings).
- NOT RUN is not a pass. Report a skipped suite as NOT RUN with the reason.

## Branches
`feature/*` -> `main` (Dev; never force-push) -> `stable` (production).
Every push to main that changes the app bumps the version (fix: patch, feature: minor): `frontend/package.json` + `backend/build.gradle.kts` + a CHANGELOG entry, in the same commit or a final one before the push.

## Authorization
Stage, commit and non-force push freely (owner decision 2026-12-15). Without the owner's explicit OK in the current conversation, do not: force-push, create/delete/rename branches, merge, rebase, reset, stash, change CI workflows, touch the server or deploy setup, or delete files. Preserve unrelated work (other checkouts and worktrees, untracked files). Each milestone ends at an owner review gate.

## Docs
Map: `docs/PROJECT_INDEX.md`. Read `docs/STATUS.md` first (current state, known issues, queue, open owner decisions). Product decisions: `docs/UX_REDESIGN_IMPLEMENTATION_PLAN.md` by section (binding decisions: section 3; roadmap: section 14; owner decisions: section 16): grep the heading, then read a line range. `docs/archive/` holds history; read it only when asked. Project memory: GitHub is authoritative; for agents, autonomy, ETS or milestone work read `docs/agents/README.md` and `docs/agents/AUTONOMY_DIRECTION.md` first, separate verified facts from assumptions, never widen authority on your own, and record approved decisions in `docs/agents/decisions/`.

## Models and delegation
- Default: Sonnet for implementation, tests, docs. Opus (`/model`) only for hard architecture, complex debugging, and security-sensitive code or review; switch back afterwards. Subagents for simple read-only work use Haiku.
- Delegate only substantial read-only exploration (`code-explorer`) or an independent review (`reviewer`). One agent at a time; none for trivial lookups. No new MCP servers or hooks without a demonstrated need.
- Qwen has two separate mechanisms. (1) Raw local Ollama (`ollama run qwen3.5:4b --think=false 2>/dev/null`): optional, text-only, no file access, can invent paths; question first, then the selected evidence on stdin; skip it when the selection is empty; verify every path and symbol yourself (skill `codebase-exploration`); first call after idle ~50 s. (2) The scoped OpenCode runner `scripts/agents/qwen-run.mjs` under the `docs/agents/` protocol, with its own task envelope and limits (`docs/agents/SECURITY.md`): not used for ordinary exploration; use it only as that protocol directs.
- `/clear` between unrelated tasks; `/compact` at a task boundary; `/context` to inspect what is loaded.

## Skills
`codebase-exploration`, `implementation`, `verification`, `security-review`, `milestone-report`, `review-bundle`, `ci-status` in `.claude/skills/`. Load on demand; `docs/PROJECT_INDEX.md` says which document is authoritative for an area. Read only the documents the task needs.

## Reporting and token budget
- Replies to the owner are short: the outcome, plus only what the owner must do or decide now (an OK you need, the version and build code to check in the app menu after a push, a test to run on the phone). No code, diffs or whole logs: give file:line refs and commit hashes.
- Read by line range or grep; don't re-read a file you already have. Prefer the scripts in Commands. Test and verification procedure: skill `verification`; test rules: `.claude/rules/testing.md`.
- Quality is not negotiable: tests for new behaviour, check.mjs before every push, NOT RUN is never a pass.
- End a milestone with the `milestone-report` skill. Paste `repo-state.mjs` output; never hand-type Git state. Use `review-bundle` only when an independent review is requested, and `ci-status` to read CI runs.
