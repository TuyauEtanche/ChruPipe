# 0003: Agent boundaries: Qwen read-only, no hosted fallback, no autonomous Claude

- **Status:** Approved (recorded retroactively; the decisions are the binding decisions of issues #3 and #16)
- **Date / context:** 2026-12-16 to 2026-12-17, when ETS (#3) and agent coordination (#16) were opened. Recorded here so a fresh session need not read both issue bodies.
- **Decision owner:** Owner, in the issue bodies and `CLAUDE.md` "Delegation to Qwen/OpenCode" (owner decision 2026-12-16).
- **Options considered:** not recorded in the repository at the time.
- **Decision:** Claude is the owner-directed engineering lead and starts only in owner-opened sessions. ChatGPT and Qwen may coordinate, investigate, review and prepare handoffs, never grant approval and never start or escalate into Claude. Qwen (`ollama/qwen3.5:4b`, local) is read-only. No automatic hosted or paid model fallback. Conservation is the permanent default.
- **Rationale:** cost and safety control; small local model output is unverified.
- **Consequences and constraints:** enforced and tested as listed in `SECURITY.md`; limits are documented there, notably that the prototype is not an isolation boundary.
- **Supersedes:** none.
- **Canonical records:** issues #3, #16; PRs #22-#27; `CLAUDE.md`.
