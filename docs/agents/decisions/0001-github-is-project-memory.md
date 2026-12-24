# 0001: GitHub is the authoritative project memory

- **Status:** Approved
- **Date / context:** 2026-12-17. Agent sessions (ChatGPT, Claude, Qwen) lose context between conversations; state was spread over chats, local untracked files and issue comments.
- **Decision owner:** Owner, approved in chat 2026-12-17 and recorded by the task that created this record.
- **Options considered:** (a) keep state in conversations and local files; (b) a separate wiki or tool; (c) the repository plus its issues and PRs.
- **Decision:** (c). Conversations develop ideas; approved decisions, state, constraints, instructions and evidence are preserved in GitHub. Agents separate verified repository facts from recollection and assumption, do not silently change approved direction, and reconstruct current state before substantive work.
- **Rationale:** public audit trail, versioned, already used by all agents, no new service or cost.
- **Consequences and constraints:** entry point is `docs/agents/README.md`; every agent session starts from it (`CHATGPT_SESSION.md`, `CLAUDE.md` pointer). Documents must stay accurate: stale text is a defect. Never put secrets or protected data in memory files.
- **Supersedes:** none.
- **Canonical records:** `docs/agents/AUTONOMY_DIRECTION.md` section 6; issue #16.
