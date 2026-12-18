# ChruPipe: current status

Updated 2026-12-15 (Inbox 4: `test` deleted). Current state only; history is in `docs/archive/` (read only when asked).

## Branches and deployment
- `main` = Dev. A webhook and a 5-minute timer deploy it. (The `test` branch is deleted. `main` and `stable` block force pushes and deletion.)
- `stable` = `1cb5e80` (v2.24.0), production: what production runs.
- Flow: `feature/*` -> `main` (Dev, never force-push) -> `stable` (production).
- Local-only, never push: `backup/checkpoint-unsanitized`.

## On main, not yet released to production
- Podcast backend (M5.1a catalog, M5.1b subscriptions and episode sync) and the application-wide YouTube gate. Since G1 the gate is interactive-first: interactive requests have no fixed gap (up to 4 in flight, token bucket burst 10 at 5/s) and never wait for background work; background is 1 in flight with a 1 s gap and starts only when no interactive request is waiting. The 429 cooldown is unchanged.
- S1 download hardening (address check on client-supplied URLs).
- Frontend M1-M4a (playback foundation, videos and music gap-fill; podcast UI not started) and search suggestions.
- T1 tooling: `CLAUDE.md`, `.claude/`, `scripts/` (check, repo-state, review-bundle, git-guard).
- CI and updater fixes (screenshots step timeouts, autoupdate stale check).

## Known issues
- Music start takes 5-15 s, also on production. Investigation next (P1).
- iPhone downloads only progress while the app is open (iOS limitation; UX fix queued).
- YouTube "trending" kiosk name fails (5 of 6 kiosks still work).
- Two workflows finishing close together can delay a Dev deploy by 5 minutes.
- `FeedAndDownloadsTest` "phones get an MP4 without subtitles..." fails on Windows only (known, do not fix). `LibraryApiTest` "watching again moves a video to the top" is intermittent.
- Unverified anywhere: real iPhone/Safari/PWA behaviour, live YouTube end to end for podcasts, and the effect of G1 on a real device.

## Queue
1. P1: music start time.
2. Download pause UX (iPhone).
3. Updater re-check.
4. Release `main` -> `stable` (needs the owner).
5. Real-device checkpoint V1 after the podcast UI (M5.2a).
M5.1c (podcast user state) is **owner-approved and implemented** on `feature/podcast-user-state` (owner authorization: GitHub issue #8): see `docs/PODCAST_USER_STATE.md`. Accepted, documented limitations: no live-device or live-server verification; the original D9 v4 design text is still unrecovered (O3); the crash window before an acknowledgement is persisted remains. M5.2 and production deployment are not authorized by the M5.1 approval.

## Open owner decisions (plan section 16; O1, O2 and O9 are resolved)
| Id | Decision | Blocks |
|---|---|---|
| O3 | Full v4 reset-design text is still not in the repo; M5.1c was built on the binding summary and the interpretation recorded in `docs/PODCAST_USER_STATE.md`. Provide the text to check it. | review of M5.1c |
| O4 | Allow episode lists for flagged shows without following (read-only preview, triggers a fetch) or keep follow-only | M5.2a show page |
| O5 | Implemented as additive `first_seen_at` (first seen by this server, not a publication date; null for older rows); confirm for the M5.2b "New episodes" rule | M5.2b |
| O6 | YouTube-only staging (Y1 now, Y2 later) and the legacy policy in section 7.2 (archive) | Y1 |
| O7 | Connect for music/podcasts: in or out (default out; podcast resume via server progress) | none now |
| O8 | Tauri: declare unsupported in docs (recommended) or fund a real desktop target | M7 |
