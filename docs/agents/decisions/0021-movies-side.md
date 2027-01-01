# 0021: A Movies side fed by add-ons

- **Status:** Approved
- **Date / context:** 2027-01-01; the owner asked for a side of StaveCast's own after trying Stremio (issue #321).
- **Decision owner:** owner, project chat, 2027-01-01 (issue #328).
- **Options considered:** keep only the link to the separate Stremio app, or a side inside StaveCast that uses Stremio's add-ons.
- **Decision:** their own side using Stremio's add-ons; legal, direct-link videos only. Add-ons for the whole server and each profile's own (owner, 2027-01-01). The owner wants the privacy Stremio offers (see the issue's Privacy section). Building covers Dev. Production is not approved, nor is TorBox. The owner approved the mockup the same day.
- **Rationale:** little upkeep, and room for a controller layout and watch parties.
- **Consequences and constraints:** a source beside D1 (YouTube only). Torrents, Usenet, archives and FTP are dropped on the server. No source address is stored, logged or sent to an app (D11). Chosen in planning, open to change: own add-ons are allowed by default and limited to the built-in list of titles free in both Canada and the United States (the owner's rule, 2027-01-01) unless the admin lifts that; the admin can't see them. Server add-ons are limited the same way unless the admin lifts it for one.
- **Rule for agents:** on a real server, don't open anyone's history, lists or own add-ons. Use a test profile, or ask the person first.
- **Supersedes:** none
- **Canonical records:** issue #328
