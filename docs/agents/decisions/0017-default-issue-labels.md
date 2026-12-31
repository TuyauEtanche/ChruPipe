# 0017: Issue labels go back to GitHub's defaults

- **Status:** Approved
- **Date / context:** 2026-12-25; type, priority, area, status and size labels had grown to about 40, which the owner found confusing.
- **Decision owner:** Owner, in the Claude project chat on 2026-12-25: "I'd like to simplify issue labels. There's too many of them and it's confusing. We definitely should use the default github ones, but anything else feels a bit overwhelming."
- **Follow-up (same chat, same day):** "maybe we could move this kind of info inside the issue itself and require agents to read them".
- **Options considered:** (a) keep the taxonomy from issue #4; (b) GitHub's defaults, keeping an extra label only where something stops working without it.
- **Decision:** (b). The only extras are `agents:queue` and `agents:halt` (agent system). `needs-owner` goes too: "I mostly ask you for what needs my approval, so if you rely on threads anyway to tell what needs my approval, then the tag isn't required."
- **Rationale:** the owner reads the issue list; the other labels mostly served agents, and nothing depends on them.
- **Consequences and constraints:** priority and status are one line at the top of the issue body, which agents read and keep current. The dormant agent poller (posting disabled, decision 0004) still names `needs-owner` in dry-run output. The label-to-issue mapping is saved in the project files (`labels/label-mapping-2026-12-25.jsonl`). Each open issue gets its line from its labels before any label is deleted. The `size/*` labels and their workflow need a separate OK because a CI workflow changes.
- **Supersedes:** none
- **Canonical records:** issue #231.
- **Follow-up (2026-12-25):** the owner chose "Delete them, PR sizes too" on a decision card in the project thread, so the `size/*` labels and `.github/workflows/pr_size_label.yml` are removed.
