---
name: verification
description: Verify a change before commit or hand-off: focused tests, check.mjs, type check, and an honest report. Use before every commit and at milestone end.
---
# Verification

1. Focused first: `pnpm vitest run <file>` (frontend, `NODE_OPTIONS=--no-experimental-webstorage`) or `.\gradlew.bat test --tests "<pattern>"` (backend).
2. `node scripts/check.mjs` (changed suites vs `origin/main`). `--full` only at a milestone end. It already runs the TypeScript suite for frontend changes; do not run `pnpm tsc --noEmit` separately.
3. `git diff --check` and `git status --short`: confirm only intended files changed.
4. Report: the per-suite lines and failure excerpts only. Known failures are reported as KNOWN, skipped suites as NOT RUN with the reason. Never "should pass".
5. Fresh evidence only: do not claim a result from an earlier run after the code changed.
