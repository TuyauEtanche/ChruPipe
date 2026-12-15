---
name: ci-status
description: Read GitHub Actions status for a branch, read-only. Use to check whether CI passed or why it failed.
---
# CI status (read-only)

Only these commands:
- `gh run list --branch <branch> -L 5`
- `gh run view <id> --log-failed`

Report run name, conclusion and, on failure, the failing step and the first error lines. Do not re-run, cancel or dispatch workflows, and do not change CI. If `gh` is not authenticated, say so (`node scripts/env-check.mjs` shows it).
