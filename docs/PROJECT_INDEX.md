# Project index

Navigation only. Each row names the authoritative document; read that one, not all of `docs/`.

| Area | Authoritative source |
|---|---|
| Current state, known issues, queue, open owner decisions | `docs/STATUS.md` |
| Product decisions (binding: section 3), roadmap (section 14), acceptance criteria (section 15), owner decisions (section 16) | `docs/UX_REDESIGN_IMPLEMENTATION_PLAN.md` (grep the heading, read a line range) |
| Start-here pointer (repeats the `CLAUDE.md` Docs section) | `docs/UX_REDESIGN_SESSION_HANDOFF.md` |
| Agents, autonomy, project memory (GitHub is authoritative) | `docs/agents/README.md`, `docs/agents/AUTONOMY_DIRECTION.md` |
| Approved decisions and agent boundaries | `docs/agents/decisions/` (index: its `README.md`) |
| Agent protocol, security, plan, roadmap | `docs/agents/PROTOCOL.md`, `docs/agents/SECURITY.md`, `docs/agents/PLAN.md`, `docs/agents/AUTONOMY_ROADMAP.md` |
| M3 rehearsal and M5 close-out evidence | `docs/agents/M3_REHEARSAL.md`, `docs/investigations/M5-closeout.md` |
| Investigation records | `docs/investigations/` |
| ETS assessment | `docs/ets/ASSESSMENT.md` |
| History (read only when asked) | `docs/archive/` |
| Release history, versions | `CHANGELOG.md` |
| Contribution and security policy | `CONTRIBUTING.md`, `SECURITY.md` |
| Coding rules by path | `.claude/rules/` (frontend, backend, podcast, deploy, testing) |
| Workflows | `.claude/skills/`; agents in `.claude/agents/` |
| Tooling scripts (check, repo-state, review-bundle, env-check, git-guard) | `scripts/`, usage in `CLAUDE.md` Commands |
| Automatic browser tests against a running Dev | `e2e/` (see its `README.md`), `deploy/run-e2e.sh`, `deploy/e2e-result.py`, `deploy/install-e2e.sh` |

## Code map

Go from a feature to its files. Backend = `backend/src/main/kotlin/com/chrupipe/` (`B/`), tests `backend/src/test/kotlin/com/chrupipe/` (`BT/`). Frontend = `frontend/src/` (`F/`); frontend tests sit beside the source as `*.test.ts(x)`. A feature moved into its own slice lives under `B/features/<name>/` and `F/features/<name>/`. Paths and globs only (no line numbers).

| Feature | Backend | Frontend | Tests | Rules |
|---|---|---|---|---|
| Videos, watch, comments | `B/features/video/`, `B/services/{StreamInfoCache,StreamExtractionErrorClassifier}.kt`, `B/services/youtube/{VideoLookup,SoundLinkCheck,SupportedServices,YouTubeIds}.kt` | `F/features/video/{watch,queue,home,popular}/`, `F/components/video/` (video cards), `F/hooks/useWatchProgress.ts`; the player's own controls, fullscreen and picture in picture, without YouTube: `F/player/video/`; sound that takes over when the phone is locked: `F/features/video/watch/{lockedSound,useLockedSound,useNextWhileLocked}.ts` | `BT/{StreamInfoCacheTest,SoundLinkCheckTest,HomeRecommenderTest,PopularTest}.kt`, `backend/src/test/kotlin/com/locostream/services/`, `F/features/video/watch/Watch.*.test.tsx` (page harness `F/features/video/watch/watchHarness.tsx`) | frontend, backend |
| ⋮ menu on video cards, message bar, hidden videos | `B/features/video/{HiddenVideoRoutes.kt,repository/HiddenVideosRepository.kt}` | `F/videoMenu/`, `F/components/ui/{Snackbar.tsx,snackbarStore.ts}`, `F/utils/share.ts` | `F/videoMenu/*.test.ts`, `F/components/video/VideoCard.menu.test.tsx`, `BT/HiddenVideosTest.kt` | frontend, backend |
| Channels and channel playlists | `B/features/video/VideoRoutes.kt` (`/channel*`, `/youtube/playlist`), `B/services/ChannelBrowse.kt`, `B/services/youtube/ChannelLookup.kt` | `F/features/video/channels/` | `BT/ChannelBrowseTest.kt` | frontend, backend |
| Search | `B/features/search/` | `F/features/video/Search.tsx`, `F/features/music/MusicSearch.tsx`, `F/components/layout/searchSuggest.ts` | `BT/SearchSuggestionsTest.kt` | frontend |
| Music | `B/features/music/` (routes, service, tables, models, `repository/`) | `F/features/music/` (music pages, library, lists, Home parts) | `BT/features/music/MusicTest.kt`, `F/features/music/*.test.ts(x)` | frontend |
| Player (audio engine and player screens) | none | `F/player/` (store `useMusicStore.ts`, engine `player.ts`, progress interface `playbackProgress.ts`, podcast buttons `PlayerButtons.tsx`; lock screen owner `lockScreen.ts`; computer screens: `desktop/`) | `F/player/**/*.test.ts(x)` | frontend |
| Podcasts (inside Music) | `B/features/podcast/` (InnerTube and feeds: `source/`; directory: `directory/`; repositories: `repository/`) | `F/features/podcast/` (show and episode list: `MusicPodcastShow.tsx`; Music Home's Podcasts: `PodcastHome.tsx`; API: `api.ts`; types: `types.ts`); player cards and skip rules are in `F/player/` | `BT/podcast/` (tests stay here, not under `BT/features/`) | podcast, backend |
| Downloads and offline | `B/features/download/` (address checks: `DownloadSafety.kt`) | `F/offline/` (Dexie `db.ts`, `downloader.ts`), `frontend/public/sw.js`, `F/pages/{Downloads,OnThisPhone,OfflineVideo,OfflineListPage,LocalPlayer}.tsx` | `BT/features/download/`, `BT/FeedAndDownloadsTest.kt`, `F/offline/*.test.ts` | backend, frontend |
| Archive (streamer VODs) | `B/features/archive/` (sync: `sync/ArchiveSyncer.kt`; pairing: `matching/`; HLS: `hls/`) | `F/features/archive/` | `BT/features/archive/`, `BT/PairingAndHlsTest.kt`, `F/features/archive/ArchivePlayer.chain.test.ts` | backend |
| Library, history, playlists, queue | `B/features/library/`, `B/routes/LocalRoutes.kt`, `B/features/video/{QueueRoutes,PlaylistContextRoutes,PlaylistContextStore}.kt`, `B/features/video/repository/QueueRepository.kt` | `F/features/video/{library,playlist,queue}/`, `F/components/playlist/` (the ⋮ menu's playlist choices), `F/components/library/` (list shell, rows, headers, shared item helpers), `F/player/queue.ts` | `BT/{LibraryApiTest,QueueAndChaptersTest,PlaylistContextTest}.kt`, `F/features/video/playlist/*.test.ts` | backend, frontend |
| Subscriptions and subscription feed | `B/features/subscription/` | `F/features/video/channels/{Subscriptions,Feed}.tsx` | `BT/{FeedAndDownloadsTest,MembersOnlyTest,HelpersTest}.kt` | backend, frontend |
| Connect and device pairing | `B/connect/{ConnectRoutes,PlaybackHub,LibraryTopic,LibraryChanges,TvProgress,QuietNotices,SyncedKeys,SyncedValuesRepository,SyncedValuesRoutes,SyncedValuesTable}.kt`, `B/routes/PairingRoutes.kt`, `B/services/PairingHub.kt` | `F/connect/` (store `useConnectStore.ts`, synced values `syncedValues.ts`, live library `libraryNotices.ts`, where features register `registry.ts`; two devices playing `twoDevices*.ts`, `useTwoDevicesBar.ts`, `TwoDevicesBar.tsx`, `OneDeviceSwitch.tsx`, `F/components/layout/AppTwoDevicesBar.tsx`; songs and episodes `F/player/{audioConnect.ts,ConnectSheet.tsx,connectSheetState.ts}`, `F/components/layout/SoundBar.tsx`; video, music and podcast sides `F/features/{video/VideoConnect,music/MusicConnect,podcast/PodcastConnect}.tsx`; bar and bottom banner `F/components/layout/{ConnectBar.tsx,bottomBanner.ts}`) | `BT/{ConnectAudioTest,ConnectTogetherTest,PlaybackHubTest,ConnectDeviceStateTest,LibraryNoticesTest,SyncedValuesTest,PairingAndHlsTest}.kt`, `F/connect/*.test.ts(x)`, `F/features/{video/VideoConnect,libraryRefresh}.test.tsx`, `F/player/{audioConnect,connectSheetState}.test.ts`, `e2e/tests/{library-live,connect-audio,two-devices}.spec.ts` | backend, frontend |
| Movies & TV side (#328) | `B/features/movies/` (add-ons: `AddonClient.kt`; what may play: `SourceRules.kt`; playing through a ticket: `PlayTickets.kt`, the streaming shared with `/proxy` in `B/routes/StreamProxyRoutes.kt`; the free list: `FreeTitles.kt`; the add-ons that come with StaveCast: `BuiltInAddons.kt`, manifests in `backend/src/main/resources/movies/`) | `F/features/movies/` | `BT/features/movies/` | backend |
| Server status, Admin > Status (#330) | `B/features/status/` (`GET /admin/status`; who is playing is noted where media is sent with `Playing`, ffmpeg runs with `Work`) | `F/pages/admin/StatusPage.tsx`, `status.ts` | `BT/features/status/`, `F/pages/admin/status.test.tsx` | backend |
| What the logs may hold (#328) | `B/util/LogSafety.kt`, `B/../resources/logback.xml`, `frontend/nginx.conf` | none | `BT/LogSafetyTest.kt`, `scripts/tests/nginx-routes.test.mjs` | backend, scripts |
| Watch parties (#323) | `B/party/{PartyHub,PartyRoutes,PartyModels}.kt` | `F/party/`, `F/sync/` (shared clock, staying in step), `F/utils/viewerIntent.ts` (the viewer's own play, pause and seek); the watch page's part is `F/party/usePartyPlayer.ts` | `BT/{PartyHubTest,PartyRoutesTest}.kt`, `F/{party,sync}/*.test.ts(x)`, `F/utils/viewerIntent*.test.ts`, `F/features/video/watch/Watch.party.test.tsx`, `e2e/tests/party.spec.ts` | backend, frontend |
| Auth and profiles | `B/routes/AuthRoutes.kt`, `B/database/repositories/UserRepository.kt` | `F/components/auth/`, `F/components/settings/AccountSettings.tsx`, `F/components/layout/ProfileMenu.tsx` | `BT/{AccountSecurityTest,ProfilesApiTest,ProfilesMigrationTest,PasswordPolicyTest,UserRepositoryTest,SecurityTest}.kt` | backend, frontend |
| Storage and app settings | `B/routes/StorageSettingsRoutes.kt` | `F/pages/Settings.tsx`, `F/pages/settings/`, `F/components/settings/`, `F/features/video/popular/` (hidden channels) | `BT/PerProfileFeaturesTest.kt`, `F/features/video/popular/*.test.tsx` | frontend |
| SponsorBlock | none (client-side) | `F/api/sponsorblock.ts`, `F/features/video/watch/{useSponsorBlock.ts,SponsorBlockTrack.tsx}` | `F/api/sponsorblock.test.ts` | frontend |
| Stream proxy | `B/routes/StreamProxyRoutes.kt`, `B/services/YouTubeHosts.kt`, `B/services/youtube/VideoLookup.kt` (its `streamCache`) | media URLs built in `F/api/client.ts` | `BT/StreamProxy*Test.kt`, `BT/YouTubeHostsTest.kt` | backend |

Shared hotspots (grep inside them, never read whole): `F/api/client.ts` (every API call), `F/types/index.ts` (shared types), `F/store/useAppStore.ts` (app state and prefs), `F/App.tsx` (routes), `B/database/tables/Tables.kt` (shared Exposed tables; features own theirs), `B/models/Models.kt` (DTOs), `B/database/DatabaseFactory.kt` (DB setup, migrations), `B/plugins/Routing.kt` (route registration), `B/services/youtube/RequestGate.kt` (pacing and cooldown of every YouTube request).

Maintenance: a PR that adds or moves a feature entry point updates its row here.
