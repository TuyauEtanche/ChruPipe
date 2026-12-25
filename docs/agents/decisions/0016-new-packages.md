# 0016: New packages: tools need an Opus review, shipped packages need the owner

- **Status:** Approved
- **Date / context:** 2026-12-25; the rule treated a test tool the same as a package that ships in the app.
- **Decision owner:** Owner, in the Claude project chat on 2026-12-25 ("Yes, that's perfect."), answering the proposal below.
- **Options considered:** (a) keep requiring an approved plan or owner decision for every new dependency; (b) split by where the package ends up.
- **Decision:** (b). Reuse what we have first.
  - **Test and build tools:** agents choose them, once an Opus review agrees they are needed.
  - **Packages that ship in the app or run on the server:** if one is really worth adding, ask the owner, with the reason.
- **Rationale:** every package is outside code to trust and keep updated, but a tool used only to test or build never reaches users or the server.
- **Consequences and constraints:** say in the PR which kind the package is, and for a tool, link the Opus review. A package used both ways, including a build tool that adds code to the shipped output, counts as shipped. Upgrades of existing packages, CI workflow changes and server or deploy changes keep their existing rules. The edit guard is unchanged and may still prompt when a manifest or lockfile is edited.
- **Supersedes:** none
- **Canonical records:** issue #224.
