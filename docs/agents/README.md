# ChruPipe project memory: start here

GitHub (this repository plus its issues and PRs) is the authoritative project memory (`decisions/0001`). A new human or AI session reconstructs the project from the files below, in this order. Do not rely on a previous conversation.

| # | Read | To learn |
|---|---|---|
| 1 | `AUTONOMY_DIRECTION.md` | Permanent direction, who decides what, the approved/proposed/unauthorized distinction |
| 2 | `PLAN.md` | Milestones and their actual status (done / in progress / proposed), ETS state, open owner decisions |
| 2b | `AUTONOMY_ROADMAP.md` | **Proposed** phased roadmap and readiness assessment for milestone-gated autonomy (authorizes nothing) |
| 3 | `decisions/` (index below) | Why things are the way they are; what supersedes what |
| 4 | `PROTOCOL.md`, `SECURITY.md`, `registry.json` | Message rules, enforced boundaries and known limits, agent identities and routes |
| 5 | `CLAUDE.md` (repo root), `docs/STATUS.md` | Engineering rules and authorization; product state |
| 6 | GitHub: open issues (#3 ETS, #16 agent coordination), open PRs, last commits on `main` | Live operational state (what is merged, open, passing). Authoritative for operational facts only; see the hierarchy below |
| 7 | `M3_REHEARSAL.md`, `rehearsal/`, `../investigations/`, `../ets/` | Evidence and history. Read only the part relevant to the task |

## Authority hierarchy (what wins when sources differ)
1. **The owner's explicit, current authorization** controls what is approved. An unambiguous explicit owner instruction is acted on and then recorded; agents do not keep asking for reconfirmation. Ordinary conversational suggestions, questions or musings are not decisions.
2. **Approved decision records** (`decisions/`) govern strategic direction, policy and authority.
3. **Current GitHub state** (code, branches, PRs, checks, issues) establishes operational state: what exists, what is merged, what passes.
4. **`PLAN.md`** summarizes project and milestone status. It must agree with 1-3; when it does not, it is wrong and gets fixed.
5. **Historical records and investigation reports** (`M3_REHEARSAL.md`, `rehearsal/`, `investigations/`, archives) are supporting evidence only, and Qwen reports stay `unverified` until checked.
Operational facts (is it merged, does it pass) come from level 3, never from a document or from memory. Authority (is it approved) comes from levels 1-2, never from repository state alone: a branch, a PR or a message does not approve anything. If a new explicit owner instruction supersedes an earlier decision, the agent acts on it, writes a superseding record, and updates the affected documents in the same change. If an instruction is ambiguous, or conflicts with a security boundary, ask once, briefly.

Naming caution: in `docs/agents/`, `M1`-`M5.5` are **agent-coordination milestones** (issue #16). The product redesign uses `M5.1c`, `M5.2` etc. in `docs/STATUS.md` and issue #7. They are unrelated; always say "agent M5" or "redesign M5.2" when ambiguous.

## Who finds the rules how
- **Claude Code:** `CLAUDE.md` is loaded automatically and points here ("Project memory" section).
- **ChatGPT:** suspended until the owner says otherwise (decision 0011). Do not start ChatGPT sessions.
- **Qwen:** loads no project instruction files (disabled by the runner, `SECURITY.md`). Its task envelope must carry what it needs; it never reads this memory on its own.
- **Any other agent:** add a `registry.json` entry and point it at this file.

## Maintenance rules
- **Decision made** → add `decisions/NNNN-slug.md` in the same PR that acts on it (or the next one); update the index below and any plan row it changes.
- **Work in progress** → progress, findings, blockers and PR links go on the task's GitHub issue as comments while working (`PROTOCOL.md` "Progress on GitHub issues").
- **State changed** (milestone done, PR merged, limit found) → update `PLAN.md` in the PR that caused it. Status words follow `AUTONOMY_DIRECTION.md` section 8.
- **Something found wrong** → add a superseding record or a dated correction; never silently edit history.
- **Chat-only agreement** → not yet memory. The agent that heard it records it as a *proposed* decision and asks the owner to confirm in chat or on the issue.
- Keep entries short; link to the issue or PR instead of copying it.

## Decision index
| # | Decision | Status |
|---|---|---|
| [0001](decisions/0001-github-is-project-memory.md) | GitHub is the authoritative project memory | Approved 2026-12-17 |
| [0002](decisions/0002-autonomy-direction-and-sequence.md) | Milestone-gated autonomy; sequence ETS, memory, progressive autonomy | Approved 2026-12-17 |
| [0003](decisions/0003-agent-boundaries-and-claude-token-safety.md) | Agent boundaries: Qwen read-only, no hosted fallback, no autonomous Claude | Approved 2026-12-16/17 (issues #3, #16) |
| [0004](decisions/0004-posting-and-polling-stay-disabled.md) | Posting and scheduled polling stay disabled | Approved 2026-12-17 (M4) |
| [0005](decisions/0005-m5-authorization.md) | Agent M5 (interoperability rehearsal) authorized; M5.5 not | Approved; M5 implementation merged (PR #30), partially met, not complete |
| [0006](decisions/0006-feature-branch-autonomy-and-protected-promotion.md) | Feature-branch commits/pushes and PR creation are pre-authorized; protected-branch merges remain owner-controlled (merge clause superseded for `main` by 0007) | Approved 2026-12-19 |
| [0007](decisions/0007-dev-merge-preauthorized.md) | Merging a validated PR into `main` (Dev) is pre-authorized; `stable`/production stays gated | Approved 2026-12-19 |
| [0008](decisions/0008-progress-on-github-issues.md) | Agent sessions post progress, findings and PR links on the task's GitHub issue (opened first if none exists); agent-protocol posting stays disabled (0004) | Approved 2026-12-21 (issue #68) |
| [0009](decisions/0009-model-use-guidance.md) | Model use guidance: Sonnet default, Opus for planning/security/review, Haiku for mechanical work; authorizes nothing | Approved 2026-12-21 (issue #6) |
| [0010](decisions/0010-podcast-feature-authorized.md) | The whole podcast feature is authorized, including M5.2a; O4 = follow-only | Approved 2026-12-21 |
| [0011](decisions/0011-chatgpt-suspended.md) | ChatGPT is suspended from the process until the owner says otherwise | Approved 2026-12-21 (issue #4) |
| [0012](decisions/0012-native-issue-auto-close.md) | PRs use `Closes #N`; merging into `main` closes the issue (`Refs #N` for partial work) | Approved 2026-12-21 (issue #4) |
| [0013](decisions/0013-sonnet-opus-5-6.md) | New sessions use Sonnet 5.6 and Opus 5.6; roles unchanged | Approved 2026-12-23 |
| [0014](decisions/0014-podcast-publisher-audio.md) | Podcasts may play the publisher's audio for episodes that aren't on YouTube, clearly marked (narrows D1 for podcasts only) | Approved 2026-12-24 (issue #157) |
| [0016](decisions/0016-new-packages.md) | New packages: test and build tools need an Opus review; packages in the app or on the server need the owner's OK | Approved 2026-12-25 (issue #224) |
| [0017](decisions/0017-default-issue-labels.md) | Issue labels go back to GitHub's defaults; priority and status move into the issue body | Approved 2026-12-25 (issue #231) |
| [0018](decisions/0018-connect-songs-and-episodes.md) | Connect covers songs and podcast episodes, and the user chooses what happens when two devices play (resolves O7) | Approved 2026-12-25 (issue #162) |
