# 0004: Posting and scheduled polling stay disabled

- **Status:** Approved (owner approved M4 and delegated its decisions)
- **Date / context:** 2026-12-17, M4 activation prerequisites (PR #27).
- **Decision owner:** Owner; M4 decisions recorded in `PLAN.md` "Milestone 4".
- **Options considered:** enable posting and a scheduled poll after the demo; keep both disabled until a real thread is captured.
- **Decision:** `rules.posting_enabled: false`, `--post` refused, no scheduled polling. Enabling needs a separate owner decision after one real, ChatGPT-authored, owner-supervised thread is captured and passes `check-thread.mjs`.
- **Rationale:** comments would carry the owner's GitHub identity, `from` is self-declared, 4B-model reports are unverified, and an unattended loop adds risk without benefit while the owner is the relay.
- **Consequences and constraints:** this documentation work changes none of it. Until superseded, no agent enables posting, polling, scheduling or autonomous Claude invocation.
- **Supersedes:** none.
- **Canonical records:** PR #27; `PLAN.md` "Milestone 4"; `M3_REHEARSAL.md`.
