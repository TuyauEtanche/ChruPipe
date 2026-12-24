# ChruPipe: current status

Updated 2026-12-18 against GitHub `main` = `caf2c3e` (version 2.27.0). The M5.1d lines were updated on 2026-12-21 (G5/G6 results included); the `stable` line and issue #19 were updated on 2026-12-24 (production release 2.44.7); other sections still reflect 2026-12-18. This file is a current-state summary, not a substitute for the linked issue bodies, approved decisions or live GitHub checks. History belongs in `docs/archive/`.

## Branches and deployment

- `main` = Dev, currently `caf2c3e` / **2.27.0**. The webhook and 5-minute timer deploy `main` to Dev.
- `stable` = production, currently `efcb7b3` / **2.44.7**, released on 2026-12-24 with [PR #163](https://github.com/TuyauEtanche/ChruPipe/pull/163). Its files are identical to `main` `8781934`.
- Flow: `feature/*` -> `main` (Dev) -> `stable` (production). A merge to `main` is not a production release.
- Merging a validated PR into `main` (Dev) is pre-authorized once the required checks pass (decision 0007); the owner tests on Dev and reports issues. Anything touching `stable`/production, force-pushes, branch/tag deletion or renaming, rebase/reset, CI workflow changes, server/deploy setup changes and file deletion still need the owner's OK.
- There is no `Test` branch. The former `test` branch was deleted; the proposed Test-as-Dev architecture is not active.
- Active repository rulesets Protect main (29726645) and Protect stable (29726435) require pull requests, resolved review threads, merge commits only, prevent deletion/non-fast-forward updates, and require the exact `scripts`, `backend`, and `frontend` checks. No bypass actors are configured.
- The Build check and Screenshots workflows both completed successfully for the latest `main` merge `caf2c3e`; `scripts`, `backend`, `frontend`, `screenshots` and `publish` checks passed. Pushes to `stable` run the checks too since the 2.44.7 release (#19).

## Released to production in 2.44.7

- Podcast backend (M5.1a catalog, M5.1b subscriptions and episode sync), the application-wide interactive-first YouTube request gate, and M5.1c per-profile podcast user state.
- M5.1c (podcast user state) was explicitly authorized by the owner in issue #8 and merged in [PR #38](https://github.com/TuyauEtanche/ChruPipe/pull/38), version 2.27.0. It adds per-profile progress, follows, acknowledgements/history and import/export synchronization. Its accepted limitations are documented in `docs/PODCAST_USER_STATE.md`.
- Podcast UI: the owner authorized the whole podcast feature, including M5.2a, on 2026-12-21 (decision 0010, issue #9). M5.2a (podcasts in the Music player) is in progress on a PR; M5.2b follows the roadmap order after the V1 device checkpoint.
- M5.1d/S2 (media proxy hardening) was owner-authorized on 2026-12-19 and merged in [PR #43](https://github.com/TuyauEtanche/ChruPipe/pull/43), version 2.27.2 (merge `f3f527c`). Acceptance is still open: the owner ran G5 and G6 on Dev on 2026-12-20 (results in `docs/PODCAST_STREAMING_M5_1D_PLAN.md` section 16): G5 partial (proxy passes, link expiry not run), G6 partial (iOS background and lock-screen playback fail on the Videos page); the G7 code review is recorded in `docs/PODCAST_STREAMING_M5_1D_PLAN.md` section 15 and awaits the owner's review. See that file for gates and known limitations.
- S1 download hardening (client-supplied stream links are treated as selectors; the server re-extracts and validates permitted links/redirects) is present on `main`.
- Frontend M1-M4a playback, Videos and Music work, plus search suggestions.
- T1 tooling: `CLAUDE.md`, `.claude/`, `scripts/` (check, repo-state, review-bundle, git-guard).
- CI and updater fixes, including the deployment-check gate.

## Known limitations and observations

- Music start time has previously been observed at 5-15 seconds, including production; no dedicated open issue for this observation appears in the current open-issue inventory.
- iPhone downloads only progress while the app is open; the related UX work remains a known limitation.
- The YouTube "trending" kiosk name fails (5 of 6 kiosks previously worked).
- Two workflows finishing close together can delay a Dev deploy by up to the 5-minute timer interval.
- Known test baseline: `FeedAndDownloadsTest` has a Windows-only path failure; `LibraryApiTest` has an intermittent ordering/tie-break issue. Do not conflate these historical baseline findings with current CI results.
- Real iPhone/Safari/PWA behaviour and live YouTube end-to-end podcast behaviour have not been verified. PR #38 also explicitly records no live-device or live-server verification for M5.1c.

## Open issue inventory

All issues below were returned as **open** by GitHub on 2026-12-18. Issue state and authorization can change independently; consult the issue itself before starting work.

| Issue | Scope | Current authorization / status |
|---|---|---|
| [#2](https://github.com/TuyauEtanche/ChruPipe/issues/2) | Protect main and stable branches | Rulesets and required checks are active; issue remains open for remaining verification/follow-up |
| [#3](https://github.com/TuyauEtanche/ChruPipe/issues/3) | Emergency Token Saving (ETS) | In progress; signal validation pending; no automatic thresholds or modes |
| [#4](https://github.com/TuyauEtanche/ChruPipe/issues/4) | GitHub issue workflow | Open tooling epic |
| [#5](https://github.com/TuyauEtanche/ChruPipe/issues/5) | Roadmap board and automation | Board built (`docs/ROADMAP_BOARD.md`), PR #85 |
| [#6](https://github.com/TuyauEtanche/ChruPipe/issues/6) | Claude model selection and delegation | Open task |
| [#7](https://github.com/TuyauEtanche/ChruPipe/issues/7) | Videos and Music redesign umbrella | Binding product direction; child issues retain their own gates |
| [#8](https://github.com/TuyauEtanche/ChruPipe/issues/8) | Implement approved M5.1c design | Owner-authorized implementation merged in PR #38; issue remains open |
| [#9](https://github.com/TuyauEtanche/ChruPipe/issues/9) | Propose M5.2 redesign scope | M5.2a scope proposed and owner-authorized 2026-12-21 (decision 0010); implementation in progress |
| [#13](https://github.com/TuyauEtanche/ChruPipe/issues/13) | Debian IPv4 routing failure | Critical investigation; root cause not confirmed |
| [#14](https://github.com/TuyauEtanche/ChruPipe/issues/14) | Popular/Home feed pagination | Awaiting approval |
| [#16](https://github.com/TuyauEtanche/ChruPipe/issues/16) | Multi-agent coordination | Agent M5 implementation merged but milestone only partially met; see `docs/agents/PLAN.md` |
| [#18](https://github.com/TuyauEtanche/ChruPipe/issues/18) | PR size-label startup failure | Open infrastructure bug |
| [#19](https://github.com/TuyauEtanche/ChruPipe/issues/19) | Missing Build checks on stable pushes | Resolved: the 2.44.7 release commit on `stable` got its checks and deployed by itself |
| [#20](https://github.com/TuyauEtanche/ChruPipe/issues/20) | Recover video playback after failed retries | Open playback bug |
| [#33](https://github.com/TuyauEtanche/ChruPipe/issues/33) | Show publication date on watch page | Awaiting approval |
| [#34](https://github.com/TuyauEtanche/ChruPipe/issues/34) | Open channel from video author/avatar | Awaiting approval |
| [#35](https://github.com/TuyauEtanche/ChruPipe/issues/35) | Mobile landscape fullscreen | Awaiting approval |
| [#36](https://github.com/TuyauEtanche/ChruPipe/issues/36) | Desktop fullscreen after video completion | Awaiting approval |
| [#37](https://github.com/TuyauEtanche/ChruPipe/issues/37) | Scheduled YouTube live-event start information | Open issue; implementation authorization not recorded in its body |
| [#39](https://github.com/TuyauEtanche/ChruPipe/issues/39) | NewPipeExtractor 0.27.x podcast-tab roadmap | Planning only; dependency upgrade/implementation unauthorized |

## Open owner decisions and product constraints

| Id | Decision / unresolved information | Blocks |
|---|---|---|
| O3 | Original D9 v4 design text remains unrecovered. M5.1c was implemented from the binding summary and the interpretation in `docs/PODCAST_USER_STATE.md`; compare against the original if it becomes available. This no longer blocks the merged implementation. | Historical design comparison |
| O6 | YouTube-only staging (Y1 now, Y2 later) and the legacy policy in the archived plan. | Y1 |
| O7 | Connect for music/podcasts: in or out (current default out; podcast resume uses server progress). | No immediate work |
| O8 | Tauri: declare unsupported in docs or fund a real desktop target. | M7 |

O4 is resolved (owner, 2026-12-21): follow-only, a show's episodes are listed only after following it. O1 (Git checkpoint), O2 (M5.1b approval), and O9 (S1 priority) are historical decisions now resolved by the merged work. O5's `first_seen_at` semantics are recorded in `docs/PODCAST_USER_STATE.md`: it is first seen by this server, never a publication date; the later "new for you" rule is based on the follow's `subscribedAt`.

The podcast authorization (decision 0010) does not cover dependency upgrades, live/authenticated tests (G5/G6 need an explicit owner go-ahead), or production deployment. The owner must separately authorize those scopes.
