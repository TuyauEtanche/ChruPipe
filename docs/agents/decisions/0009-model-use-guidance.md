# 0009: Model use guidance (Haiku, Sonnet, Opus)

- **Status:** Approved
- **Date / context:** 2026-12-21; owner asked for a written model-use breakdown to be kept in the repository and applied to running threads without interrupting them. Implements the policy asked for in issue #6.
- **Decision owner:** Owner, in the Claude project chat on 2026-12-21 ("Please do both" to the proposed breakdown and the project default of Sonnet).
- **Options considered:** (a) one model for everything; (b) task-driven choice by tier; (c) automatic escalation of every task.
- **Decision:** (b). Guidance in `PROTOCOL.md` "Model use": Sonnet is the default, Opus for planning, security, unknown-cause debugging and final review, Haiku for mechanical read-only work. Guidance, not authorization.
- **Rationale:** quality where it matters, token-heavy work on the cheaper tier (ETS, `AUTONOMY_DIRECTION.md` section 5).
- **Consequences and constraints:** nothing here grants authority, enables a model, or allows a hosted or paid fallback (decision 0003). Running threads keep their model until they next pick up work; nothing is interrupted.
- **Supersedes:** none.
- **Canonical records:** issues #6 and #68; PR #69; examples added in the issue #6 follow-up (PR linked on the issue).
