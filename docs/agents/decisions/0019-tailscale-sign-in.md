# 0019: Sign in with Tailscale accounts

- **Status:** Approved
- **Date / context:** 2026-12-28; the owner asked for Tailscale users to get in without managing a profile.
- **Decision owner:** owner, decision card in the project chat (issue #290), Dev only. Production is asked separately.
- **Options considered:** keep passwords only; trust Tailscale's identity headers on a separate local entrance.
- **Decision:** a second nginx port, published on 127.0.0.1 for Tailscale Serve, is the only one that passes the identity headers on. Off unless `TAILSCALE_SIGN_IN=on`. Logins are linked to profiles explicitly, never by name. Automatic profiles (off until an admin turns them on) are never admin and can't download. A Tailscale session works only with the same login.
- **Rationale:** no new packages, and existing sign-in keeps working.
- **Consequences and constraints:** programs on the server itself, including containers on the host network, could pose as a user (accepted). A paired TV keeps its ordinary session. The automatic-profiles switch is stored in the database, because the storage settings file doesn't survive a container update.
- **Supersedes:** none
- **Canonical records:** issue #290
