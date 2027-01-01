# 0020: Watch parties

- **Status:** Approved
- **Date / context:** 2027-01-01; the owner asked to watch videos together, with Stremio content as the long-term goal.
- **Decision owner:** owner, project chat, 2027-01-01 (issue #323).
- **Options considered:** for the way in, an invite shown to every profile, or a code.
- **Decision:** YouTube videos first, 2 or 3 people, over the server's Tailscale network only, no Funnel. Building covers Dev. Production is not approved.
- **Rationale:** nothing new is opened to the internet, and no new package is needed.
- **Consequences and constraints:** every signed-in profile sees that a party is open, who started it and which video; only members see the rest. That invite was the coordinator's choice, not the owner's, and can be changed in `PartyHub.mayJoin`. Nothing about parties is stored.
- **Supersedes:** none
- **Canonical records:** issue #323
