# 0013: New sessions use Sonnet 5.6 and Opus 5.6

- **Status:** Approved
- **Date / context:** 2026-12-23; Sonnet 5.6 and Opus 5.6 became available and the owner was asked whether to move the project to them.
- **Decision owner:** Owner, in the Claude project chat on 2026-12-23 ("let's update future threads to 5.6 for both").
- **Options considered:** (a) stay on the 5.5 versions; (b) move new sessions to 5.6.
- **Decision:** (b). Sessions started from now on use Sonnet 5.6 where `PROTOCOL.md` "Model use" says Sonnet, and Opus 5.6 where it says Opus.
- **Rationale:** stronger models at a comparable expected cost per task (an estimate, not measured on this repository).
- **Consequences and constraints:** only the versions change; who does what stays as in 0009. Running sessions keep their model. Haiku is not covered. Authorizes nothing else (0003).
- **Supersedes:** none (adds versions to the tiers of 0009).
- **Canonical records:** issue #6.
