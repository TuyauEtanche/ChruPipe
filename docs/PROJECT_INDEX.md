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
| Videos, watch, comments | `B/features/video/`, `B/services/{StreamInfoCache,StreamExtractionErrorClassifier}.kt`, `B/services/youtube/{VideoLookup,SoundLinkCheck,SupportedServices,YouTubeIds}.kt` | `F/pages/{Watch,Home,Feed,Popular}.tsx`, `F/features/video/watch/` (the watch page's hooks), `F/components/video/`, `F/hooks/` | `BT/{StreamInfoCacheTest,SoundLinkCheckTest,HomeRecommenderTest,PopularTest}.kt`, `backend/src/test/kotlin/com/locostream/services/`, `F/pages/Watch.*.test.tsx` (page harness `F/pages/watchHarness.tsx`) | frontend, backend |
| ⋮ menu on video cards, message bar, hidden videos | `B/features/video/{HiddenVideoRoutes.kt,repository/HiddenVideosRepository.kt}` | `F/videoMenu/`, `F/components/ui/{Snackbar.tsx,snackbarStore.ts}`, `F/utils/share.ts` | `F/videoMenu/*.test.ts`, `F/components/video/VideoCard.menu.test.tsx`, `BT/HiddenVideosTest.kt` | frontend, backend |
| Channels and channel playlists | `B/features/video/VideoRoutes.kt` (`/channel*`, `/youtube/playlist`), `B/services/ChannelBrowse.kt`, `B/services/youtube/ChannelLookup.kt` | `F/pages/{Channel,YoutubePlaylist,Subscriptions}.tsx`, `F/components/video/Channel*.tsx`, `F/hooks/useChannelPaging.ts` | `BT/ChannelBrowseTest.kt` | frontend, backend |
| Search | `B/features/search/` | `F/pages/Search.tsx`, `F/features/music/MusicSearch.tsx`, `F/components/layout/searchSuggest.ts` | `BT/SearchSuggestionsTest.kt` | frontend |
| Music | `B/features/music/` (routes, service, tables, models, `repository/`) | `F/features/music/` (music pages, library, lists, Home parts) | `BT/features/music/MusicTest.kt`, `F/features/music/*.test.ts(x)` | frontend |
| Player (audio engine and player screens) | none | `F/player/` (store `useMusicStore.ts`, engine `player.ts`, progress interface `playbackProgress.ts`, podcast buttons `PlayerButtons.tsx`; computer screens: `desktop/`) | `F/player/**/*.test.ts(x)` | frontend |
| Podcasts (inside Music) | `B/features/podcast/` (InnerTube and feeds: `source/`; directory: `directory/`; repositories: `repository/`) | `F/features/podcast/` (show and episode list: `MusicPodcastShow.tsx`; Music Home's Podcasts: `PodcastHome.tsx`; API: `api.ts`; types: `types.ts`); player cards and skip rules are in `F/player/` | `BT/podcast/` (tests stay here, not under `BT/features/`) | podcast, backend |
| Downloads and offline | `B/features/download/` (address checks: `DownloadSafety.kt`) | `F/offline/` (Dexie `db.ts`, `downloader.ts`), `frontend/public/sw.js`, `F/pages/{Downloads,OnThisPhone,OfflineVideo,OfflineListPage,LocalPlayer}.tsx` | `BT/features/download/`, `BT/FeedAndDownloadsTest.kt`, `F/offline/*.test.ts` | backend, frontend |
| Archive (streamer VODs) | `B/features/archive/` (sync: `sync/ArchiveSyncer.kt`; pairing: `matching/`; HLS: `hls/`) | `F/features/archive/` | `BT/features/archive/`, `BT/PairingAndHlsTest.kt`, `F/features/archive/ArchivePlayer.chain.test.ts` | backend |
| Library, history, playlists, queue | `B/features/library/`, `B/routes/LocalRoutes.kt`, `B/features/video/{QueueRoutes,PlaylistContextRoutes,PlaylistContextStore}.kt`, `B/features/video/repository/QueueRepository.kt` | `F/pages/{Library,History,Watchlist,PlaylistView}.tsx`, `F/playlist/`, `F/components/playlist/`, `F/components/library/` (list shell, rows, headers, shared item helpers), `F/player/queue.ts` | `BT/{LibraryApiTest,QueueAndChaptersTest,PlaylistContextTest}.kt`, `F/playlist/*.test.ts` | backend, frontend |
| Subscriptions and subscription feed | `B/features/subscription/` | `F/pages/{Subscriptions,Feed}.tsx` | `BT/{FeedAndDownloadsTest,MembersOnlyTest,HelpersTest}.kt` | backend, frontend |
| Connect and device pairing | `B/routes/{ConnectRoutes,PairingRoutes}.kt`, `B/services/{PlaybackHub,PairingHub}.kt` | `F/connect/` (store `useConnectStore.ts`) | `BT/{PlaybackHubTest,PairingAndHlsTest}.kt`, `F/connect/*.test.ts` | backend, frontend |
| Auth and profiles | `B/routes/AuthRoutes.kt`, `B/database/repositories/UserRepository.kt` | `F/components/auth/`, `F/components/settings/AccountSettings.tsx`, `F/components/layout/ProfileMenu.tsx` | `BT/{AccountSecurityTest,ProfilesApiTest,ProfilesMigrationTest,PasswordPolicyTest,UserRepositoryTest,SecurityTest}.kt` | backend, frontend |
| Storage and app settings | `B/routes/StorageSettingsRoutes.kt` | `F/pages/Settings.tsx`, `F/pages/settings/`, `F/components/settings/`, `F/popular/` | `BT/PerProfileFeaturesTest.kt`, `F/popular/*.test.ts(x)` | frontend |
| SponsorBlock | none (client-side) | `F/api/sponsorblock.ts`, `F/hooks/useSponsorBlock.ts`, `F/components/video/SponsorBlockTrack.tsx` | `F/api/sponsorblock.test.ts` | frontend |
| Stream proxy | `B/routes/StreamProxyRoutes.kt`, `B/services/YouTubeHosts.kt`, `B/services/youtube/VideoLookup.kt` (its `streamCache`) | media URLs built in `F/api/client.ts` | `BT/StreamProxy*Test.kt`, `BT/YouTubeHostsTest.kt` | backend |

Shared hotspots (grep inside them, never read whole): `F/api/client.ts` (every API call), `F/types/index.ts` (shared types), `F/store/useAppStore.ts` (app state and prefs), `F/App.tsx` (routes), `B/database/tables/Tables.kt` (shared Exposed tables; features own theirs), `B/models/Models.kt` (DTOs), `B/database/DatabaseFactory.kt` (DB setup, migrations), `B/plugins/Routing.kt` (route registration), `B/services/youtube/RequestGate.kt` (pacing and cooldown of every YouTube request).

Maintenance: a PR that adds or moves a feature entry point updates its row here.
