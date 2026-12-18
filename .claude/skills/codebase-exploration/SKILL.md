---
name: codebase-exploration
description: Investigate how part of ChruPipe works before changing it. Use when the task needs more than two or three files read, or the location of the code is unknown.
---
# Codebase exploration

1. Open `docs/PROJECT_INDEX.md`, then only the document it names for the area. Do not re-investigate what `docs/STATUS.md` or a decision record already states.
2. Locate with `Grep`/`Glob` scoped to `frontend/src`, `backend/src` or `deploy`. No repository-wide searches.
3. Substantial exploration (many files, unknown entry point): delegate to the `code-explorer` agent (Haiku, read-only) instead of reading in the main session. One agent at a time; no parallel agents for a single question.
4. Optional first pass with local Qwen, only for text you already selected (see `CLAUDE.md`, "Local Qwen"):
   `git grep -n "<symbol>" -- <dir> | ollama run qwen3.5:4b --think=false 2>/dev/null`
   Prefix the question in the same stdin. Qwen has no file access and can invent paths; treat every path, line and function it names as a lead and open it before relying on it.
5. Verify findings yourself in the code (`path:line`) before acting. Report file:line, not pasted code.
