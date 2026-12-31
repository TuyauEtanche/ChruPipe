---
paths:
  - "frontend/**"
---
# Frontend rules (React, Vite, TypeScript, zustand, vitest)
- Commands, in `frontend/`: `NODE_OPTIONS=--no-experimental-webstorage pnpm test`, `pnpm vitest run <file>`, `pnpm tsc --noEmit`, `pnpm build`. Do not run `pnpm lint` (ESLint is not installed).
- One audio engine: `player/player.ts`, independent of page lifecycles. Video keeps its own player (`Watch.tsx`). Do not merge them or add a second engine (D4).
- Keep the Videos/Music mode switch, the Music tab bar and the desktop three-panel Music layout. Do not add a generic bottom nav (D2).
- Podcasts belong inside Music (D3). Podcasts stream; music keeps whole-song blob download and prefetch (D5).
- Never store stream URLs (D11).
- Reuse existing modules (`features/music/*` including `CollectionGrid`, `features/video/*`, `player/*`, `components/library/*` including `ListHeader`, `components/layout/*` including `BackButton`) before adding new ones. New packages follow decision 0016: a test or build tool needs an Opus review; a package that ships in the app or runs on the server needs the owner's OK. No speculative abstraction. No file moves, except a vertical-slice step the owner has approved on #108: move only that slice's files, change no behaviour in the same PR, and update the code map.
- Code under `features/<name>/` belongs to that feature. Other features use it only through what it deliberately exposes; shared code stays outside `features/`.
- New behaviour has a test that fails without it. Run focused tests after each change and the full suite plus `tsc` at milestone end.
- Deferred, do not implement without a new decision: queue reorder/clear, hover video previews, related artists, singles/EP classification, offline podcasts, native iOS, playlist drag-and-drop, Home topic chips.
- Real iPhone/Safari/PWA behaviour is unverified. Claim device or live-YouTube results only with a recorded run.
