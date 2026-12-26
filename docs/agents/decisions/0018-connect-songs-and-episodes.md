# 0018: Connect covers songs and podcast episodes

- **Status:** Approved
- **Date / context:** 2026-12-25; issue #162 (sync everything between devices) needed an answer to open decision O7, whether Connect covers music and podcasts.
- **Decision owner:** Owner, who approved the two-device mockups and gave the go to build on 2026-12-25, as recorded on #162.
- **Options considered:** (a) Connect stays video-only, podcast resume uses server progress (the default until now); (b) songs and podcast episodes join Connect.
- **Decision:** (b). Songs and podcast episodes join Connect, and the user chooses what happens when two devices play at once.
- **Rationale:** the owner asked for everything, not only videos, to sync between devices through one shared mechanism.
- **Consequences and constraints:** answers O7. D4 (one audio engine, video keeps its own player), D9 (podcast reset model) and D11 (never persist stream URLs) are unchanged. Production needs a separate OK.
- **Supersedes:** none
- **Canonical records:** issue #162 ([approval](https://github.com/TuyauEtanche/ChruPipe/issues/162#issuecomment-8060514804)).
