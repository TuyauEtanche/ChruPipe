# The browser's own Play/Pause state (#279)

WebKitGTK shares its WebKit core with the iPhone and publishes what it would show on a lock screen over D-Bus
(MPRIS). This plays the built app in a WebKit window against a made-up backend and reads that state every 100 ms.

    (cd frontend && pnpm build)
    node scripts/now-playing/run.mjs                 # every scenario; about 5 minutes
    node scripts/now-playing/run.mjs songs swap      # some
    node scripts/now-playing/run.mjs --dist <dir>    # another build

A step FAILS when the page or the engine says "not playing" for more than 0.5 s while sound moves, or "playing" for
more than 0.5 s while nothing does. NOT RUN (exit 2) means something below is missing. Traces: `logs/now-playing/`.

Needs Linux (Ubuntu 24.04): `apt install libwebkit2gtk-4.1-0 gir1.2-webkit2-4.1 dbus xvfb python3-gi
gstreamer1.0-plugins-base gstreamer1.0-plugins-good gstreamer1.0-libav ffmpeg`.
WebDriver and Playwright windows are private and publish nothing, so this can't be an `e2e/` test.

- `record.js` records every play, pause and load, and imitates a lock. Whether the phone's own pause makes a later
  `pause()` do nothing is not known, so scenarios with a lock run both ways (`-nohold`).
- `scenarios/*.json`: steps of JavaScript run as taps, with `expect: "sound"` where sound has to move.
- Not covered: the Archive, downloaded and offline pages (native controls). It is not an iPhone: it has no lock
  screen, so the guided checks under Settings > About > Tests still decide.
