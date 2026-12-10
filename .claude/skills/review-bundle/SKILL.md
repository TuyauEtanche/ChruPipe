---
name: review-bundle
description: Build a review folder (diff, file hashes, repo state, tool versions, last check summary) for an independent reviewer. Use when handing work off for review or at the end of a milestone.
---
# Review bundle

1. Run `node scripts/check.mjs` first so the bundle includes a fresh check summary (`logs/check-summary.txt`).
2. Run `node scripts/review-bundle.mjs [--base origin/test]`.
3. It writes `review/<timestamp>/`: `diff.patch` (tracked and untracked changes), `files.sha256`, `repo-state.txt`, `tools.txt`, `check-summary.txt`. It prints the folder path and a short summary.
4. Give the owner the folder path. Do not paste the diff into the conversation; the reviewer reads the files.
5. The folder is git-ignored. It changes nothing in Git (no staging).
