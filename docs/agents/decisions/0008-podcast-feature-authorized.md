# 0008: Podcast feature authorized, including M5.2a

- **Status:** Approved
- **Date / context:** 2026-12-21; the 2026-12-20 G6 run showed iOS pauses the Videos page player when the phone locks, so episodes need the Music audio engine. M5.2a was unauthorized (STATUS.md, issue #9).
- **Decision owner:** Repository owner, in the Claude project chat on 2026-12-21: "You have my approval for the entire Podcast feature, including M5.2a." O4 answered the same day: follow a show before its episodes are listed.
- **Options considered:** Scope proposal first (chosen first, posted on issue #9); implement now; hold until M5.1d is accepted.
- **Decision:** The podcast feature is authorized, including M5.2a (podcasts in the Music player) per the scope proposal on issue #9. O4: follow-only.
- **Rationale:** Backend and audio engine already support episodes; only the UI was missing, and it closes the G6 iPhone gap.
- **Consequences and constraints:** Work goes through PRs to `main` (0006, 0007). The approval does not cover production (`stable`), releases, deploys, dependency upgrades, CI changes or live/authenticated tests; those stay gated. M5.2b and later podcast milestones still follow the roadmap order (V1 device checkpoint after M5.2a).
- **Supersedes:** none
- **Canonical records:** issue #9 (proposal comment 7900157018), the M5.2a PR.
