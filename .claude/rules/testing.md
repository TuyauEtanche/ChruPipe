---
paths:
  - "**/*.test.*"
  - "**/*.spec.*"
  - "**/*Test.kt"
  - "**/test_*.py"
  - "scripts/tests/**"
---
# Testing rules
- A new behaviour needs a test that fails without it. Test first: write the test, run it against the pre-change implementation and confirm the expected failure, then implement and confirm it passes.
- Run the narrowest test first (`pnpm vitest run <file>`, `--tests "<pattern>"`), then `node scripts/check.mjs`. `--full` only at a milestone end.
- Show only failing tests and the per-suite lines of `check.mjs`; never paste passing-test lists or whole logs.
- Never weaken, skip or delete a test to get green. Known failures are listed in `CLAUDE.md` Gotchas; do not fix them in unrelated work.
- NOT RUN is not a pass: report it with the reason.
- Real device, iPhone/Safari/PWA and live YouTube behaviour need a recorded run before it is claimed.
