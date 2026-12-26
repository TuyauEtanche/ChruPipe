# Tests against Dev

Phone-sized browser tests that run on the server after each Dev update (issue #234). The server needs Docker only: no Node, no desktop.

## Running

Once, on the server, in the Dev checkout: `./deploy/run-e2e.sh --setup`. It asks for a normal (not admin) profile and its temporary password, then sets a random one. **Every run erases that profile's history, queue, Watch later, subscriptions, hidden videos, liked songs, saved albums, podcast progress, followed shows and downloads**, so use a profile made for this.

- Keep that profile closed on your own devices: every test waits until no other device is connected, and fails if one stays.
- `./deploy/run-e2e.sh --now`: the short run now; `--now --full`: all tests now.
- `./deploy/run-e2e.sh`: the timer's tick. The short run if Dev was updated since the last tested commit; else, once a night between 03:00 and 06:00 (server time), the full run.
- `sudo ./deploy/install-e2e.sh`: check every 5 minutes (`--uninstall` removes it).
- From another checkout: `CHRUPIPE_E2E_DEV_DIR=/path/to/dev/checkout ./deploy/run-e2e.sh --now`. It tests with that checkout's tests, so the automatic run still happens afterwards.

Results: `~/.local/state/chrupipe-e2e/<time>-<commit>/` (`result.json`, `summary.txt`, screenshots of failures, logs). The newest 10 are kept. Each result and its failure screenshots are also posted to Dev, where an admin reads them under Settings > About > Tests; from another checkout only with `--upload`. A test is `passed`, `passed on retry`, `failed`, `not checked` (Dev answered that YouTube refused or timed out) or `known failure` (an open issue breaks one marked assertion; never counted as passed).

To mark such an assertion, wrap it in `knownFailure(testInfo, issue, ...)` (`lib/fixtures.ts`) and end the test if it returns false. The PR that fixes the issue removes the mark and needs a run against Dev, because what follows has not run until then.

## Adding a test

The short run stays under 7 minutes and the full run under 25. Tag a test `{ tag: '@full' }` to leave it to the nightly run.

Page checks go in `tests/pages.spec.ts` (WebKit, no playback). Anything that plays goes in another `tests/*.spec.ts` (Chromium). Find things by role and visible name. Prove playing with `expectPlaying`, not with a button's state. Fixed ids live in `content.ts`; keep a run to 4 videos outside the music queue. Check types with `npm ci && npm run typecheck`.

Put repeated actions in `lib/app.ts`. Wherever something should be heard, use `expectSound`: moving time does not prove sound.

A PR that fixes a visible bug or adds a visible feature adds or extends a test here, or says why this suite can't show it. A regression the owner reports gets a test for that exact case.

## What these tests can't show

How the lock screen looks (the tests only call its buttons' handlers), real rotation, iPhone fullscreen, picture in picture, background sound, the installed Home Screen app, autoplay blocking. Saving and playing with no connection is tested in Chromium only: the installed iPhone app, iOS removing saved files and downloading while the phone is locked stay untested. A pass here is not a pass on iPhone.
