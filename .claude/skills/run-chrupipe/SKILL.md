---
name: run-chrupipe
description: Run, start, screenshot and drive the ChruPipe frontend (React/Vite) in a headless Linux container with headless Chromium and a mocked API. Use to see a UI change working, take screenshots, or run the browser smoke tests.
---

Paths are relative to the repo root. ChruPipe is a Kotlin/Ktor backend plus a React/Vite frontend. In a cloud container only the **frontend** is runnable (see Gotchas), so it is driven in Chromium with the API mocked via `page.route`. Driver: `.claude/skills/run-chrupipe/driver.mjs`.

## Prerequisites
Node 22 and pnpm on PATH, Playwright Chromium at `/opt/pw-browsers/chromium` and `playwright-core` at `/opt/node-tools/node_modules/` (all preinstalled here). Nothing to apt-get.

## Setup
```bash
cd frontend && pnpm install --frozen-lockfile
```

## Run (agent path)
```bash
cd frontend && (nohup pnpm vite --port 5199 > /tmp/vite.log 2>&1 &) ; sleep 6; cd ..
node .claude/skills/run-chrupipe/driver.mjs /tmp/shots / '/search?q=cats' /music
PHONE=1 node .claude/skills/run-chrupipe/driver.mjs /tmp/shots /
```
Each route is loaded, screenshotted to `<outDir>/<route>.png` (`.phone.png` with `PHONE=1`), and the card count and page errors are printed. Read the PNGs with the Read tool. Extend the `answers` map in `driver.mjs` to mock more endpoints; unknown endpoints return `[]`.

Existing browser smoke tests (mocked API, only Vite needed) run with the same Chromium:
```bash
EDGE=/opt/pw-browsers/chromium PLAYWRIGHT_CORE=/opt/node-tools/node_modules/playwright-core node frontend/smoke/m3.mjs
```
(`m4a.mjs` is the same shape. `m2a/m2b` need `smoke/server.mjs` on :8080 and were not run here.)

Stop Vite when done: `pkill -f "vite --port 5199"` (only the one you started).

## Test
```bash
cd frontend && pnpm vitest run   # 66 files, 679 tests, ~9 s
```

## Gotchas
- **Backend cannot be built in the cloud container.** `backend/build.gradle.kts` pins `jvmToolchain(22)` but only JDK 21/25 exist and the Adoptium download host is blocked; the NewPipeExtractor dependency comes from `jitpack.io`, which the proxy also blocks (403). Not worked around; allow `jitpack.io` and install JDK 22 in the environment to run it. Run the backend on the owner's PC/server instead (`.\gradlew.bat test`).
- The smoke harness defaults to Windows Edge, so pass `EDGE=` and `PLAYWRIGHT_CORE=` as above. `driver.mjs` has Linux defaults and adds `--no-sandbox`.
- Intercept only `/api/` paths: Vite also serves `/src/api/*.ts`, which a `**/api/**` route glob matches too; `driver.mjs` passes those through.
- Thumbnails are empty in the mock, so cards show grey placeholders. That is expected.
- Chromium logs a blocked `redirector.gvt1.com` request to the proxy; harmless.

## Troubleshooting
- `Cannot find a Java installation ... languageVersion=22` from Gradle: see the backend gotcha.
- `Could not GET 'https://jitpack.io/...' 403`: same, network policy.
