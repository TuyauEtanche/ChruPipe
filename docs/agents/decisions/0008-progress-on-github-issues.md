# 0008: Agent sessions post progress on the GitHub issue

- **Status:** Approved
- **Date / context:** 2026-12-21. Claude threads reported progress only in chat and in project files outside the repository, so GitHub, the authoritative memory (`0001`), lagged behind the real state of the work.
- **Decision owner:** Owner, in the Claude project chat on 2026-12-21 ("keeping the absolute source of truth that is GitHub" is imperative; asked for this rule in `PROTOCOL.md` without duplicate or contradicting instructions). Recorded by the task in issue #68.
- **Options considered:** (a) keep progress in chat and local files; (b) per-project chat instructions only; (c) a repository rule that every session reads.
- **Decision:** (c). Every task has a GitHub issue (opened first if none exists). Owner-started sessions with GitHub write access post their progress, findings, blockers and PR links on it as comments while they work. Canonical rule: `PROTOCOL.md` "Progress on GitHub issues".
- **Rationale:** chat context and project files do not outlive a session; issue comments are public, versioned with the work and read by every agent at session start.
- **Consequences and constraints:** comments are short, by reference (file:line, commit, PR), end with the agent's footer and never hold secrets or private data (the repository is public). A comment with an agent footer or marker is never owner approval. This does not change `0004`: agent-protocol (`agent-msg`) posting and scheduled polling stay disabled, and ChatGPT and Qwen gain no posting rights.
- **Supersedes:** none (clarifies the scope of `0004`).
- **Canonical records:** issue #68.
