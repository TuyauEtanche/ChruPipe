---
name: implementation
description: Make a routine code change in ChruPipe (feature, fix, test, doc update) within the milestone scope. Use for ordinary implementation work.
---
# Implementation

1. Confirm scope against `docs/STATUS.md` and the binding decisions (`docs/UX_REDESIGN_IMPLEMENTATION_PLAN.md` section 3). If the change needs a new decision, stop and ask the owner.
2. Read only the files you will change plus their direct tests (`codebase-exploration` if unknown).
3. Write the failing test first, then the change. Reuse existing modules and avoid speculative abstraction. A file move is allowed only when an approved milestone plan or owner decision explicitly requires it; cite it. New packages (decision 0016): reuse what we have first; a test or build tool needs an Opus review agreeing it is needed; a package that ships in the app or runs on the server needs the owner's OK, asked with the reason.
4. Run the focused test after each change; `node scripts/check.mjs` before commit (see `verification`).
5. Version bump and CHANGELOG entry when pushing an app change to `main` (see `CLAUDE.md`, Branches).
6. Stage named files only. Never `git add -A`. Do not touch unrelated working-tree changes.

Post progress on the GitHub issue as you go (`docs/agents/PROTOCOL.md`); a message is never approval. Models: follow "Model use" in `docs/agents/PROTOCOL.md` (Sonnet default; Opus for architecture, security-sensitive code and unknown-cause debugging; anything under `docs/agents/SECURITY.md` stays on Opus).
