# ChruPipe: Consolidated Product Blueprint and Implementation Plan

**Status:** authoritative long-term blueprint, written 2026-12-10 (documentation-only session; no code, test, config or Git change).
**Supersedes:** the M0 plan's §5, §7 (RSS), §12, §16 milestone order and every older roadmap. The original M0 audit is kept unchanged as **Appendix A** (the handoff still cites it as "Plan §n"). The Expanded Overnight Assessment (six reports, 2026-12-09) is reconciled here; where this document disagrees with them, this document wins and §8/§9 say why.
**Scope note (2026-12-10):** the baseline description below is of the original checkout. The `feature/m5-1b` branch carries only M5.1a, M5.1b and the YouTube gate (see "Current status and branch scope").
**Baseline inspected:** HEAD `1cb5e80a3dd7f1d9da874755479ac59fc30d8774` (v2.24.0) plus the uncommitted M1–M5.1b working tree (23 modified tracked files, 2 staged renames, untracked podcast backend/tests/smoke/docs). No source file changed after the overnight test run (verified by file timestamps), so its results apply to this tree.

Evidence labels used below: **[V]** verified by reading code or by a recorded test run; **[I]** strong inference from code, not executed; **[R]** recommendation; **[?]** unresolved.

---

## Current status and branch scope (updated 2026-12-10; supersedes any older status line in this file)
- **Approved:** M5.1a (podcast backend catalog) and M5.1b (subscriptions and episode synchronization, the M5.1b-R corrections, and the application-wide YouTube gate with its four review corrections) have passed their implementation and independent review gates and are **implemented and APPROVED**.
- **Branch scope.** The isolated worktree branch `feature/m5-1b` (created from `origin/main` `1cb5e80`) contains **only M5.1a, M5.1b and the application-wide YouTube gate**: backend code, tests, fixtures and these two documents. **Download security (S1), search suggestions, the stream-proxy changes and all frontend work (M1-M4a, the smoke scripts, the two staged renames) are excluded from that branch.** They remain uncommitted in the original checkout and have **not** been committed or integrated anywhere. Sections below that describe them record work done in that checkout, not the contents of `feature/m5-1b`. As of this update nothing is committed or pushed.
- **Tests.** Isolated `feature/m5-1b` worktree, `.\gradlew.bat test --no-configuration-cache`: 446 tests, 1 failure, the known baseline `FeedAndDownloadsTest` "phones get an MP4 without subtitles, the Downloads page an MKV with them" (Windows path). The original checkout (which also holds the excluded work) last ran 483 tests with the same single failure. The `LibraryApiTest` "watching again moves a video to the top" ordering defect is a separate, intermittent, known issue and is not fixed here.
- **Accepted limitations and follow-ups (none is part of M5.1b; no download production or persistence code is changed by this milestone):**
  - When the gate refuses a download's own extraction (`YouTubeGateRefusal`: cooldown or full queue), `launchDownload` turns it into a `DownloadFailure` and the download is marked `FAILED`. It stays listed, keeps its stored selectors and remains retryable (`POST /downloads/{id}/retry` re-extracts fresh links through the gate). It is not permanently failed or inaccessible. The user sees only a generic failed state (no stored reason).
  - Follow-up (future, separate, unauthorized): a download UX that distinguishes temporary YouTube unavailability from permanent failure (this needs a stored reason, so a persistence change).
  - Follow-up (future, separate, unauthorized): a regression test for "cooldown refusal, then successful retry".
- **429 and cooldown recognition.** The implemented behavior is typed: `YouTubeCooldownException` and `YouTubeGateBusyException` extend the sealed `YouTubeGateRefusal`, found in cause chains by `Throwable.gateRefusal()`. Nothing recognizes a cooldown by searching a message for "429". `StreamExtractionErrorClassifier` looks at 429 text only for SoundCloud URLs and does not classify YouTube cooldowns; any earlier statement here to the contrary was wrong and has been corrected below.
- **Branch policy (agreed 2026-12-10).** `Test` = integration and Dev deployment; `main` = protected release branch; `stable` = production. `feature/m5-1b` is the isolated implementation and CI-validation branch and is not merged directly into `main`. **Current wiring:** `Test` does not exist yet and is not wired into CI (`.github/workflows/build_check.yml` runs on pull requests to `main` and pushes to `main`, `feature/**` and `wip-*`) or into the deployment webhook (`deploy/chrupipe-webhook.py` maps only `main` to the Dev update unit and `stable` to production). Wiring `Test` into CI and the webhook needs separate authorization; until then pushing `Test` neither builds nor deploys.
- **Not authorized:** M5.1c, M5.1d, M5.2, any Git action beyond the prepared worktree (commit and push await explicit authorization), and any CI/webhook/deployment change.
- **Proposals vs decisions.** Roadmap rows, the Git checkpoint plan, the owner-decision table and the "recommended next task" in this file are **proposals or open questions unless explicitly marked approved**. They do not authorize work. **Binding decisions in section 3 remain approved, including D9 (the M5.1c v4 reset design).** That design is approved as the binding design for M5.1c; approving it does not authorize implementing M5.1c, which remains unauthorized.

---

## 1. Executive assessment

- **Videos and Music are mature and must be preserved.** Most of the original vision for both modes is shipped (v2.24.0) and test-covered at the logic level. Remaining Videos/Music work is gap-filling, not rebuilding.
- **Podcasts are backend-only.** Catalog, search, link resolution, subscriptions, episode sync and refresh scheduling exist (M5.1a/M5.1b). No user can reach a podcast: there is no podcast UI, no server-side user state, and no podcast entry point in Music. The engine already plays `kind: 'podcast'` items.
- **M5.1d is much smaller than planned [V].** Episodes are YouTube video ids. The existing engine resolves any video id through `GET /stream/{id}` → googlevideo URL → `/api/proxy` (`frontend/src/music/player.ts:252-253, 389-401`). The `setStreamSourceResolver` hook (`player.ts:257`) existed for RSS enclosures, which the YouTube-only decision removes. M5.1d is therefore a proxy-policy and live-validation slice, not a new streaming path.
- **One real security defect was found that the earlier audit missed [V]:** `POST /downloads` fetches client-supplied `streamUrl`/`audioStreamUrl`/`subtitleUrl` with no address check and a redirect-following client, and the result can be read back through `/downloads/{id}/file` (`backend/.../routes/DownloadRoutes.kt:40-45, 86, 173-190, 360-412`). Any signed-in profile with download permission can make the server fetch LAN/loopback/metadata URLs. `/proxy` and `/subtitles` are guarded; downloads are not.
- **One M5.1b data-integrity omission [V]:** deleting a profile does not delete its `podcast_subscriptions` rows (`UserRepository.delete`, `database/repositories/UserRepository.kt:155-175`), so the refresher keeps refreshing shows for deleted profiles (`PodcastEpisodeRepository.dueShows` uses `exists(subscription)`).
- **The YouTube-only decision simplifies the riskiest code** (provider registry, SoundCloud headers on every proxied request, multi-service search/trending/channel/import paths) and lets the proxy and downloads become YouTube-specific. Legacy non-YouTube records are identifiable without a schema change (their `video_id`/`url` is a full non-YouTube URL) and must be kept readable.
- **The biggest project risk is still process, not code:** all M1–M5.1b work (two staged renames, 23 modified files, the whole podcast backend, its 217 tests, both planning docs) is uncommitted.
- **Nothing has been validated on a real iPhone, a real lock screen, or against live YouTube end to end.** Device validation must start as soon as a podcast can be played from the UI (after M5.2a), not at the end.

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
| D1 | **YouTube-only:** YouTube, YouTube Music and YouTube podcasts remain; SoundCloud, PeerTube, Bandcamp, media.ccc.de, Odysee are discontinued. Legacy records are preserved, not deleted. | Owner, 2026-12-10 |
| D2 | Keep the Videos/Music mode switch, the Music tab bar and the desktop three-panel Music layout. No generic bottom nav. | Owner, post-M0 |
| D3 | Podcasts belong inside Music, using the app-wide audio engine. | Owner, post-M0 |
| D4 | One audio engine (`music/player.ts`), independent of page lifecycles; video keeps its own player (`Watch.tsx`). No merge. | M0, M2 |
| D5 | Podcasts stream (no whole-file download); music keeps whole-song blob download + prefetch. | M2(b) |
| D6 | Podcast discovery only from an explicit server-parsed `LOCKUP_CONTENT_TYPE_PODCAST` flag; manual add by playlist link with evidence/override rules; channels/handles cannot be followed (409). | M5.1a/b |
| D7 | Raw InnerTube stays isolated under `services/podcast/` behind `PodcastSource`/`InnerTubeTransport`. | M5.0/M5.1a |
| D8 | Refresh rules: partial refreshes never overwrite an authoritative snapshot; only COMPLETE snapshots count misses; episodes are never deleted for disappearing; hidden episodes can reappear; stale-cursor protection; bounded queue and rate limits. | M5.1b |
| D9 | M5.1c reset model (v4): reset-aware LWW; independent progress and history gates/epochs; random reset tokens (not timestamps alone); per-episode tombstones keyed by `(user_id, video_id)`, max 50,000 per user, never silently evicted; a rejected stale event is not retried; clear-all rotates the progress epoch and deletes per-episode tombstones atomically; import respects the reset model; existing data survives. | M5.1 design review |
| D10 | Each milestone ends at an owner review gate. No stage/commit/merge/push without explicit owner authorization. | Standing |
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

## 4. Actual architecture map [V]

```
Browser (React 18 + TS + Vite 5 + Tailwind 3, React Router 6, Zustand 4, TanStack Query 5, axios, hls.js)
 ├─ App.tsx: one BrowserRouter; Videos routes (/, /popular, /search, /watch, /channel, /history, /watchlist,
 │   /library, /playlist/:id, /subscriptions, /feed, /downloads, /offline, /settings) and Music routes
 │   (/music, /music/search, /music/library, /music/collection, /music/liked, /music/playlist/:id, /music/artist/:id)
 ├─ Persistent outside <Routes>: MiniPlayer, NowPlaying, MusicTabBar, ConnectBar, music/desktop/* (three-panel)
 ├─ music/player.ts (1045 lines): single <audio>, queue, blob download for songs, streaming for podcasts,
 │   recovery (streamRecovery.ts), range probe, sleep timer, episode progress (localStorage), Media Session plan,
 │   interruption handling; Zustand store useMusicStore (persisted 'chrupipe-music')
 ├─ pages/Watch.tsx (1084 lines): own <video> + hls.js, quality, subtitles via /api/subtitles, SponsorBlock, PiP, chapters
 ├─ offline/*: IndexedDB copies of songs/videos fetched through /api/proxy
 └─ public/sw.js: app-shell cache only (skipWaiting + clients.claim), manifest.webmanifest
nginx (frontend container): security headers, /api/* → backend, /api/proxy unbuffered (read timeout 3600 s),
 SSE for /api/connect/events; default client_max_body_size (1 MiB) applies to all /api bodies [V: not overridden]
Ktor 2.3.12 backend (Kotlin 2.0, JDK 22), bound to 127.0.0.1 in Compose
 ├─ routes/: Auth, YouTube (search, suggestions, stream, channel, trending, comments, services), Music, Local
 │   (history/watchlist/playlists/subscriptions/export/import/feed/docs), Download, StreamProxy (/proxy,/hls,/subtitles),
 │   Queue, Connect, Pairing (unauthenticated start), StorageSettings, Podcast
 ├─ services/: ExtractorService (NewPipeExtractor 0.26.4, provider registry), MusicService (YT Music), YouTubeService,
 │   FeedRefresher, HomeRecommender, PlaybackHub/PairingHub (in-memory), podcast/{YouTubePodcastSource (InnerTube),
 │   InnerTubeParser, EpisodeWalker, PodcastRefresher, RequestGate, PodcastUrl}
 └─ database/: Exposed 0.50.1 over sqlite-jdbc 3.45.3.0; Database.connect(url) with no pool and no PRAGMAs
     (a new JDBC connection per transaction [I]); schema via createMissingTablesAndColumns + one ad-hoc index fix
Deploy: docker-compose (backend + nginx frontend), deploy/ autoupdate + webhook + rollback scripts, CI build_check.yml
 (gradle build, pnpm test, pnpm build on Linux) + screenshots.yml; Tauri 2 desktop stub (v1.0.0, csp null, no backend)
```

## 5. Existing feature inventory (summary)

Shipped before the redesign (v2.0–2.24): profiles/auth/per-profile prefs and quotas, CSRF header, proxy SSRF guard, Videos pages listed in §4, own video controls, SponsorBlock, subtitles (WebVTT conversion), audio-language selection, Popular mix and hidden channels, subscription feed refresher and Home ranking, Connect remote playback + TV pairing, server downloads (FFmpeg mux), on-device offline copies, Music (search, albums/playlists, radio, artists, library: likes/playlists/followed artists/saved albums, Music Home, Your Library), PWA shell, update banner, Docker/autoupdate.

Added in the redesign (uncommitted, approved unless noted): M1 safe areas/viewport; portability rename; M2(a) kind/speed/skip/sleep/progress; M2(b) podcast streaming + recovery + range probe + proxy `Accept-Ranges` fix; M2(c) Media Session per kind; M2(d) interruption handling (qualified); M3 suggestions, skeletons, recency chips; M4a playlist filter/sort and header Play/Shuffle; M5.1a podcast catalog/search/resolve; M5.1b subscriptions/episode sync/refresh (**awaiting owner review**).

## 6. Original vision traceability matrix

"Verified" = implementation plus meaningful automated tests or recorded practical validation. Mocked-API smoke runs and fake-element tests count as validation of logic, not of live services or devices. Milestone ids refer to §14.

### 6.1 Videos
| Requirement | Status | Evidence | Remaining work | Deps | Risks | Milestone |
|---|---|---|---|---|---|---|
| Home and discovery | IMPLEMENTED_VERIFIED | `pages/Home.tsx`, `services/HomeRecommender.kt`, `HomeRecommenderTest`, `homeRecency.test.ts`, smoke m3 (mocked) | none required | — | live feed only via subscriptions | — |
| Recommendation sources | PARTIALLY_IMPLEMENTED | Home ranks subscription feed; Watch `relatedVideos` (`ExtractorService.getStreams`); Popular mix (`getPopular`) | Personalized YouTube recommendations need an account: UNSUPPORTED_BY_SOURCE. Optional: "more like this" from history channels | — | scope creep | P5 (optional) |
| Search | IMPLEMENTED_VERIFIED | `pages/Search.tsx`, `GET /search`, smoke m3 | drop `service` param (Y1) | Y1 | — | Y1 |
| Search suggestions | IMPLEMENTED_VERIFIED (mocked source) | `ExtractorService.suggestions`, `SearchSuggestionsTest` (6), `searchSuggest.test.ts` (11), smoke m3 | live canary call | — | upstream change | C1 canary |
| Search filters | NOT_IMPLEMENTED / NEEDS_INVESTIGATION | `ExtractorService.search` uses `fromQuery(query)` with no content filter and drops non-stream items (`:171-174`) | Check NewPipe 0.26.4 YouTube content filters (videos/channels/playlists) and sort filters; add only those the source supports | — | channel/playlist result cards needed | P5 |
| Video cards | IMPLEMENTED_VERIFIED | `components/video/VideoCard.tsx`, `VideoGrid.tsx` skeleton, smoke m3 | remove `ServiceBadge` for new items, keep "legacy" badge (Y1) | Y1 | — | Y1 |
| Watch page | IMPLEMENTED_UNVERIFIED | `pages/Watch.tsx` (1084 lines), `utils/streams.test.ts`; no render tests | render/smoke coverage before any large Watch change | — | regression-prone size | P5 (tests only) |
| Player controls, keyboard | IMPLEMENTED_UNVERIFIED | `components/video/PlayerControls.tsx` (keydown handlers, PiP) | a11y pass | — | — | M6 |
| Quality selection | IMPLEMENTED_UNVERIFIED | `Watch.tsx:254-266` (HLS levels), `pickDefaultStream` tests | — | — | — | — |
| Subtitles | IMPLEMENTED_VERIFIED (conversion) | `/subtitles`, `SubtitleConvertTest`, `Watch.tsx:314-336` | — | — | — | — |
| SponsorBlock | IMPLEMENTED_VERIFIED | `api/sponsorblock.ts` + test, `useSponsorBlock.ts`, `SponsorBlockTrack.tsx` | — | — | third-party service | — |
| Picture-in-Picture | IMPLEMENTED_UNVERIFIED | `Watch.tsx:607-613`, `PlayerControls.tsx:214-223` | device check (iOS Safari PiP) | — | — | M6 |
| Playback recovery (video) | PARTIALLY_IMPLEMENTED | HLS fallback notice/`reloadNonce` in `Watch.tsx` | expiring-URL reload on long pauses: investigate only if reported | — | — | NEEDS_INVESTIGATION |
| History and resume | IMPLEMENTED_VERIFIED (one defect) | `HistoryRepository`, `LibraryApiTest`, `utils/watched.test.ts` | fix ordering tie (§8.3) | — | — | T0 |
| Channels | IMPLEMENTED_VERIFIED | `pages/Channel.tsx`, `ChannelHeader.test.tsx`, `/channel` | make `/channel?url=` YouTube-only (Y1) | Y1 | — | Y1 |
| Subscriptions and feed | IMPLEMENTED_VERIFIED | `FeedRefresher`, `FeedAndDownloadsTest`, `SubscriptionImportParser` | legacy non-YouTube channels: stop refreshing, keep listed (Y1) | Y1 | — | Y1 |
| Playlists | IMPLEMENTED_VERIFIED | `PlaylistRepository`, `LibraryApiTest` | — | — | — | — |
| Watch Later | IMPLEMENTED_VERIFIED | `/watchlist`, `pages/Watchlist.tsx`, tests | — | — | — | — |
| Server downloads | IMPLEMENTED_VERIFIED (functional) **with security defect** | `DownloadRoutes.kt`, `FeedAndDownloadsTest`, `AccountSecurityTest` | server-side URL validation / resolve by video id (S1) | — | SSRF with read-back | S1 |
| On-device downloads | IMPLEMENTED_VERIFIED | `offline/*` tests (fake-indexeddb) | iOS eviction messaging | — | storage eviction | M6 |
| Comments | PARTIALLY_IMPLEMENTED | `GET /comments`, `useComments`, `Watch.tsx:1005`; first page only, no replies | "load more" via `nextPage` if wanted | — | — | P5 (optional) |
| Responsive behaviour | IMPLEMENTED_UNVERIFIED | M1 safe areas, smoke at 390×844/1280 (mocked) | tablet 768 pass; real device | — | — | M6 |
| Hover previews | DEFERRED_BY_DECISION | M3 record | — | — | — | — |
| Connect (video) | IMPLEMENTED_VERIFIED | `PlaybackHubTest`, `PairingAndHlsTest` | pairing per-IP limit (S3) | — | slot exhaustion | S3 |

### 6.2 Music
| Requirement | Status | Evidence | Remaining work | Deps | Risks | Milestone |
|---|---|---|---|---|---|---|
| Music home | IMPLEMENTED_VERIFIED | `pages/Music.tsx`, `music/home.ts` + test, `HomeParts.tsx` | add Podcasts shelf/entry (M5.2a) | M5.2 | — | M5.2a |
| Search | IMPLEMENTED_UNVERIFIED | `MusicService.SEARCH_TYPES` (5 types), `MusicTest` mapping tests | add Podcasts results/tab (M5.2a) | M5.2 | upstream | M5.2a |
| Tracks / album track lists | IMPLEMENTED_UNVERIFIED | `MusicService.collection`, `MusicCollection.tsx` | — | — | — | — |
| Artists | PARTIALLY_IMPLEMENTED | `MusicService.artist`, `MusicArtist.tsx`; Releases tab empty for "… - Topic" channels in the M4b probe | investigate empty releases (C4) | — | upstream-limited | C4 |
| Artist popular tracks | PARTIALLY_IMPLEMENTED | derived by name match (`topSongs`, `MusicTest`) | — (source limit) | — | — | UNSUPPORTED_BY_SOURCE for a native list |
| Related artists | DEFERRED_BY_DECISION | M4 record | — | — | — | — |
| Singles/EP split | DEFERRED_BY_DECISION (UNSUPPORTED_BY_SOURCE) | M4b | — | — | — | — |
| Playlists (+ filter/sort) | IMPLEMENTED_VERIFIED | `MusicTest`, `playlistView.test.ts` (18), smoke m4a | — | — | — | — |
| Liked Songs | IMPLEMENTED_VERIFIED | `MusicTest` "liked songs belong to each profile" | — | — | — | — |
| Saved albums / followed artists | IMPLEMENTED_VERIFIED | `MusicTest` "artists can be followed and albums saved, per profile" | — | — | — | — |
| Recently Played | PARTIALLY_IMPLEMENTED | `useMusicStore.recent` (localStorage, device-only) | server-side recents only if owner wants cross-device | — | — | P5 (decision) |
| Your Library | IMPLEMENTED_VERIFIED | `yourLibrary.ts` + test, `MusicLibrary.tsx` | add podcast subscriptions chip (M5.2a) | M5.2 | — | M5.2a |
| Music library export/import | NOT_IMPLEMENTED | `/export` covers subscriptions/playlists/history/watchlist only (`LocalRoutes.kt:298-342`) | add music library and podcast state to export (schema v2) | M5.1c | import size behind nginx 1 MiB | P5/M5.1c |
| Queue management | PARTIALLY_IMPLEMENTED | `queue.ts` + test, NowPlaying/side panel; reorder/clear/manual-vs-context absent | — | — | — | DEFERRED_BY_DECISION (M2(e)) |
| Persistent player, mini/expanded | IMPLEMENTED_VERIFIED | `App.tsx` outside `<Routes>`, `MiniPlayer.test.ts`, `FullScreenPlayer.test.ts`, smoke m4a | — | — | — | — |
| Playback speed | IMPLEMENTED_VERIFIED (podcasts only, by design) | `effectiveRate`, `playerPlayback.test.ts`, smoke m2a | UI control (M5.2a) | M5.2 | — | M5.2a |
| Repeat / shuffle | IMPLEMENTED_VERIFIED | `queue.test.ts`, `playShuffled.test.ts` | — | — | — | — |
| Media Session | IMPLEMENTED_UNVERIFIED (device) | `mediaSessionPlan.ts`, `mediaSession.test.ts` (22, fake) | device validation | M5.2a | OS ignores omitted actions | V1/M6 |
| Background playback / lock screen | IMPLEMENTED_UNVERIFIED | iOS-specific code paths (blob preload, re-register handlers) | real iPhone, Safari tab and PWA | — | iOS may stop fetching when locked | V1/M6 |
| Stream recovery | IMPLEMENTED_VERIFIED (podcasts, desktop browser) | `streamRecovery.ts` + test, smoke m2b | live googlevideo check | M5.1d | — | M5.1d |
| Cross-route continuity | IMPLEMENTED_VERIFIED | module-singleton engine, smoke m4a | — | — | — | — |
| Mobile player behaviour | IMPLEMENTED_UNVERIFIED | `MusicTabBar`, `NowPlaying`, smoke 390×844 (mocked) | device | — | — | M6 |
| Interruption recovery | PARTIALLY_IMPLEMENTED (qualified) | `interruption.ts`; inert in released browsers | evidence from devices only | — | — | M6 |
| Connect for music/podcasts | NOT_IMPLEMENTED ([?] requirement unclear) | `ConnectBar.tsx` hides in music | decision only | — | — | Owner decision O7 |

### 6.3 Podcasts
| Requirement | Status | Evidence | Remaining work | Deps | Risks | Milestone |
|---|---|---|---|---|---|---|
| Discovery / show search | IMPLEMENTED_VERIFIED (backend, fixtures) | `GET /podcasts/search`, `InnerTubeParserTest`, `PodcastRoutesTest` | UI; gate search through `RequestGate` (§8.2) | — | InnerTube drift | M5.1b-R, M5.2a |
| Manual add by link | IMPLEMENTED_VERIFIED (backend) | `POST /podcasts/subscriptions {url}`, `SubscriptionRoutesTest` | UI with override prompt | — | — | M5.2a |
| Show details | IMPLEMENTED_VERIFIED (backend) | `GET /podcasts/shows/{id}` (visibility-gated) | UI | — | — | M5.2a |
| Episode list + pagination | IMPLEMENTED_VERIFIED (backend) | `PodcastEpisodeRepository.list`, `EpisodeRepositoryTest`, 409 `stale_cursor` | UI must restart on 409; **requires a follow** (see O4) | — | no preview before following | M5.2a |
| Subscriptions | IMPLEMENTED_VERIFIED (backend) | `PodcastSubscriptionRepository`, `SubscriptionRepositoryTest` (limit under concurrency) | profile-delete cleanup (§8.2) | — | orphans | M5.1b-R |
| Refresh scheduling | IMPLEMENTED_VERIFIED (backend, fake source) | `PodcastRefresher`, `RequestGate`, `EpisodeWalker`, tests | live canary | — | 120 s budget on large shows | C1 |
| Episode publish dates / "new episodes" | NOT_IMPLEMENTED ([V] no date field in `ParsedEpisode`, `podcast_episodes`) | `services/podcast/PodcastSource.kt:73-84` | define "new" (O5); likely additive `first_seen_at` on membership | O5 | misleading "new" badges | M5.1c |
| Saved episodes | NOT_IMPLEMENTED | — | per D9 | M5.1c | — | M5.1c |
| History | NOT_IMPLEMENTED | — | per D9 | M5.1c | — | M5.1c |
| Progress sync | PARTIALLY_IMPLEMENTED (device only) | `episodeProgress.ts` (localStorage, 500 cap) | server progress + local cache merge per D9 | M5.1c | clock skew, stale events | M5.1c |
| Reset semantics | NOT_IMPLEMENTED (design approved, D9) | full v4 design text is **not in the repository** [V] | record the design in-repo before coding (O3) | O3 | re-derivation errors | M5.1c |
| Export/import | NOT_IMPLEMENTED | `LocalRoutes.kt` has no podcast code | podcast state in export v2, reset-aware import | M5.1c | 1 MiB nginx body limit | M5.1c |
| Stream URL resolution | IMPLEMENTED_UNVERIFIED (reuses `/stream/{id}`) | `player.ts:252-253, 389-401` | live check with a real episode | — | long episodes' URL expiry | M5.1d |
| Proxy integration / Range / seeking | IMPLEMENTED_VERIFIED (local upstream) | `StreamProxyRangeTest` (9), smoke m2b | YouTube header policy, timeouts, redacted logs | S2 | — | M5.1d |
| Recovery / expiring URL refresh | IMPLEMENTED_VERIFIED (simulated) | `streamRecovery.ts`, link cache 10 min (`LINK_MAX_AGE_MS`) | live expiry test (pause >6 h, resume) | — | — | M5.1d |
| Podcast UI, responsive, a11y | NOT_IMPLEMENTED | no podcast component in `frontend/src` [V] | M5.2a/b | M5.1c | scope creep | M5.2 |
| Offline podcasts | DEFERRED_BY_DECISION | — | — | — | — | — |
| Channels as sources (UC/UULF) | DEFERRED_BY_DECISION | 409 `unsupported_source` | — | — | — | — |
| Unavailable-episode placeholder view | DEFERRED_BY_DECISION | M5.1b limitation | — | — | — | — |

### 6.4 Application-wide
| Requirement | Status | Evidence | Remaining work | Deps | Risks | Milestone |
|---|---|---|---|---|---|---|
| Auth and profiles | IMPLEMENTED_VERIFIED | `AuthRoutes`, `SecurityTest`, `AccountSecurityTest`, `PasswordPolicyTest` | lockout in memory (accepted, document) | — | — | — |
| User isolation | IMPLEMENTED_VERIFIED (API level) | repositories take `userId` (unscoped functions are download internals after `getForUser`, shared feed cache) [V]; import isolation test | profile delete misses podcast tables; future M5.1c tables must be added to `UserRepository.delete` | — | orphans | M5.1b-R |
| Settings / preferences | IMPLEMENTED_VERIFIED | `Settings.tsx`, per-profile prefs tests | — | — | — | — |
| Design tokens | PARTIALLY_IMPLEMENTED | Tailwind config; M1(d) token audit deferred | only if M5.2 needs it | — | — | M5.2 |
| Notifications (toast/confirm) | NOT_IMPLEMENTED (deferred to first need) | M1(e) | small shared toast in M5.2a | — | — | M5.2a |
| Error handling | PARTIALLY_IMPLEMENTED | `StatusPages.kt`; podcast routes use typed `PodcastApiError` codes | UI states per code | — | — | M5.2 |
| PWA | PARTIALLY_IMPLEMENTED | manifest (no id/scope/shortcuts), `sw.js` skipWaiting/claim | safe update flow | — | asset swap mid-session | M6 |
| Safe areas | IMPLEMENTED_UNVERIFIED | `index.html`, `safeArea.test.ts`; Chromium insets are 0 | device | — | — | V1 |
| Accessibility | PARTIALLY_IMPLEMENTED | ARIA in ~10 places, combobox roles | audit with M5.2 and M6 | — | — | M5.2/M6 |
| Performance | NEEDS_INVESTIGATION | only the m2b heap smoke | long lists (5000 episodes), big libraries | — | — | M6 |
| Docker / self-hosting | IMPLEMENTED_UNVERIFIED | `docker-compose.yml`, Dockerfiles, `nginx.conf`, deploy scripts + tests | image build/run in M7; container runs as root (low) | — | — | M7 |
| Tauri | NOT_IMPLEMENTED in practice | `tauri.conf.json` v1.0.0, `csp: null`, `frontendDist` with no backend or `/api` target | decide: document unsupported (recommended) | O8 | — | M7 |
| Data migration | PARTIALLY_IMPLEMENTED | additive `createMissingTablesAndColumns`; `ProfilesMigrationTest`; M5.1a→b schema test | test on a copy of the owner's real DB | — | — | D1/M7 |
| Import/export | PARTIALLY_IMPLEMENTED | `LocalRoutes.kt`; no body/item caps in backend; nginx 1 MiB default; TXT import fetches every channel upstream serially | YouTube-only validation; caps; music + podcast sections | Y1, M5.1c | — | Y1/M5.1c |
| Update notifications | IMPLEMENTED_VERIFIED | `components/updates`, update store tests | — | — | — | — |
| OpenAPI docs | PARTIALLY_IMPLEMENTED (stale) | `chrupipe-openapi.yaml` 37 paths; none for `/podcasts`, `/music`, `/search/suggestions`, `/connect`, `/auth` [V] | regenerate or mark partial; remove provider enums | Y1 | misleading docs | M7 |

## 7. YouTube-only transition analysis

### 7.1 Inventory [V]
| Area | Provider-specific code | Class |
|---|---|---|
| Extraction registry | `ExtractorService.SUPPORTED_SERVICES` (6 services), `resolveService` (unknown → YouTube), `serviceFromUrl` (`NewPipe.getServiceByUrl`, falls back to YouTube), `serviceKeyFromExtractorId` | ADAPT (single YouTube service; reject non-YouTube URLs explicitly instead of falling back) |
| Trending | kiosk URLs for SoundCloud/media.ccc/PeerTube (`ExtractorService.kt:476-483`) | REMOVE (keep YouTube kiosks incl. `podcasts/popularepisodes`) |
| Search / suggestions | `?service=` on `/search`, `/search/suggestions`, `/trending` (`YouTubeRoutes.kt:55,64,147`) | ADAPT (ignore or 400 on non-youtube; keep param tolerated for one release) |
| Stream / channel / comments by URL | `/stream?url=`, `/channel?url=`, `/comments?url=` accept any service URL | ADAPT (YouTube hosts only; legacy URL → 410 "no longer supported") |
| `/services` route | lists 6 services | ADAPT then REMOVE after the frontend stops calling it |
| Error classifier | SoundCloud branches (`StreamExtractionErrorClassifier.kt:19-38`) | REMOVE |
| NewPipe downloader | SoundCloud Referer/Origin (`NewPipeDownloader.kt:69-82`) | REMOVE |
| Proxy | `Referer/Origin: soundcloud.com` on every first hop, none on redirect hops (`StreamProxyRoutes.kt:141-142, 230-235`); doc comment lists other providers | ADAPT (§9 S2) |
| Downloads | UI already YouTube-only (`Watch.tsx:995`); backend accepts any URL | ADAPT (S1) |
| Subscription import | TXT import resolves any service URL via `getChannel`; JSON keeps `service` field | ADAPT (skip non-YouTube with a per-item "unsupported" count) |
| Models | `service` field on VideoModel/SearchModel/StreamModel/ChannelModel etc. (`Models.kt`), frontend `ServiceId` union (`types/index.ts:25-29`) | KEEP field (always "youtube" for new data); PRESERVE_LEGACY values for old rows |
| Frontend selection | `ServiceSelector.tsx`, Navbar selector and `?service=` (`Navbar.tsx:62,185,205`), `ServiceBadge` colours (`components/common/index.tsx:66-74`) | REMOVE selector; ADAPT badge to a single "Legacy source" badge |
| Frontend playback | `utils/playback.ts:234` audio-only services; `streams.test.ts` SoundCloud/PeerTube cases; `connect/queue.ts:13` url for non-YouTube | ADAPT (legacy items open an "unsupported" state; tests rewritten) |
| Persisted data | No `service` column on history/watchlist/playlist_items/subscriptions; legacy rows identifiable because `video_id` is a full non-YouTube URL (`extractId` returns the URL) and `url`/`channel_url` host is not YouTube; `feed_videos.service` column (cache) | PRESERVE_LEGACY (no deletion, no schema change); `feed_videos` is a cache: prune non-YouTube on refresh |
| Tests / fixtures | `HelpersTest`, `LibraryApiTest` (SoundCloud history row), `MusicTest`, `SearchSuggestionsTest`, `locostream/.../StreamExtractionErrorClassifierTest`, frontend `streams.test.ts`, `queue.test.ts`, `searchSuggest.test.ts` | ADAPT (keep a legacy-record test: an old SoundCloud row still lists, exports and deletes) |
| Docs | README (lines 5, 63, 90-94, 141), OpenAPI enums, route comments | ADAPT |
| YouTube Music, podcasts, SponsorBlock | `MusicService`, `services/podcast/*`, `api/sponsorblock.ts` | KEEP |
| Generic infrastructure | `/proxy` Range/redirect/content-type logic, `/hls` rewriter, `/subtitles` converter, offline downloader, Connect hub | KEEP (tightened) |

### 7.2 Legacy data policy [R]
1. Never delete legacy rows automatically. They stay in History, Watch Later, playlists and subscriptions, and in export.
2. Display them with a neutral "No longer supported" state; opening one shows a message instead of calling the extractor. Users can delete them individually or with a bulk "remove unsupported items" action (explicit, per profile).
3. Feed refresher skips non-YouTube channel URLs (no network call) but keeps the subscription row.
4. Import accepts legacy rows only as data (stored, flagged unsupported), never resolves them upstream.
5. Detection is a pure helper (`isYouTubeRef(videoIdOrUrl)`), tested on both backend and frontend.

### 7.3 Staging [R]
- **Y1 (one release):** hide the selector, make backend entry points YouTube-only with explicit errors for legacy URLs, legacy display state, refresher skip, error classifier/downloader/proxy cleanup, tests and README. Keep `service` fields and `/services` (returning only YouTube) for compatibility with cached clients.
- **Y2 (later, optional):** remove `/services`, `ServiceSelector.tsx`, `ServiceId` union members, dead constants. Owner authorization required for each stage.

## 8. Existing implementation review

### 8.1 Milestones M1–M5.1a
Records in the handoff match the code I sampled: M1 (`index.html` viewport, `safeArea.test.ts`), M2(a–d) modules present and wired (`player.ts` 1045 lines), M2(b) `Accept-Ranges` fix present (`StreamProxyRoutes.kt:156-161`), M3 suggestions route/helper/chips, M4a `playlistView.ts`, M5.1a catalog tables and routes. No contradiction found. Not re-executed this session (no source changed since the 2026-12-09 run: frontend 53 files/427 tests pass, `tsc` clean; backend 390 tests, 1 known failure).

### 8.2 M5.1b independent review
Confirmed in code [V]: atomic subscription limit (`INSERT OR IGNORE … SELECT … WHERE count < 200` inside a transaction, `PodcastSubscriptionRepository.kt:90-107`); manual add only for playlists, evidence/override; visibility gating; one-transaction `applyOutcome` with COMPLETE/LIMITED/PARTIAL/FAILED rules, shrink guard, generation bump only on list changes, miss counting only on COMPLETE (`PodcastEpisodeRepository.kt:70-278`); versioned opaque cursor bound to show/generation (`:336-363`); bounded transport (4 MiB episode pages, 12 MiB/20 s elsewhere, deadline covers the body, endpoint allow-list, `YouTubePodcastSource.kt:20-101`).

Findings:
| # | Finding | Severity | Action |
|---|---|---|---|
| B1 | Profile deletion leaves `podcast_subscriptions` rows; `dueShows` keeps refreshing those shows forever [V] | Medium (integrity, wasted upstream calls) | Add to `UserRepository.delete` + test; one-time cleanup of rows whose `user_id` has no user (additive, safe) |
| B2 | User-triggered InnerTube calls (`/podcasts/search`, `/resolve`, manual subscribe lookup) bypass `RequestGate`: no spacing, and a 429 there does not start the global cooldown [V] | Low–Medium (rate-limit exposure) | Route them through the gate (or at least feed 429s into it); per-profile search rate limit |
| B3 | Episode lists require a follow (`PodcastRoutes.kt:241-244`); a flagged show cannot be previewed before following [V] | Product gap | Owner decision O4 |
| B4 | Episodes carry no publish date (parser and schema) [V] | Product gap for "New episodes" and date display | Owner decision O5; additive column if needed |
| B5 | `podcast_show_episodes.video_id` has no reference to `podcast_episodes`; SQLite does not enforce declared references anyway [V] | Low | Keep as is: enforce in code; adding an FK in SQLite needs a table rebuild (not worth it) [R] |
| B6 | Speculative M5.1a columns (`title`, `duration_seconds`, `thumbnail_url`, `position`, timestamps) | — | Now used by M5.1b (`upsertEpisodes`, `list`): question resolved, keep [V] |
| B7 | Concurrency of refresh vs. subscribe vs. future progress writes relies on SQLite defaults | Low–Medium | D1 (busy timeout/WAL measured on a real DB copy) |
Unverified: live plain-playlist row shapes beyond the 9 fixtures; 50-page walks on the largest shows; behaviour after the hard-coded client version `2.20250101.00.00` ages.
**Verdict [R]:** M5.1b is fit for approval after B1 and B2 (small, test-backed). B3/B4 are product decisions for M5.1c/M5.2, not M5.1b defects. *(Status when written; superseded by the later approval of M5.1b recorded in "Current status and branch scope".)*

### 8.3 Known test defects
| Test | Classification | Cause | Minimal fix (needs authorization) |
|---|---|---|---|
| `FeedAndDownloadsTest` "phones get an MP4…" | Test defect, reproduced on untouched baseline (handoff) and on 2026-12-09 run | hard-coded `/tmp/out.mp4` vs Windows `F:\tmp\out.mp4` | build the expected path with `File(...).path` / compare canonical files |
| `LibraryApiTest` "watching again moves a video to the top" | **Product defect (minor), intermittent** [I strong] | `HistoryRepository.getAll` orders by `watched_at DESC` only; two inserts in the same clock tick tie, SQLite then returns insertion order (`Repositories.kt:20-23, 59`) | add `HistoryTable.id DESC` as a secondary sort; same pattern check for watchlist/other `*_at` orderings |
Neither is a regression from M1–M5.1b.

### 8.4 Corrections to the overnight reports
- F-08 "no busy timeout": sqlite-jdbc applies its own default busy timeout (3000 ms in the versions I know) [I, verify on 3.45.3.0]; still worth setting explicitly. PRAGMAs must be set per connection (URL parameters or `setupConnection`) because Exposed opens a new JDBC connection per transaction here [I].
- F-09/R1 "migrations required before M5.1c": rejected; M5.1c adds new tables (additive). See §10.
- F-02/A2/R2 "keep SoundCloud per-host": superseded by D1.
- F-10 speculative columns: resolved (B6).
- F-22 "repository queries not audited": now sampled; isolation holds at signature level; gaps are B1 and the download SSRF (not an isolation bug).
- Report 2 "Not inspected" items closed this session: DownloadRoutes (defect found), import validation (no caps, TXT import resolves upstream serially), Docker/nginx (1 MiB body default, unbuffered proxy, 3600 s read timeout, backend loopback-only, container as root), OpenAPI (stale), repository scoping (sampled). Still not inspected: `Watch.tsx` internals line by line, deploy webhook security, offline downloader integrity.
- Report 3/5 "C2 M5.1d: resolve episode → stream via `setStreamSourceResolver`": corrected; the default video-id path already serves episodes.

## 9. Security and infrastructure findings (prioritized)

| Id | Finding | Severity | Recommendation | Milestone |
|---|---|---|---|---|
| S1 | Download SSRF with read-back: client-supplied URLs fetched without `isAllowedProxyUrl`, redirects followed automatically; signed URLs also persisted in `downloads.stream_url` [V] | **High** for multi-profile installs (requires sign-in + download permission) | Server resolves streams itself from `videoId` (YouTube-only) at start/resume/retry; never fetch a client URL; if a URL must be accepted, require YouTube media hosts + public-address check on every hop with redirects followed by hand. Test: private/loopback targets refused, redirect to private refused | S1 (first after checkpoint) |
| S2 | Proxy: SoundCloud headers on every first hop, headers differ on redirect hops, full signed URLs logged (`:89,118,201,209`), no connect/idle timeout, no concurrency cap, DNS checked separately from connect (rebinding window) [V] | Medium | YouTube policy: no foreign Referer/Origin (or YouTube's, uniformly on every hop); same headers + Range on every hop; log scheme+host+path only; connect timeout (~10 s) and per-read idle timeout (~60 s), **no total timeout**; per-profile concurrent stream cap (e.g. 8); optional host allow-list for `/proxy` (`*.googlevideo.com`, `*.ytimg.com`, `*.ggpht.com`, `*.youtube.com`, `*.googleusercontent.com`) **in addition to** the public-address check, never instead of it; pin the checked address for the connection or re-check the peer (decide after measuring complexity) | S2 (before M5.1d) |
| S3 | Pairing start: global 100-slot pool, no per-IP limit; unauthenticated [V] | Low–Medium | per-IP start limit using nginx `X-Real-IP` only when the request came from nginx | S3 (low priority) |
| S4 | Import: no body or item caps in the backend; nginx default 1 MiB caps it in Docker but not direct/dev runs; TXT import performs one upstream call per line [V] | Low–Medium | explicit size/item caps; YouTube-only; reuse for M5.1c import | Y1/M5.1c |
| S5 | `/stream?url=`, `/channel?url=`, `/comments?url=` accept any URL NewPipe recognises; unknown URLs fall back to YouTube [V] | Low | YouTube-only parsing (Y1) | Y1 |
| S6 | Login lockout in memory, per username | Low | document (accepted) | M7 docs |
| S7 | Container runs as root; `no-new-privileges` set | Low | optional non-root user | M7 |
| S8 | CORS allows private-IP origins without credentials | Info | none | — |

## 10. SQLite and schema recommendations

Facts [V]: `Database.connect(url, driver)` with no pool and no PRAGMAs; `SchemaUtils.createMissingTablesAndColumns` for every table; one ad-hoc index cleanup; declared `references(...)` are not enforced (no `foreign_keys=ON`); background writers: FeedRefresher, PodcastRefresher, request handlers.

Recommendations [R]:
1. **D1 (small, before M5.1c):** set per-connection PRAGMAs through the JDBC URL (`foreign_keys` left OFF for now, `busy_timeout=5000`), and switch the database to WAL once (persistent in the file). Validate on a copy of the owner's real database: integrity check, `PRAGMA foreign_key_check` report (read-only), concurrent writer test (refresher + subscribe + progress writes). Reason: M5.1c adds frequent small progress writes alongside refresh transactions.
2. **Foreign keys:** do not enable until the `foreign_key_check` report on a real DB copy is clean or cleaned by an explicit, tested, owner-approved migration. Enabling does not validate existing rows but makes later deletes/updates fail unpredictably if orphans exist.
3. **M5.1c can stay on the additive approach:** new tables (`podcast_progress`, `podcast_saved`, `podcast_history`, `podcast_user_state` for epochs/tokens, `podcast_reset_tombstones`) and, if O5 chooses it, an additive nullable `first_seen_at` on `podcast_show_episodes`. No column drops, type changes or NOT NULL additions to populated tables. A `schema_migrations` ledger is **not** required; introduce it only when the first non-additive change or data backfill is approved.
4. **Every new per-user table must be added to `UserRepository.delete`,** with a test that creates data in every per-user table and checks deletion (prevents a repeat of B1).
5. **Migration tests** for M5.1c: build an exact M5.1b-schema database with rows, run init, assert rows survive and new tables exist; run init twice (idempotent). Pattern exists in the M5.1b schema test and `ProfilesMigrationTest`.

## 11. Podcast completion plan

### M5.1b-R — review fixes (backend, small)
B1 profile-delete cleanup (+ orphan cleanup of subscription rows with no user), B2 gate user-triggered InnerTube calls. Tests: delete-profile test covering podcast rows; 429 from search starts the cooldown. Then owner approval of M5.1b. *(Status when written; superseded by the later approval of M5.1b recorded in "Current status and branch scope".)*

### M5.1c — podcast user state and synchronization (backend + engine cache)
Preconditions: O3 (design text recorded in `docs/`), D1 done, O5 decided.
Deliverables: tables above; routes `GET/PUT /podcasts/progress` (batched, with epoch/token gates), `POST /podcasts/progress/reset` (per episode: tombstone token), `POST /podcasts/progress/clear` (rotate epoch + delete tombstones atomically), saved episodes (`GET/PUT/DELETE /podcasts/saved/{videoId}`), history (independent gate), export section + reset-aware import; `episodeProgress.ts` becomes a cache that merges with the server (rejected stale events are dropped, not retried); `UserRepository.delete` extended.
Tests: LWW and reset ordering (stale event after reset rejected; reset survives import; clear-all atomic), independent progress/history gates, tombstone cap behaviour (reject with explicit error at 50,000, never evict), per-profile isolation, migration test, client merge tests with fake clock.
Must not change: D9 semantics, M2 progress-saving cadence and `attached` guard, music behaviour.

### M5.1d — podcast streaming integration (narrowed)
Deliverables: S2 proxy policy applied; verify `songLink` path for episodes (long episodes, seeks, expiry after long pause, recovery) against live YouTube once; remove or keep-unused `setStreamSourceResolver` (keep until M5.2 is done; delete in Y2). No third-party enclosure support.
Tests: proxy header/redirect/Range tests with local upstream; logging redaction test; idle-timeout test (stalled upstream released, long slow-but-progressing stream not killed); manual live check recorded in handoff.

### M5.2a — podcast frontend core
Inside Music: a "Podcasts" chip/section in Music Search and Your Library, Music Home shelf for followed shows; show page (header, follow/unfollow, refresh state, episode list with cursor paging and 409 restart); add by link (with `needs_override` confirm); episode row play/resume using `kind: 'podcast'`; player controls in NowPlaying/PlayerBar for podcasts only: speed, −15/+30, sleep timer, seek disabled unless `streamRanges === true`; shared toast; loading/empty/error/unavailable states mapped from `PodcastApiError.code`; 390/768/1280 layouts; keyboard and labels.
Reuse: `CollectionGrid`, `ListHeader`, `TrackRow` patterns, `HomeParts`, `LibraryParts`, `CreateSheet` patterns. New code in `frontend/src/podcasts/` + `pages/Podcast*.tsx`; no file moves.
Tests: `.tsx` render tests for show page and episode list states; smoke `m5.mjs` (mocked API) at three widths.
→ **V1 device checkpoint immediately after M5.2a** (§13).

### M5.2b — podcast frontend library
Saved episodes, history, "New episodes" (per O5), progress bars from server state, export/import UI, reset actions with confirmation. Tests as above.

## 12. Videos and Music remaining work (prioritized, from §6)
1. **T0** test hygiene (path test; history tie-break) — trustworthy green.
2. **Y1** YouTube-only transition (§7).
3. **Search filters** (Videos) where NewPipe's YouTube handler supports them; channel/playlist result cards — NEEDS_INVESTIGATION first (read the 0.26.4 `YoutubeSearchQueryHandlerFactory` filter lists).
4. **Music library export/import** (likes, playlists, followed artists, saved albums) in export schema v2, together with M5.1c's podcast section.
5. **C4** artist Releases tab empty for "… - Topic" channels: reproduce in the app, then fix or document.
6. Optional, owner choice: comments "load more", server-side Recently Played, skeletons on Feed/History/Watchlist/Channel, long single-file music items streamed instead of blobbed (threshold by duration).
Not to be rebuilt: everything marked IMPLEMENTED_* in §6.

## 13. Mobile and device validation strategy
- **V1 (right after M5.2a, owner on a real iPhone; Safari tab and installed PWA separately, over https):** start a podcast and a song from a tap; lock the screen 10+ minutes; lock-screen play/pause/seek (podcast) and prev/next (music); speed persists; sleep timer fires while locked; a call/Siri interruption and resume; resume position after app kill; safe areas on Videos and Music; mini player and NowPlaying usability; one long (1 h+) episode end-to-end. Record pass/fail per item in the handoff; anything failing feeds back before M5.2b.
- **M6 (after M5.2b):** desktop Chrome/Edge/Firefox/Safari, Android Chrome, tablet 768, PWA install/update (safe update flow replacing unconditional `skipWaiting`, manifest `id/scope/shortcuts`), accessibility pass (keyboard, screen reader labels, reduced motion), performance (5000-episode show, large libraries), storage eviction messaging. Native iOS only if V1/M6 prove Safari/PWA cannot keep audio alive (then a minimal Swift audio-session plugin, owner authorization required).
- Claims stay "unverified" until a recorded device run.

## 14. Revised milestone roadmap
**Proposal, not a decision.** Except for the rows that record approved work (M5.1b-R and the application-wide YouTube gate are done and approved as part of M5.1b), this roadmap is a recommended order. No later milestone (including M5.1c, M5.1d, M5.2) is authorized by it.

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
| 8 | **M5.1c** | podcast user state | M5.1b-R, D1, O3, O5 | §11 | §11 | §11 + migration test | D9 |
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
Focused tests after each change, full suites at each milestone end; new behaviour has a test that fails without it; no new dependency without a stated need; record exact results and known failures in the handoff; device/live claims only with a recorded run; CI (`build_check.yml`, Linux) green before any release.

### 15.3 Safe Git checkpoint plan [R] (a proposal; the agreed integration path for M5.1a/M5.1b is the isolated `feature/m5-1b` worktree described in "Current status and branch scope"; this plan was not executed as written)
State [V]: HEAD `1cb5e80`; staged: two renames (`connectSheet.ts` → `connectSheetState.ts`, `connectSheet.test.ts` → `connectSheetState.test.ts`; the test also has unstaged edits); 23 modified tracked files (+740/−83); untracked: podcast backend (8 main files + `services/podcast/`), backend tests (`SearchSuggestionsTest`, `StreamProxyRangeTest`, `podcast/`, `src/test/resources/`), frontend new modules/tests (M2, M3, M4a), `frontend/smoke/`, `docs/`.
Overlaps that prevent clean per-milestone commits without hunk staging: `music/player.ts` and `useMusicStore.ts` (M2a–d), `Navbar.tsx` (M1 + M3), `Tables.kt`/`DatabaseFactory.kt`/`Routing.kt` (M5.1a + M5.1b), `types/index.ts` (M2a), `StreamProxyRoutes.kt` (M2b only).
Recommended (on a new branch, e.g. `redesign/m1-m5.1b`, not `main`): (1) portability rename + import fixes; (2) M1; (3) M2(a–d) as one commit (shared `player.ts`); (4) M3 (`Navbar.tsx` carries M1+M3 hunks; acceptable to note in the message, or commit M1+M3 together); (5) M4a; (6) M5.1a+M5.1b backend as one commit (shared schema files); (7) smoke scripts; (8) docs. Before committing: full suites; afterwards: push the branch only when authorized. Alternative minimum: one "WIP checkpoint" commit on a branch, refined later. Interactive staging (`git add -p`) is unavailable in this environment; finer splits need the owner's own tooling.

## 16. Outstanding owner decisions
Open questions unless marked resolved. **Resolved 2026-12-10:** O2 (M5.1b approved). **Partially addressed:** O1 (Git checkpoint and grouping): the isolated `feature/m5-1b` worktree path was agreed and prepared for M5.1a/M5.1b, but commit and push remain unapproved, and nothing is committed or pushed. The rest are still open.

| Id | Decision | Blocks |
|---|---|---|
| O1 | Authorize the Git checkpoint and its grouping (§15.3) | all further implementation (risk, not technically) |
| O2 | Approve M5.1b after M5.1b-R | M5.1c |
| O3 | Provide or approve the full v4 reset-design text to record in `docs/` (only a summary exists in the repo) | M5.1c |
| O4 | Allow episode lists for flagged shows without following (read-only preview, triggers a fetch) or keep follow-only | M5.2a show page |
| O5 | Meaning of "New episodes" without publish dates: first seen after you followed (additive `first_seen_at`) vs. show order only | M5.1c schema, M5.2b |
| O6 | YouTube-only staging (Y1 now, Y2 later) and the legacy policy in §7.2 | Y1 |
| O7 | Connect for music/podcasts: in or out (default out; podcast resume via server progress) | none now |
| O8 | Tauri: declare unsupported in docs (recommended) or fund a real desktop target | M7 |
| O9 | Priority of S1 (recommended immediately after G0) | S1 |
None of these block this plan; O1–O3 block the next implementation steps.

## 17. Risks and dependencies
1. Uncommitted work (O1). 2. InnerTube drift (hard-coded client version; fixtures from one day) → live canary C1: a manual script, run on demand or weekly, outside CI, that performs one podcast search, one show walk and one suggestion call and prints parser outcomes. 3. iOS lock-screen and background fetch unknowns (V1). 4. NewPipeExtractor breakage on YouTube changes (pinned 0.26.4; upgrades are separate, tested slices). 5. Large regression-prone files (`player.ts`, `Watch.tsx`): change surgically, extract only when a milestone touches them heavily. 6. SQLite contention as writers grow (D1). 7. Signed URLs in logs and downloads table (S1/S2). 8. Scope creep in M5.2: no placeholder controls, no unsupported features.

## 18. Recommended next implementation task
**Historical recommendation, partly done.** M5.1b-R and the gate are implemented and approved. What follows is a proposal, not an instruction: nothing below may start without explicit owner authorization, and M5.1c and M5.2 are not authorized.

**G0 (owner action) then M5.1b-R.** Concretely, after the owner authorizes the checkpoint: implement B1 (podcast subscription rows removed with the profile, plus cleanup of rows whose user no longer exists) and B2 (user-triggered InnerTube calls go through `RequestGate`), with tests, then present M5.1b for approval. Immediately after: S1 download hardening. If the owner prefers not to checkpoint yet, S1 is the highest-value code change available and does not depend on podcast work.

---

# Appendix A — M0 audit (historical record, 2026-12-09)

Section numbers below are the original M0 numbers ("Plan §n" in the handoff). Where they conflict with §1–§18 above, the sections above win.

Audited at commit `1cb5e80` (v2.24.0), branch `main`, clean tree at that time. Source-reading only.
**Not verified in M0:** frontend build/tests (no `node_modules` installed), backend tests, any real iPhone behaviour, NewPipeExtractor podcast output at runtime. Items marked *(unverified)* must be confirmed before they are relied on.

## 0. Headline answer

**Can the current architecture deliver YouTube-powered Music and Podcasts on an iPhone, including playback with the screen locked?**

- **Music: largely yes, already.** A single app-wide `<audio>` element (`frontend/src/music/player.ts`) survives navigation, is primed on first tap for Safari, downloads each song into memory (blob) so lock-screen seeks/next don't stall, prefetches the next song, refreshes stream links after 10 min, and registers Media Session handlers. Whether it works on a locked iPhone must be re-tested on a device *(unverified by me; the code comments describe iPhone-specific fixes, implying prior device testing)*.
- **Podcasts: the backend/data model does not exist yet** (only a trending-kiosk URL mentions podcasts). The player engine can carry podcast episodes with modest changes (speed, 15/30 s skip, per-episode progress, sleep timer).
- **Smallest justified architectural change: none to the stack.** No native iOS rewrite, no new playback framework. Required changes are additive: (1) generalize the music queue item to a `MusicTrack | PodcastEpisode` union (or add a `kind` field) in the existing store/engine; (2) add podcast tables + routes; (3) PWA/safe-area polish (`viewport-fit=cover`). Native iOS via Tauri is **not** justified until a device test shows Safari/PWA locked-screen playback failing; see §10.

## 1. Existing functionality inventory (from source)

The app already has two modes (`frontend/src/mode/`): **Videos** and **Music**, switched by `ModeSwitch`. Much of what the spec lists as "to build" exists in some form.

| Area | Exists | Where |
|---|---|---|
| Videos: Home, Popular (mix + hide channel), Search, Watch (1084 lines), Channel, Subscriptions, Feed, History, Watchlist, Library, Playlists, Downloads, Settings | Yes | `pages/*.tsx` |
| Video player: controls, SponsorBlock, chapters, HLS, subtitles, queue | Yes | `components/video/*`, `hooks/useSponsorBlock.ts`, `api/sponsorblock.ts` |
| Music: Home (greeting, quick tiles, shelves), Search (songs/videos/albums/playlists/artists), Artist, Album/Playlist (collection), Liked, Library (chips/sort/list-grid), Radio | Yes | `pages/Music*.tsx`, `music/*` |
| Music playback: persistent engine, queue, shuffle, repeat, radio auto-fill, recents, resume position, lock-screen handlers, diagnostics log | Yes | `music/player.ts` (699 lines), `useMusicStore.ts`, `queue.ts` |
| Music UI: phone mini-player, Now Playing sheet, tab bar; desktop three-panel layout, player bar, side panel, full-screen player | Yes | `MiniPlayer`, `NowPlaying`, `MusicTabBar`, `music/desktop/*` |
| Connect (Spotify-style multi-device control, pairing, transfer) | Yes | `connect/*`, backend `PlaybackHub`, `ConnectRoutes`, `PairingRoutes` |
| Offline: IndexedDB downloads of songs/videos, "On this phone", offline banner | Yes | `offline/*`, `pages/OnThisPhone.tsx` |
| Server downloads, export/import, profiles, auth, per-profile prefs | Yes | `DownloadRoutes`, `LocalRoutes`, `AuthRoutes` |
| PWA: manifest (standalone), service worker (app-shell only, network-first, never caches API/media), icons, apple-touch-icon | Yes | `public/manifest.webmanifest`, `public/sw.js`, `main.tsx` |
| Update banner, version display | Yes | `components/updates` |
| Tauri 2 desktop shell | Minimal | `desktop/src-tauri` |
| Podcasts (shows, episodes, subscriptions, progress, speed, sleep timer) | **No** | none |
| Playback speed / sleep timer in audio engine | **No** | `playbackRate` only read for position state |
| Spotify-style music playlist reordering | Backend yes (`PUT /music/playlists/.../tracks/{id}/position`); UI not audited |  `MusicRoutes.kt` |
| Saved albums, followed artists | Backend tables exist (`music_saved`, `music_artists`) | `Tables.kt` |

## 2. Architecture map

- **Frontend** (React 18, TS, Vite 5, Tailwind 3, React Router 6, Zustand 4, TanStack Query 5, axios, hls.js, react-player 2, lucide). `App.tsx` mounts one `BrowserRouter`; one `<main>` with all routes; `MiniPlayer`, `NowPlaying`, `ConnectBar`, `MusicTabBar` live outside `<Routes>`, so they persist across navigation.
- **Backend** (Kotlin, Ktor 2.3.12, NewPipeExtractor v0.26.4, Exposed 0.50.1 + SQLite). Routes in `routes/`, extraction in `services/ExtractorService.kt` (598 lines) and `MusicService.kt`, persistence in `database/repositories/`.
- **Stream path:** frontend → `GET /stream/{id}` (extractor) → `GET /proxy` / `/hls` (StreamProxyRoutes rewrites/proxies media).
- **Music data:** `/music/search|collection|radio|artist` + per-profile library routes (likes, playlists + items + position, artists, saved).
- **State split already follows the spec:** Zustand = transient/device state (persisted to localStorage `chrupipe-music`), backend = durable user data, TanStack Query = server data.
- **CI:** `.github/workflows/build_check.yml` (backend `gradlew build`, frontend build/test, deploy-script tests), `screenshots.yml`.

## 3. Reusable components (frontend)

`TrackRow`, `CollectionGrid`, `HomeParts` (shelves/tiles), `LibraryParts`, `ListHeader`, `PlaylistPicker`, `CreateSheet`, `BackButton`/`MusicSubpage`, `VideoCard`/`VideoGrid`, `ChannelHeader`, `PlayerControls`, `AddToPlaylistModal`, `ServiceSelector`, `ConnectSheet`. Podcasts can reuse `CollectionGrid`, shelves, `ListHeader`, `PlaylistPicker`, `CreateSheet` patterns.

## 4. Reusable services (backend)

`ExtractorService` (search/stream/channel/comments/trending), `MusicService` (YT Music search/collection/radio/artist), `StreamProxyRoutes`, `MusicLibraryRepository` (likes/playlists/artists/saved), `FeedRefresher` (subscription feed refresh: pattern for podcast new-episode feed), `HomeRecommender`, `PlaybackHub`, `QueueRepository`.

## 5. Missing functionality

1. Podcasts end to end (provider, model, routes, UI, player controls).
2. Playback speed, ±15/30 s skip, sleep timer, per-episode progress in the audio engine.
3. Mode model: today only `videos | music`; spec wants Music's All/Music/Podcasts sub-navigation and a Home/Videos/Music/Library bottom nav (today: mode switch at top plus Music tab bar: Home/Search/Library/Create). **Decided by owner after M0: keep the existing mode switch, Music tab bar and desktop three-panel layout; add Music/Podcasts distinction inside Music (in M5, once podcasts exist).**
4. Safe-area: `viewport-fit=cover` is missing from `index.html`; `env(safe-area-inset-*)` appears in ~10 files (mostly Music), not in Videos shell. Without `viewport-fit=cover` on iOS, the env values resolve to 0.
5. PWA gaps: no `apple-mobile-web-app-status-bar-style`, no manifest `id/scope/orientation/shortcuts`, service worker has no update-prompt that avoids interrupting playback (it calls `skipWaiting()` + `clients.claim()` on install; app shell only, so media is unaffected, but a mid-session JS asset swap is possible *(unverified)*).
6. Videos redesign items (category chips, hover previews, search suggestions/recent searches) need a per-feature check in M3; not audited line by line.

## 6. YouTube Music capability assessment

NewPipeExtractor v0.26.4 `YoutubeSearchQueryHandlerFactory` exposes `MUSIC_SONGS`, `MUSIC_VIDEOS`, `MUSIC_ALBUMS`, `MUSIC_PLAYLISTS`, `MUSIC_ARTISTS`; all five are wired in `MusicService.SEARCH_TYPES`.

| Capability | Status |
|---|---|
| Search (5 types) | Implemented |
| Track metadata, duration, artwork, stable IDs (11-char video IDs) | Implemented (`toTrack`, `bestImage`) |
| Albums/playlists | Implemented (`collection`; albums detected by `OLAK5uy_` prefix) |
| Artist page | Implemented (`artist`), tabs-based; top songs are **derived** by name matching (`topSongs`), not a native "popular" list |
| Radio / related | Implemented (`radio`) |
| Music home recommendations | **Not a YT Music endpoint here**; Music Home is built from the user's own library/recents plus radio and follows (honest, personalised) |
| Artist "related artists", "singles & EPs" separation | Not verified; check `artist()` tabs in M4 |
| Lyrics, YT Music charts | Not supported |

## 7. Podcast capability assessment *(unverified at runtime)*

- NewPipeExtractor v0.26.4 has **no dedicated podcast entity**. YouTube podcast shows are ordinary **playlists** (often `PL…`/`VL…`, sometimes surfaced in `MUSIC_PLAYLISTS` or normal `playlists` search filter); episodes are **videos** with audio streams; the publisher is a channel. The existing `youtube.com/podcasts/popularepisodes` trending kiosk URL is already used in `ExtractorService`, so a "popular episodes" source exists.
- **Required spike (first M5 task, before any schema):** against the live service, check: (a) can search return podcast shows (playlist filter, or `music_playlists` with podcast results)? (b) do show playlists return stable ordered episodes with publish dates, durations, descriptions? (c) is there a way to tell a podcast playlist from an ordinary one? If (c) fails, podcasts become *user-curated*: "subscribe" to any YouTube playlist/channel and mark it a podcast. That is an honest fallback.
- Mapping (when verified): Show = YouTube playlist ID (or channel ID) + source URL; Episode = video ID + parent show ID. Never persist stream URLs.
- RSS: design the show/episode `provider` column (`youtube` | `rss`) now; do not implement RSS in the first pass.

## 8. iOS compatibility assessment

- The web app is a standalone-capable PWA already. Target modes: Safari tab, installed PWA, native (§10).
- Known iOS facts relevant here (general platform behaviour, not tested on this project): audio must start from a user gesture; locked-screen audio continues only for an already-loaded media element; MediaSession works in Safari 15+ and installed PWAs; the **service worker must be https**; installed PWAs may have different audio-session handling than Safari tabs. All must be device-tested in M6.
- Already handled in code: unlock-on-tap prime, blob preloading, re-register lock-screen handlers on each play, re-seek after hidden seek (`healAfterHiddenSeek`), ±10 s handlers set to `null` so iOS shows prev/next.
- Gaps: audio-interruption (phone call, Siri, other app) handling is not explicit (only `pause`/`play` events); AirPlay is untouched; Bluetooth relies on Media Session; `viewport-fit=cover` missing.

## 9. Safari/PWA limitations to document in M6

No guaranteed background fetch for the next song (hence the blob preload); no push or background sync for new-episode refresh; install requires manual "Add to Home Screen"; no programmatic AVAudioSession control; service worker unavailable on plain `http://LAN-IP`, so install/offline need https *(already noted in `sw.js`)*; storage may be evicted by iOS after inactivity (affects IndexedDB offline songs).

## 10. Native iOS feasibility

`desktop/src-tauri` is Tauri 2 with only `tauri-plugin-shell`, `#[cfg_attr(mobile, tauri::mobile_entry_point)]` present, but **no `gen/apple` project, no `tauri ios init`, no mobile plugins, version still 1.0.0, `csp: null`**. An iOS build requires macOS + Xcode + an Apple developer account, none of which are available in this Windows environment, so it cannot be built or tested here. The WKWebView in a Tauri iOS app has the same HTML audio limitations as Safari unless a native Swift plugin sets `AVAudioSession.playback` and Background Modes → Audio.
**Decision:** defer. Do not start native work unless M6 device testing shows Safari/PWA cannot keep audio alive when locked. If it does, the minimal change is a small Swift plugin (AVAudioSession playback category + Background Modes) around the existing web UI, not a rewrite.

## 11. Playback architecture assessment

Strengths: one engine, one store, UI decoupled; engine is a module singleton (no React rerender can reset it); queue persisted; resume position; Connect remote control; diagnostics log.
Gaps for podcasts: `MusicTrack`-typed queue, no `playbackRate` control, no skip-15/30, no sleep timer, no per-item progress map, `recent` list is songs only, Media Session `seekforward/backward` deliberately null (for music; podcasts want 15/30 s handlers instead; register per item kind).
Videos use react-player in `Watch.tsx` (separate from music engine); music pauses when a video plays and vice versa. **Keep this separation**: no merge.
Recommendation: extend `player.ts` with an item `kind`, a `rate` field applied to `a.playbackRate`, `skip(±s)`, a sleep-timer module (timeout + end-of-episode flag), and a progress table keyed by episode ID. Do not split into new engine files until `player.ts` growth makes it necessary (it is already 699 lines; extract the timer and progress into small sibling modules).

## 12. Database impact

Exposed `createMissingTablesAndColumns` is used, so **adding tables is non-destructive**. Planned new tables (all per-user, `user_id` like existing music tables): `podcast_shows`, `podcast_subscriptions`, `podcast_progress` (episode_id, position, duration, played flag, updated_at), `podcast_saved_episodes`, optional `podcast_history`. No existing table is altered. Existing music tables already cover likes, playlists/items with position, followed artists, saved albums. Recent-played for music lives in client localStorage today; moving it server-side is optional and out of scope until requested.

## 13. Technical risks

1. **Podcast extraction may not be reliably identifiable** in NewPipeExtractor (spike first).
2. iOS locked-screen behaviour can't be validated without a device; the owner must test.
3. Large `Watch.tsx` (1084) and `player.ts` (699) are regression-sensitive; change them surgically.
4. Navigation rework (bottom nav) conflicts with the existing, recently shipped mobile design; needs owner decision.
5. The "download whole track into memory" strategy is fine for songs; a 1-3 hour podcast episode would be large (hundreds of MB). Podcasts need streaming (or range-chunked) playback instead of whole-blob, with a documented lock-screen tradeoff to test on device.
6. Service-worker `skipWaiting` on update could swap JS under a running session.
7. YouTube extraction breakage is outside our control (NewPipeExtractor version bumps).
8. Scale of spec vs. repo: ~85% of M3/M4 is already shipped; blindly "rebuilding" would regress it.

## 14. Dependency assessment

No new runtime dependencies are needed for M1-M5. Optional: `vite-plugin-pwa` is **not** recommended (hand-written SW already works). Sortable/drag lists for queue reorder: implement with pointer events or a tiny helper unless one already exists. Keep NewPipeExtractor v0.26.4 unless the spike requires an upgrade (stop and report if so).

## 15. File-level implementation targets

- Shell/nav: `App.tsx`, `components/layout/{Navbar,Sidebar}.tsx`, `music/MusicTabBar.tsx`, `mode/appMode.ts`, `index.html`, `index.css`, `tailwind.config.js`.
- Engine: `music/player.ts`, `music/useMusicStore.ts`, `music/queue.ts`, `src/types` (`PodcastEpisode`).
- Podcast backend: new `services/PodcastService.kt`, `routes/PodcastRoutes.kt`, `database/repositories/PodcastRepository.kt`, additions to `Tables.kt`, `Models.kt`, route registration, `LocalRoutes.kt` export/import additions.
- Podcast frontend: new `frontend/src/podcasts/` (follow the existing `music/` folder convention, not the proposed `features/` tree; don't move files), pages `Podcasts*.tsx`, API in `api/client.ts`.
- PWA: `public/manifest.webmanifest`, `public/sw.js`, `main.tsx` (update handling), `index.html`.
- Docs/tests: `README.md`, `CHANGELOG.md` (project uses per-release entries and version bump in `frontend/package.json` + `backend/build.gradle.kts`), tests beside code (`*.test.ts(x)`, `src/test/kotlin`).

## 16. Ordered task breakdown

Follow existing repo convention: one versioned release per milestone chunk with a CHANGELOG entry.

- **M1 Shell:** (a) `viewport-fit=cover` + safe-area utilities across Videos shell; (b) ~~bottom nav~~ not done by owner decision; (c) Music/Podcasts sub-nav moved to M5 (no podcast content yet); (d) shared tokens (Videos red / Music green) audit in `tailwind.config.js`; (e) shared toast/confirm moved to M5 (first real need). **M1 status: approved; (a) done, (d)/(e) deferred; see handoff.** Portability fix done separately: `connectSheet.ts` renamed `connectSheetState.ts` (case collision with `ConnectSheet.tsx` broke Windows/macOS builds). Windows validation: tsc and vite build pass; tests need `NODE_OPTIONS=--no-experimental-webstorage` on Node 26 (see handoff).
- **M2 Playback:** **(a) DONE and APPROVED (desktop-browser smoke passed, `frontend/smoke/m2a.mjs`):** `kind` (optional `MusicTrack.kind`, default music), podcast-only speed, skip -15/+30, sleep timer, per-episode progress; new sibling modules `music/playbackKind.ts`, `sleepTimer.ts`, `episodeProgress.ts` + `player.ts` wiring; tests incl. `playerPlayback.test.ts` (fake audio element). **(b) DONE and APPROVED by owner (reviewed; not committed):** podcasts stream through the same app-wide `<audio>` (no whole-file download, no memory blob), with recovery from dropped connections; `/proxy` Range handling verified, one narrow backend fix (`Accept-Ranges: none` when the host ignored the Range) and 9 backend tests; see handoff for architecture and limits. Podcast playback is NOT exposed to users (no UI, no extraction; `kind: 'podcast'` is only reachable programmatically). **Still open (playback foundation NOT yet complete):** (c) Media Session per kind: **DONE and APPROVED by owner (reviewed; not committed)**: `music/mediaSessionPlan.ts` + wiring in `player.ts`, tests in `mediaSession.test.ts`; podcasts get play/pause and, only when `streamRanges === true`, seekto/±skip; no previous/next for podcasts; `clearQueue` clears metadata/handlers/state; real-device/OS lock-screen validation remains OUTSTANDING (only fake-mediaSession unit tests; whether each OS honours an omitted seek action is unverified); **M2(a), (b), (c) and (d) are all reviewed and approved**; (d) interruption handling: **DONE and APPROVED by owner (reviewed; not committed).** Qualifications: AudioSession interruption recovery is implemented but NOT confirmed functional in any released browser; it requires both `AudioSession.state` and the `statechange` event (runtime-detected; `music/interruption.ts` + wiring in `player.ts`). Browser-managed pause/resume of audible media is the primary recovery path; application-managed recovery is only a fallback when the browser reports `active` but the audio element is still paused. The `interrupted -> inactive` case where playback stays paused is a documented limitation, not a solved scenario. Real browser and device validation remains OUTSTANDING; this is not verified Safari/iOS support nor general cross-browser interruption support; (e) queue reorder/clear/manual-vs-context: separate, do NOT implement without explicit authorization. (f) tests ongoing. **Carried forward:** (1) investigate per-host `Referer`/`Origin` in `/proxy` before real podcast-host integration, preserving existing provider behaviour (today `soundcloud.com` is sent to all hosts); (2) future UI must respect `streamRanges` and not promise seeking/resume where unsupported; (3) the baseline Gradle failure stays documented (see handoff). Original scope: (a) `kind` + `rate` + skip + sleep timer + progress in engine/store; (b) streaming path for long episodes; (c) Media Session per kind; (d) interruption handling; (e) queue reorder/clear/"manual vs context" distinction if missing; (f) tests.
- **M3 Videos: reviewed and APPROVED (approval granted 2026-12-09; not committed).** M4 and later milestones are not started and not authorized; M2(e) remains deferred and unauthorized. Audit: recent searches and Popular service tabs already existed; skeletons, search suggestions, category chips and hover previews did not. Done: (1) skeleton grid on Home/Search/Popular; (2) search suggestions (backend `GET /search/suggestions`, NewPipe 0.26.4 `StreamingService.getSuggestionExtractor().suggestionList(String)`, Navbar dropdown merged with recent searches); (3) Home "All / Last 24 hours / Last 7 days" chips (rolling windows on `uploadDateTimestamp`, client-side only; renamed from Today/This week at owner review because the windows are rolling, not calendar days). **Skipped by decision:** hover previews (extra stream fetches, little phone value); topic or channel chips. Feed/History/Watchlist/Channel keep their spinners. See the handoff for details and test results.
- **M4 Music: reviewed and APPROVED (2026-12-09; not committed). M4a approved; M4b skipped; M5 and later not started and not authorized; M2(e) remains deferred and unauthorized.** (Narrowed by owner after the M4 audit:) the audit found saved albums, followed artists, playlist edit/up-down reorder and Library sort/search/chips already shipped, so they are not rebuilt. Queue reorder and manual-vs-context stay in M2(e) (unauthorized). Remaining scope: **M4a** playlist track filter and sort (frontend only): implemented, reviewed and approved 2026-12-09 (header Play/Shuffle follow the displayed list); **M4b** singles/EP separation: **deliberately skipped** by owner decision (NewPipeExtractor 0.26.4 gives no reliable release type; no heuristics, no `releaseType`, no backend/DB change); the unified "Albums and singles" list stays. Possible separate follow-up (not done, not investigated): the artist Releases tab came back empty in the live probe. Related artists, Music search suggestions and playlist drag-and-drop are excluded.
- **M5 Podcasts:** spike → schema → routes → pages (search, show, episode, subscriptions, saved, history, new-episodes feed) → player controls UI.
  - **Status (2026-12-09): M5.1a (backend catalog, source/parser, search, URL resolution) APPROVED and complete; not committed.** Details in the session handoff ("M5.1a"). Planned slices: M5.1b subscriptions and episode synchronization; M5.1c progress, saved episodes, history, user state, epochs, reset tombstones, export/import (v4 reset-aware design approved, binding for M5.1c); M5.1d streaming and proxy integration; M5.2 frontend. **M5.1b (subscriptions, episode sync, refresh queue; backend only) is implemented per the approved revision 3 and awaits owner review; not committed. M5.1c and later are not started and not authorized.** The "required spike" in §7 was done as part of M5.1a against live InnerTube (not NewPipeExtractor): YouTube flags podcasts explicitly (`LOCKUP_CONTENT_TYPE_PODCAST`) and show pages carry `is_podcast_show_page`, so podcast discovery is not limited to user-curated playlists; SHOW/PLAYLIST results are never auto-classified.
- **M6 iOS/PWA:** manifest/SW refinements, safe update flow, owner device test script, document Safari/PWA/native differences, native decision.
- **M7 Regression:** full suites, Docker, Tauri desktop build, data-migration test on a copy of a real DB.

## 17. Testing strategy

Frontend: `pnpm install && pnpm build && pnpm test` (vitest, jsdom, `fake-indexeddb`). Backend: `./gradlew build` (JDK 22; tests in `src/test`). Pattern: pure logic extracted to `*.ts` with sibling `*.test.ts`, as the repo already does. Backend API tests use `TestSupport.kt`. Manual: owner device checklist from spec §19 (items 1-20). Console-error and responsive checks via browser at 390×844, 768, 1280.

## 18. Acceptance criteria

As spec §19, with these clarifications: no milestone is complete without a green `build_check`; podcast features ship only if the spike confirms the data is real; iOS items are "verified" only after an owner device run; unsupported provider features are documented, not faked.

## M5.1b-R implementation record (2026-12-10, historical as reported then; M5.1b was approved after the later sections below)
**B1 (profile deletion):** `UserRepository.delete` now also deletes the profile's `podcast_subscriptions` rows inside the same `transaction` (so a failure rolls the follows back together with the profile). The shared catalog (`podcast_shows`) and episode rows are kept. Refresher eligibility needs no change: `dueShows` only returns shows with at least one subscription and `refresh()` returns early when `hasSubscribers` is false, so an abandoned show is neither scheduled nor requested, even if it was already queued. Not done (not authorized): a one-time cleanup of subscription rows whose user already no longer exists (no such rows can be created any more).
**B2 (rate limiting):** `GET /podcasts/search`, `GET /podcasts/resolve` and the lookup inside `POST /podcasts/subscriptions` (url form) now run through `viaYouTubeGate` (`PodcastRoutes.kt`), which uses `PodcastRefresh.current().gate`, the same `RequestGate` the episode walker uses (the only YouTube limiter the app has; `ExtractorService`/feeds have none). No DB transaction is open around it. Cooldown active: nothing is sent, `503` + `Retry-After` + code `youtube_cooling_down` (checked again at the gate so requests queued behind a 429 are not sent). Upstream `429`: `gate.note429()` (the global cooldown the refresher also honors) then the same 503. Waiting for the gate is cancellable and limited to 45 s (`gatedLookupBudgetMs`, test seam): then `503` `lookup_busy`, retry in 5 s. A reply that arrives resets the 429 doubling (`noteOk`). 404/`INVALID_ARGUMENT`-400 classification stays in `YouTubePodcastSource.resolve` (unchanged); not found, invalid input and other upstream failures (`502`, as before) never start a cooldown. The previous `runCatching` swallowed `CancellationException`; it no longer does.
**Tests:** new `ProfileDeletionPodcastTest` (5: follows removed, others kept; catalog and episodes kept; abandoned show not due/queued work dropped with no request for it; repeat and empty deletion safe; rolled back with the profile) and `YouTubeGateRoutesTest` (8: gap for search and resolve; a lookup waits behind a refresh request holding the gate; 6 concurrent lookups never overlap and keep the gap; 429 on search blocks resolve, search and subscribe-by-url and shows on the refresher; 429 on resolve; request queued behind a 429 is not sent; invalid input/404/500/400/network never start a cooldown; busy gate gives up, failure and cancellation free the gate). Focused: 13/13 pass. Full backend (`.\gradlew.bat test --no-configuration-cache`): 425 tests, 1 failure, the known `FeedAndDownloadsTest` Windows-path failure; the `LibraryApiTest` ordering defect did not occur this run and is not fixed. Frontend untouched, not re-run.
**Limits:** a `@handle` link takes two upstream requests (handle lookup, then browse) inside one gate turn, so the second follows the first without the gap. The cooldown pauses the background refresher loop and manual refresh answers, but `EpisodeWalker` itself does not re-check it when called directly. The new `503` bodies are new responses for search/resolve/subscribe-by-url. No frontend change, so the UI shows its generic error for them.

### M5.1b-R follow-up (2026-12-10, historical as reported then; M5.1b was later approved)
**Correction to the record above: the limiter is podcast-wide, not application-wide.** `RequestGate` (`PodcastRefresh.current().gate`) is shared only by podcast operations: `GET /podcasts/search`, `GET /podcasts/resolve`, subscribe-by-url, and episode refreshes (`EpisodeWalker`, scheduled and manual). Everything that goes through NewPipeExtractor (`NewPipeDownloader`: `ExtractorService` search/streams/channels/comments/popular, `FeedRefresher`, `MusicService`, the downloads' own extraction, `LocalRoutes`) does not use it, does not observe its cooldown and does not start it. Read "global cooldown" in the entries above as "podcast-wide cooldown". The requirement of one application-wide YouTube gate and cooldown is **not met yet** (design investigation below; not implemented).
**Done:** `EpisodeWalker.fetch` now reads the cooldown inside the gate turn, immediately before each upstream request. If a cooldown is active the walk stops as `THROTTLED` (partial, like a 429) without sending and without extending the cooldown. This also covers a refresh already in progress, a request that waited behind another, and `processNext`/`processAll`. New tests (`EpisodeWalkerTest`: cooldown started by someone else mid-walk; cooldown begun while a walker waited for the gate; active cooldown means no request at all) fail without the fix (checked by removing it). New `ProfileDeletionPodcastTest` test: a queued refresh is dequeued but sends nothing once the last follower is deleted. Focused podcast tests pass; see the full-suite result in the report.
**Still open:** `@handle` resolution makes two upstream requests (`navigation/resolve_url`, then `browse`) in one gate turn, with no gap or cooldown re-check between them (a 429 on the first does stop the second). A deletion that lands after `refresh()` checked `hasSubscribers` lets that one refresh finish (writes only shared catalog rows). Application-wide gate: see design below.

#### Application-wide YouTube gate: design (investigation only, nothing implemented)
**Where requests leave the process.** (1) `NewPipeDownloader.execute` (`NewPipeDownloader.kt:34`): blocking `HttpURLConnection`, one call per HTTP request, called from NewPipeExtractor on whatever thread the caller is on (`ExtractorService`, `MusicService`'s `async(Dispatchers.IO)`, `FeedRefresher` coroutines under a `Semaphore`). It serves YouTube, SoundCloud, PeerTube, Bandcamp, media.ccc.de, Odysee. (2) `HttpInnerTubeTransport` (`YouTubePodcastSource.kt`): JDK `HttpClient`, only `www.youtube.com/youtubei/v1`. (3) Download and stream-proxy traffic to `*.googlevideo.com` (`DownloadRoutes.kt`, `StreamProxyRoutes.kt`): media bytes, ranges, long transfers. Not part of extraction pacing.
**Smallest safe architecture.** One `YouTubeGate` object (the existing `RequestGate` logic, held in a process-wide holder instead of inside the refresher; `PodcastRefresher` and tests keep injecting their own instance). It is applied at the two request-issuing points only, never at a route or service level, so nothing can be gated twice:
- `NewPipeDownloader.execute`: when the URL host is YouTube (`youtube.com`, `youtu.be`, `ytimg`-free list limited to extraction hosts: `www.youtube.com`, `m.youtube.com`, `music.youtube.com`, `youtubei.googleapis.com`), run the one HTTP exchange inside the gate and read the cooldown inside the turn. A 429 response calls `note429()` and the call returns the response as before (NewPipe turns it into its own exception); other hosts skip the gate entirely, so SoundCloud and the rest are never throttled for YouTube's sake. Because `execute` is blocking and called from plain threads, use a blocking facade (`runBlocking` inside `execute` is acceptable only because those threads are IO threads; or a `ReentrantLock` plus a monotonic "next allowed time" with `Condition.awaitNanos`, which avoids `runBlocking` and is interruptible).
- `HttpInnerTubeTransport.exchange`: replace the podcast-level `gate.call` wrappers (`EpisodeWalker.fetch`, `viaYouTubeGate`) by a gate inside the transport, one turn per actual HTTP request. That alone fixes `@handle` (two requests = two turns, each with the gap and cooldown check) and any retry or continuation.
- Not gated: googlevideo media downloads, stream proxy, Range requests, thumbnails. They are not extraction calls, they are long, and holding a turn for them would serialize downloads. Their 429/403 stay handled where they are.
**Avoiding double gating:** the gate lives only in the two leaf layers above. `EpisodeWalker` and the routes keep their cooldown *reading* (to stop early and answer 503) but stop acquiring turns themselves; otherwise a non-reentrant `Mutex` would deadlock. Podcast code never calls `NewPipeDownloader`, and NewPipe never calls the InnerTube transport, so no request meets both.
**Pacing cost:** a 1 s gap serializes all YouTube extraction. A feed refresh (many channels, concurrency from `FeedRefresher`) would take one request per second instead of in parallel, and an interactive search would queue behind it. Mitigation: a separate minimum gap for NewPipe (e.g. 250 ms, or a small concurrency limit) but one shared cooldown; or priority for interactive calls. This needs an owner decision before it is built.
**Cancellation and waiting:** the gate wait must be interruptible (thread interrupt for blocking callers, coroutine cancellation for the transport) and must release the turn in `finally`. No database transaction may be open around `ExtractorService` calls (not true today in every caller: to be audited per route before enabling the wait).
**Retries and redirects:** `HttpURLConnection` follows same-protocol redirects inside one `execute`; those hops are not separate turns (acceptable: same logical request). NewPipe's own multi-request extraction (player JS, signature, then `player`) is several `execute` calls, so each is paced and the extraction becomes slower; real-world latency must be measured.
**Files likely affected:** new `services/YouTubeGate.kt` (or move `RequestGate`), `NewPipeDownloader.kt`, `services/podcast/YouTubePodcastSource.kt` (transport), `services/podcast/EpisodeWalker.kt`, `services/podcast/PodcastRefresher.kt` (take the shared instance), `routes/PodcastRoutes.kt` (stop acquiring, keep reading), tests.
**Risks:** slowing every YouTube extraction and the feed refresh; deadlock if any layer still acquires a turn around a gated call; `runBlocking` on request threads; extraction hosts list drifting (YouTube Music, consent redirects); a 429 from NewPipe being reported as an exception whose class we must detect reliably (`ReCaptchaException`, `HttpResponse.code == 429`) so it is checked on the response in `execute`, not on the exception.
**Tests required:** NewPipeDownloader against a local server: YouTube-host requests wait for the gap, non-YouTube hosts do not; 429 starts the shared cooldown and a queued request is not sent; cooldown visible to podcast search, `ExtractorService` and the walker; cancellation and interrupt release the turn; two `HttpInnerTubeTransport` requests of one `@handle` resolve are spaced; no double gate (a podcast lookup consumes exactly one turn per HTTP request); downloads and Range streaming unaffected and not gated; concurrent extraction under load keeps the gap.

### Application-wide YouTube gate: implemented (2026-12-10; approved with M5.1b)
Supersedes the "podcast-wide" caveat above for extraction and InnerTube requests; the design notes above were followed except where listed under deviations.
- **One gate:** `RequestGate.shared` (`services/podcast/RequestGate.kt`, name and package kept to limit churn). Used by `NewPipeDownloader.execute` and `HttpInnerTubeTransport` (default argument), and by `PodcastRefresher`/`EpisodeWalker`/the routes only to **read** the cooldown (`cooldownRemainingMs`). Test `the transport, the downloader and the refresher all use the one shared gate` pins this.
- **Per HTTP request:** each request takes its own turn (`turn` for coroutines, `turnBlocking` for NewPipe's blocking downloader). Both requests of an `@handle` lookup, every page, retry and continuation are separate turns. The walker and routes no longer take turns themselves (a turn inside a turn would deadlock; `turnBlocking` fails fast on nesting). Pacing depends on the priority, see next bullet.
- **Cooldown:** a 429 from either transport calls `note429()` (15 min, doubling, max 2 h); it is checked again inside the turn right before sending, so queued requests are refused with `YouTubeCooldownException` (an `IOException` subclass of the sealed `YouTubeGateRefusal`, recognized by type and never by message text; `StreamExtractionErrorClassifier` only looks at 429 for SoundCloud URLs and does not recognize YouTube cooldowns). A transport 429 sets `PodcastSourceException.rateLimitNoted` so the walker/routes don't count it twice.
- **Priorities (pacing, G1):** `INTERACTIVE` (default: searches, resolution, browsing, playback extraction) and `BACKGROUND` (marked by `RequestGate.background()` or `asBackground {}`: scheduled `FeedRefresher` loop and podcast episode refreshes). **Interactive:** no fixed gap, up to 4 in flight (`maxInteractiveInFlight`), never waits for a background request in flight or queued; a token bucket (burst 10, refill 5/s) only guards against runaway loops. **Background:** at most 1 in flight, at least 1 s (`minGapMs`) from the end of one background request to the start of the next, and it starts only while no interactive request is waiting (it can be held back during bursts of user activity). There is no fairness streak any more. **Bounds (unchanged):** 64 interactive and 512 background waiters; a full line fails at once with `YouTubeGateBusyException` (routes answer 503 `lookup_busy`, the walker stops with reason `busy`, NewPipe callers get an `IOException`). Waiting is cancellable (coroutine cancellation or thread interrupt) and the place is always given back. **Logging:** one INFO line when any gated request waited over 1 s (priority, wait in ms, queue lengths); nothing per request otherwise. The cooldown after a 429 is unchanged and applies to both priorities.
- **Host classification** (`services/YouTubeHosts.kt`, from the extractor jar v0.26.4 and the app's own URLs): gated = `youtube.com` and any subdomain (www, m, music, charts, suggestqueries-clients6), `youtu.be`, `youtubei.googleapis.com`. Not gated = `googlevideo.com` (media, downloads, Range, long transfers), `ytimg.com`, `ggpht.com`, `takeout.google.com` and other Google hosts, SoundCloud/PeerTube/Bandcamp/media.ccc.de/Odysee, lookalikes (`notyoutube.com`, `youtube.com.evil.example`, userinfo tricks), non-http(s). The InnerTube transport is YouTube by construction and always gated. Redirects followed inside one `execute` count as that request.
- **Tests (new):** `RequestGateTest` (9: spacing and one-at-a-time, interactive before background without interrupting, fairness, bounds, cancel while queued, cancel in gap/failure/timeout, 429 while queued, blocking callers/interrupt/nesting, priority marking), `YouTubeHostsTest` (2), `YouTubeGateTransportTest` (11: one shared gate, handle lookup spaced between its two actual requests, pages spaced, 429 once and not double-counted through the walker, queued request not sent after a 429, 404/500/400 no cooldown, cancel/timeout leave the gate free, NewPipe gated vs ungated hosts, cross-visibility of the cooldown both ways, non-YouTube 429 ignored, background waits behind interactive). Four existing tests that relied on the walker/route taking turns now put a `GatedSource` (the fake behind a turn, like the transport) in front of the fake source.
- **Results:** full backend `.\gradlew.bat test --no-configuration-cache`: 451 tests, 2 failures, both known baselines (`FeedAndDownloadsTest` Windows path; `LibraryApiTest` "watching again moves a video to the top" ordering, intermittent). The new tests passed 3 consecutive reruns. Live check (real YouTube extraction through the gate, then a real phone-save download and full decode) passed: h264+aac, 213 s.
- **Limits / deviations:** the 1 s gap now applies to background requests only, so a feed refresh still extracts one request per second while interactive requests no longer queue behind it (G1; real-world effect not yet measured on Dev). `PodcastRefresher.start` and the other callers (`HomeRecommender`, popular, music) outside the feed and podcast refreshers are interactive by default. NewPipe makes several `execute` calls per extraction, each one a turn. A thread blocked in an HTTP exchange is not interrupted by cancellation (only waiting is). `RequestGate` still lives in `services.podcast`.

### Gate corrections after review (2026-12-10; reviewed and approved with M5.1b)
Four corrections to the application-wide YouTube gate, from the read-only review.
- **Manual refresh priority.** `PodcastRefresher.Entry` has an `interactive` flag. Only `requestRefresh` (the person's "refresh now") sets it; scheduled refreshes and first syncs stay background, as do scheduled feed refreshes. A manual request that finds the show already waiting (scheduled, or first sync) upgrades that entry in place (same place in line, `AlreadyQueued`/`Queued` answers unchanged). `pop()` returns the entry; `refresh` runs the walk in `RequestGate.interactive()` or `RequestGate.background()`. Nothing bypasses the gate: an interactive turn still waits its turn, re-checks the cooldown right before sending, and the per-show 5-minute limit, per-profile pending cap, queue bound, global cooldown and fairness streak are unchanged.
- **Redirects (`NewPipeDownloader`).** `HttpURLConnection` no longer follows redirects (`instanceFollowRedirects = false`); `execute` follows them itself, at most 5 (`MAX_REDIRECTS`), each hop classified on its own by `isGated`. A YouTube hop takes its own `turnBlocking` turn (gap, cooldown check immediately before sending, 429 noted before the next hop); a hop to any other host takes no turn and drops `Cookie`/`Authorization` when it crosses between gated and non-gated hosts; a hop back to YouTube takes a turn. 301/302/303: GET without body (HEAD stays HEAD); 307/308: same method and body. A loop or more than 5 hops throws `IOException`; a redirect to another scheme or with no `Location` is returned as it is. `Response.latestUrl` is still the URL NewPipe asked for. `HttpInnerTubeTransport` already never followed redirects (JDK `HttpClient` default `NEVER`): a 3xx is a `PodcastSourceException` after exactly one request (now tested).
- **Typed refusals.** `YouTubeCooldownException` and `YouTubeGateBusyException` share the sealed parent `YouTubeGateRefusal`; `Throwable.gateRefusal()` finds one anywhere in a cause chain and `rethrowGateRefusal()` lets a catch pass it on. Nothing identifies a cooldown by message text. `ExtractorService` (search, getStreams without the `IllegalArgumentException` wrapping, channel, feed, tabs, comments, trending, kiosks, related items), `MusicService`, `YouTubeRoutes`, `MusicRoutes` and the subscription import rethrow it; ordinary errors keep their fallbacks. `StatusPages`: cooldown is 503 + `Retry-After` + `youtube_cooling_down`; a full queue is 503 + `Retry-After: 5` + `lookup_busy`. `FeedRefresher.refreshChannel` skips a channel while the gate cools down, and a refusal is not `markFailed`: nothing is recorded and the channel stays due. Only the transport that receives an upstream 429 calls `note429()`; the walker and routes no longer do (the `rateLimitNoted` flag is kept as the transport's marker). **Correction:** the earlier statement that the "429" in the cooldown message let `StreamExtractionErrorClassifier` recognise it was wrong; that classifier only looks at 429 for SoundCloud URLs.
- **Total deadline.** Gated NewPipe requests (YouTube hosts only) have a 30 s total deadline (`NewPipeDownloader.TOTAL_DEADLINE_MS`, internal `totalDeadlineMs` for tests) enforced by a watchdog that disconnects the connection, measured per hop, from first byte sent to last byte read (not idle time). It ends with `SocketTimeoutException` and releases the gate. Why 30 s: metadata and API replies take seconds and the ~2 MB player script about 15 s on a very slow link; the 60 s connect/read timeouts only measure idleness, and the gate is serial, so this bounds how long one bad response can hold up all YouTube requests. Downloads, Range streaming and other providers are unaffected (not gated, and the proxy clients are separate).
- **Tests added:** `GateRefusalPropagationTest` (8), `ManualRefreshPriorityTest` (8), `NewPipeRedirectAndDeadlineTest` (16); `EpisodeTestSupport.GatedSource` now acts like the transport (starts the cooldown on a 429 and marks it noted). Mutation check: forcing background priority fails 3 `ManualRefreshPriorityTest` tests; re-enabling automatic redirects hung the redirect tests (run stopped; sources restored).
- **Limits:** a gated request already running cannot be cancelled by coroutine cancellation; only the deadline (30 s) ends it. The 1 s gap is between requests, so effective spacing is 1 s plus request time. `FeedRefresher` still iterates its channel list during a cooldown but sends nothing. The Dev server's deployed commit and the `Test` branch workflow are described in the final report, not here.
