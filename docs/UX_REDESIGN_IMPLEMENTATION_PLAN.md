# ChruPipe: Consolidated Product Blueprint and Implementation Plan

**Status:** long-term product blueprint, written 2026-12-10 and reconciled with GitHub on 2026-12-18. Live operational state is summarized in `docs/STATUS.md`; current GitHub issues, merged PRs and owner decisions supersede any conflicting status snapshot in this blueprint. Historical design reasoning and dated evidence below are retained as history.
**Supersedes:** the M0 plan's §5, §7 (RSS), §12, §16 milestone order and every older roadmap. The original M0 audit is kept unchanged as **Appendix A** (the handoff still cites it as "Plan §n"). The Expanded Overnight Assessment (six reports, 2026-12-09) is reconciled here; where this document disagrees with them, this document wins and §8/§9 say why.
Evidence labels used below: **[V]** verified by reading code or by a recorded test run; **[I]** strong inference from code, not executed; **[R]** recommendation; **[?]** unresolved.

---

## 1. Executive assessment

- **Videos and Music are mature and must be preserved.** The current Dev branch is `main` at 2.27.0 (`caf2c3e`); production `stable` remains at 2.24.0. Remaining Videos/Music work is gap-filling, not a rebuild.
- **Podcast backend and user state exist; the podcast UI does not yet.** Catalog, search, link resolution, subscriptions, episode sync and refresh (M5.1a/b) are present. M5.1c per-profile progress, saved/follow state, acknowledgements/history and import/export synchronization was owner-authorized in issue #8 and merged in PR #38. The owner authorized the whole podcast feature, including M5.2a, on 2026-12-21 (decision 0010); M5.2a adds the first podcast UI in Music.
- **M5.1d remains a separate streaming-validation milestone.** Episodes use YouTube video IDs and the existing music engine/proxy path; do not infer that M5.1c's user-state merge proves live long-episode streaming. M5.1d is not included in PR #38.
- **Historical download SSRF finding: addressed on current `main`.** The current `DownloadSafety` implementation treats client-provided links as selectors, re-extracts current stream links on the server, and checks allowed host shape and public DNS addresses for every fetch/redirect hop. The source documents a remaining DNS-rebinding limitation because the checked address is not pinned to the HTTP connection. See `backend/src/main/kotlin/com/chrupipe/services/DownloadSafety.kt` and the S1 status in `docs/STATUS.md`.
- **Historical profile-deletion omission: addressed on current `main`.** `UserRepository.delete` now deletes podcast subscriptions and calls `PodcastUserStateRepository.deleteAll(userId)` in the profile-deletion transaction.
- **The YouTube-only decision simplifies the riskiest code** (provider registry, SoundCloud headers on every proxied request, multi-service search/trending/channel/import paths) and lets the proxy and downloads become YouTube-specific. Legacy non-YouTube records are identifiable without a schema change (their `video_id`/`url` is a full non-YouTube URL) and must be kept readable.
- **Historical process risk:** the statement that M1–M5.1b work was uncommitted described the 2026-12-10 checkpoint, not the current repository. The relevant work has since been merged; consult live PRs and `docs/STATUS.md` for current state.
- **Live/device validation remains outstanding.** No real iPhone, lock-screen or live YouTube end-to-end validation is claimed here. Podcast device validation can only occur after an authorized user-facing podcast UI is implemented.

## 2. Authoritative product vision

ChruPipe is one self-hosted application with two distinct, integrated media experiences over shared infrastructure.

- **Videos (YouTube-inspired):** home and discovery, recommendations from available source data, search with suggestions and filters where the source supports them, playback with quality/subtitles/SponsorBlock/PiP, history and resume, subscriptions and feed, channels, playlists, Watch Later, downloads and on-device copies, comments where supported, responsive layouts.
- **Music (Spotify-inspired, no Spotify account or API):** Music home, search, artists, albums, tracks, playlists, Liked Songs, saved albums, followed artists, Recently Played, Your Library, queue, persistent playback with mini and expanded players, Media Session, desktop three-panel and phone layouts. **Podcasts live inside Music** (YouTube podcast shows and episodes, played by the same audio engine).
- **Shared:** app shell and routing, API transport, profiles and auth, extraction (NewPipeExtractor; raw InnerTube only for podcasts, isolated), server persistence (SQLite), preferences, notifications, search infrastructure, playback lifecycle services, responsive and accessibility primitives. Videos and Music keep separate presentation components and players.
- **Source scope:** YouTube and YouTube Music only (see §3). Spotify is a design reference only.
- It is an expansion of the existing application. No rewrite of shell, backend, database, or playback engine.

## 3. Superseded and current product decisions

### Current, binding
| # | Decision | Source |
|---|---|---|
| D1 | **YouTube-only:** YouTube, YouTube Music and YouTube podcasts remain; SoundCloud, PeerTube, Bandcamp, media.ccc.de, Odysee are discontinued. Legacy records are preserved, not deleted. Podcasts only: an episode that isn't on YouTube may play the publisher's audio, clearly marked (`docs/agents/decisions/0014-podcast-publisher-audio.md`). | Owner, 2026-12-10; 2026-12-24 |
| D2 | Keep the Videos/Music mode switch, the Music tab bar and the desktop three-panel Music layout. No generic bottom nav. Matching tab bars on Videos and Archive are allowed (`docs/agents/decisions/0015-shared-navigation.md`). | Owner, post-M0; 2026-12-24 |
| D3 | Podcasts belong inside Music, using the app-wide audio engine. | Owner, post-M0 |
| D4 | One audio engine (`music/player.ts`), independent of page lifecycles; video keeps its own player (`Watch.tsx`). No merge. | M0, M2 |
| D5 | Podcasts stream (no whole-file download); music keeps whole-song blob download + prefetch. | M2(b) |
| D6 | Podcast discovery only from an explicit server-parsed `LOCKUP_CONTENT_TYPE_PODCAST` flag; manual add by playlist link with evidence/override rules; channels/handles cannot be followed (409). | M5.1a/b |
| D7 | Raw InnerTube stays isolated under `features/podcast/source/` behind `PodcastSource`/`InnerTubeTransport`. | M5.0/M5.1a |
| D8 | Refresh rules: partial refreshes never overwrite an authoritative snapshot; only COMPLETE snapshots count misses; episodes are never deleted for disappearing; hidden episodes can reappear; stale-cursor protection; bounded queue and rate limits. | M5.1b |
| D9 | M5.1c reset model (v4): reset-aware LWW; independent progress and history gates/epochs; random reset tokens (not timestamps alone); per-episode tombstones keyed by `(user_id, video_id)`, max 50,000 per user, never silently evicted; a rejected stale event is not retried; clear-all rotates the progress epoch and deletes per-episode tombstones atomically; import respects the reset model; existing data survives. | M5.1 design review |
| D10 | Each milestone ends at an owner review gate. Per root `CLAUDE.md`, staging, committing and non-force pushing are allowed within an owner-approved scope; force-push, branch create/delete/rename, merge, rebase, reset, stash, CI workflow changes, server/deployment changes and deletion remain reserved for explicit authorization in the current conversation. Production changes always require owner approval. | Root `CLAUDE.md`, Authorization |
| D11 | Never persist stream URLs for new features (signed, IP-bound, expiring). | M0 |

### Deferred or excluded (not forgotten; do not implement without a new decision)
M2(e) queue reorder/clear/manual-vs-context · hover video previews · related artists · singles/EP classification (M4b) · offline podcasts · native iOS (unless device testing proves Safari/PWA insufficient) · channels (UC/UULF uploads) as podcast sources · podcast placeholder/unavailable-episode view · Music search suggestions · playlist drag-and-drop · RSS podcasts (now superseded by D1) · topic/channel chips on Home.

### Superseded
| Old item | Superseded by |
|---|---|
| Plan §7 "design a `provider` column (`youtube`\|`rss`)", `setStreamSourceResolver` for enclosures | D1: no RSS; episode playback uses the video-id path |
| Carried-forward item "per-host Referer/Origin, preserve SoundCloud behaviour" | D1: replace with a YouTube-specific header policy (§9 S2) |
| Overnight report F-02/A2 "per-host policy table keeping SoundCloud" | Same |
| Overnight report R1/B1 "versioned migrations required before M5.1c (non-additive)" | §10: M5.1c tables are new tables, additive; a migration ledger is optional, not a prerequisite |
| Original M5–M7 sequence | §14 roadmap |
| Plan §0/§5 statements that podcasts, speed, sleep timer, streaming do not exist | Delivered in M2/M5.1a/b |

## 14. Revised milestone roadmap
**Proposal, not a decision.** Except for the rows that record approved work (M5.1b-R and the application-wide YouTube gate are done and approved as part of M5.1b), this roadmap is a recommended order. No later milestone is authorized by it. M5.1c was authorized separately by the owner in GitHub issue #8, is implemented and is **owner-approved** (see `docs/PODCAST_USER_STATE.md` for the accepted limitations). The podcast feature (M5.2a onward) was authorized on 2026-12-21 (decision 0010); production deployment is not.

Every milestone: owner authorization before starting, review gate at the end, docs updated, no Git action without separate authorization.

| Order | Milestone | Objective | Dependencies | Deliverables / likely files | Tests | Acceptance | Must not change |
|---|---|---|---|---|---|---|---|
| 0 | **P0 Blueprint** (this doc) | one authoritative plan | — | this file, handoff | — | owner approval | — |
| 1 | **G0 Git checkpoint** (owner-run or owner-authorized) | protect M1–M5.1b | P0 | commits per §15.3 | full suites before | `git status` clean except intended; CI green | content of approved work |
| 2 | **M5.1b-R** | close B1/B2, approve M5.1b (done and approved; see "Current status and branch scope") | G0 | `UserRepository.kt`, `PodcastRoutes.kt`, `RequestGate.kt`, tests | focused podcast + full backend | 217+ podcast tests pass; new tests fail without the fix | D8 rules |
| 3 | **T0 Test hygiene** | trustworthy green | G0 | `FeedAndDownloadsTest.kt`, `Repositories.kt` (history order) | 10 consecutive full backend runs on Windows | 0 failures | test intent |
| 4 | **S1 Download hardening** | remove SSRF | G0 | `DownloadRoutes.kt` (+ `ExtractorService` reuse), `StartDownloadRequest`, frontend download call | SSRF refusal tests, resume/retry tests | private/loopback/redirect-to-private refused; downloads still work | phone MP4/MKV behaviour |
| 5 | **Y1 YouTube-only, stage 1** | simplify safely | S1 | §7.1 ADAPT/REMOVE items | legacy-record tests (list, export, delete), search/stream reject non-YouTube | no provider selector; legacy rows visible and removable; no data loss | user data |
| 6 | **S2 Proxy policy** | YouTube-specific, safe proxy | Y1 | `StreamProxyRoutes.kt` | header/hop/Range/idle-timeout/log-redaction tests; existing 9 Range tests | music, video, podcast playback unchanged in smoke | Range semantics, `Accept-Ranges` fix |
| 7 | **D1 SQLite hardening** | safe concurrent writes | G0 | `DatabaseFactory.kt` | real-DB-copy upgrade, concurrent writers | no "database is locked" under test load; data intact | schema |
| 8 | **M5.1c** (owner-authorized; merged to `main` in PR #38, commit `caf2c3e`, version 2.27.0) | podcast user state | M5.1b-R and approved D9 contract; owner authorization in issue #8 | §11 and `docs/PODCAST_USER_STATE.md` | PR #38 backend/frontend tests and CI | implementation merged; accepted limitations remain documented | D9 |
| 9 | **M5.1d** | podcast streaming validated | S2 | §11 | §11 | one live long-episode run recorded | engine streaming logic |
| 10 | **M5.2a** | usable podcasts in Music | M5.1c, M5.1d | §11 | render tests, smoke m5 | add/follow/play/resume/speed/skip/sleep work at 3 widths | D2, D4, music UX |
| 11 | **V1 device checkpoint** | early real-device evidence | M5.2a | handoff record | owner checklist §13 | results recorded | — |
| 12 | **M5.2b** | podcast library | M5.2a, V1 | §11 | render + smoke | — | — |
| 13 | **P5 Videos/Music gap-fill** | §12 items 3–6 | Y1 | per item | per item | per item | shipped features |
| 14 | **M6 Platform** | §13 | M5.2b | manifest, `sw.js`, docs | device matrix | recorded | — |
| 15 | **M7 Release** | regression and release | all | CHANGELOG, versions (`frontend/package.json`, `backend/build.gradle.kts`), README, OpenAPI, Tauri status | full suites Win+Linux, Docker build/run, real-DB migration copy, smoke | green; documented unsupported items | — |
| opt | **Y2**, **S3**, M2(e), Connect for audio, offline podcasts | only by separate decision | — | — | — | — | — |

## 15. Testing and acceptance criteria

### 15.1 Commands (Windows dev machine)
- Frontend: `NODE_OPTIONS=--no-experimental-webstorage npx pnpm test` (Node 26 needs the flag), `npx tsc --noEmit`, `npx pnpm build`.
- Backend: `.\gradlew.bat test` (JDK 22); focused: `.\gradlew.bat test --tests "com.chrupipe.podcast.*"`.
- Smoke (manual, mocked API, Edge + playwright-core): `frontend/smoke/*.mjs` per `frontend/smoke/README.md`.
- Baseline as of 2026-12-09 for this exact tree: frontend 53 files / 427 pass, `tsc` clean; backend 390 tests, 1 known failure (`FeedAndDownloadsTest` path); `LibraryApiTest` intermittent.

### 15.2 General acceptance rules
Focused tests after each change, full suites at each milestone end; new behaviour has a test that fails without it; new packages follow decision 0016; record exact results and known failures in the handoff; device/live claims only with a recorded run; CI (`build_check.yml`, Linux) green before any release.

### 15.3 Safe Git checkpoint plan [R] (a proposal; the agreed integration path for M5.1a/M5.1b is the isolated `feature/m5-1b` worktree described in "Current status and branch scope"; this plan was not executed as written)
State [V]: HEAD `1cb5e80`; staged: two renames (`connectSheet.ts` → `connectSheetState.ts`, `connectSheet.test.ts` → `connectSheetState.test.ts`; the test also has unstaged edits); 23 modified tracked files (+740/−83); untracked: podcast backend (8 main files + `services/podcast/`), backend tests (`SearchSuggestionsTest`, `StreamProxyRangeTest`, `podcast/`, `src/test/resources/`), frontend new modules/tests (M2, M3, M4a), `frontend/smoke/`, `docs/`.
Overlaps that prevent clean per-milestone commits without hunk staging: `music/player.ts` and `useMusicStore.ts` (M2a–d), `Navbar.tsx` (M1 + M3), `Tables.kt`/`DatabaseFactory.kt`/`Routing.kt` (M5.1a + M5.1b), `types/index.ts` (M2a), `StreamProxyRoutes.kt` (M2b only).
Recommended (on a new branch, e.g. `redesign/m1-m5.1b`, not `main`): (1) portability rename + import fixes; (2) M1; (3) M2(a–d) as one commit (shared `player.ts`); (4) M3 (`Navbar.tsx` carries M1+M3 hunks; acceptable to note in the message, or commit M1+M3 together); (5) M4a; (6) M5.1a+M5.1b backend as one commit (shared schema files); (7) smoke scripts; (8) docs. Before committing: full suites; afterwards: push the branch only when authorized. Alternative minimum: one "WIP checkpoint" commit on a branch, refined later. Interactive staging (`git add -p`) is unavailable in this environment; finer splits need the owner's own tooling.

## 16. Outstanding owner decisions

Reconciled with GitHub on 2026-12-18. **Resolved:** O1 (the approved Git checkpoints and milestone work are merged); O2 (M5.1b approval); O5 (the `first_seen_at` semantics are recorded in `docs/PODCAST_USER_STATE.md`); O9 (S1 has been implemented on `main`). **Still unresolved:** O3 (the original D9 v4 source text is unavailable, although M5.1c was implemented from the binding summary); O6 and O8 below. O7 was resolved on 2026-12-25: songs and podcast episodes join Connect ([decision 0018](agents/decisions/0018-connect-songs-and-episodes.md)). O4 was resolved on 2026-12-21: follow-only. M5.1c's implementation itself is merged; its accepted limitations are recorded in `docs/PODCAST_USER_STATE.md`.

| Id | Decision | Blocks |
|---|---|---|
| O3 | Original D9 v4 source text has not been recovered. M5.1c is merged based on the binding owner-restated summary and the recorded interpretation. | Historical design comparison only; does not block merged M5.1c |
| O6 | YouTube-only staging (Y1 now, Y2 later) and the legacy policy in §7.2. | Y1 |
| O8 | Tauri: declare unsupported in docs or fund a real desktop target. | M7 |

O1, O2, O5 and O9 are resolved as described above. Production deployment remains unauthorized.

---

> Sections 4-13, 17-18, Appendix A, the "Current status" block and the implementation records were moved unchanged to `docs/archive/UX_REDESIGN_IMPLEMENTATION_PLAN_archive.md` (read only when asked). Current state: `docs/STATUS.md`.
