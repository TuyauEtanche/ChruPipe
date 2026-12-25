# Browser smoke tests for the audio engine (manual, not part of `pnpm test`)

Drive the real app in a real browser against a local fixture server that
emulates the backend's `/stream/:id` and `/proxy` endpoints (Range support,
dropped connections, throttling, offline). Needs no new dependency in
`package.json`:

1. `node smoke/server.mjs <fixtureDir>` generates the WAV fixtures (a 2 hour
   one is 57.6 MB) and listens on :8080 (where Vite's dev proxy points).
2. `pnpm vite --port 5199` in `frontend/`.
3. `PLAYWRIGHT_CORE=<path to playwright-core> EDGE=<msedge.exe> node smoke/m2a.mjs`
   and `... smoke/m2b.mjs` (Chromium-based; Safari/iOS is NOT covered).

The real backend `/api/proxy` refuses loopback addresses (SSRF guard), so
its Range behaviour is covered by `StreamProxyRangeTest.kt` instead.

`m3.mjs` (M3: search suggestions, Home Last 24 hours / Last 7 days chips, skeletons) mocks
the whole API with `page.route`, so only the Vite dev server is needed:
`PLAYWRIGHT_CORE=<path> node smoke/m3.mjs` (desktop 1280x800 and phone 390x844).

`m4a.mjs` (M4a: find/sort inside one music playlist, reorder disabled while filtered, remove/move/rename/delete regression, queue / mini-player / Now Playing after playing from a sorted list) is also fully mocked: `PLAYWRIGHT_CORE=<path> node smoke/m4a.mjs`.

`home.mjs` (Home keeps its place: feed refresh, reload, back from a video, a failing page, profile switch; issue #125) is also fully mocked: `EDGE=<browser> PLAYWRIGHT_CORE=<path> node smoke/home.mjs`.

`autoplay.mjs` ("Up next" after several videos in a row, in the page and in fullscreen) is also fully mocked: `PLAYWRIGHT_CORE=<path> node smoke/autoplay.mjs`.
