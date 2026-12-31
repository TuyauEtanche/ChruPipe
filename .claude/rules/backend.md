---
paths:
  - "backend/**"
---
# Backend rules (Kotlin, Ktor, Gradle, SQLite via Exposed)
- JDK 22. Run `.\gradlew.bat test`; focused: `--tests "<fqcn or pattern>"`.
- Code under `features/<name>/` belongs to that feature. Other features use it only through what it deliberately exposes; shared code stays outside `features/`.
- Database changes are additive only: new tables or columns, applied by `SchemaUtils.createMissingTablesAndColumns`. Never drop or rewrite existing data.
- Never persist stream URLs for new features: they are signed, IP-bound and expire (D11).
- YouTube-only (D1): YouTube, YouTube Music and YouTube podcasts remain. SoundCloud, PeerTube, Bandcamp, media.ccc.de and Odysee are discontinued, but legacy records are kept, never deleted.
- All YouTube extraction goes through the application-wide gate. Refusals are typed (`YouTubeGateRefusal`: `YouTubeCooldownException`, `YouTubeGateBusyException`, found with `Throwable.gateRefusal()`). Never detect a cooldown by searching messages for "429".
- Every authenticated route is scoped to the profile's `user_id`. Deleting a profile must remove its dependent rows.
- Client-supplied URLs are never fetched without an address check (SSRF).
- New behaviour needs a test that fails without it. New packages follow decision 0016: a test or build tool needs an Opus review; a package that ships in the app or runs on the server needs the owner's OK.
- Do not fix the known failures: `FeedAndDownloadsTest` (Windows path) and the intermittent `LibraryApiTest` ordering.
