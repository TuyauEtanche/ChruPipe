---
paths:
  - "frontend/**"
---
# Frontend rules (React, Vite, TypeScript, zustand, vitest)
- Commands, in `frontend/`: `NODE_OPTIONS=--no-experimental-webstorage pnpm test`, `pnpm vitest run <file>`, `pnpm tsc --noEmit`, `pnpm build`. Do not run `pnpm lint` (ESLint is not installed).
- One audio engine: `music/player.ts`, independent of page lifecycles. Video keeps its own player (`Watch.tsx`). Do not merge them or add a second engine (D4).
- Keep the Videos/Music mode switch, the Music tab bar and the desktop three-panel Music layout. Do not add a generic bottom nav (D2).
- Podcasts belong inside Music (D3). Podcasts stream; music keeps whole-song blob download and prefetch (D5).
- Never store stream URLs (D11).
- Reuse existing modules (`music/*`, `CollectionGrid`, `ListHeader`) before adding new ones. No new dependency, no file moves, no speculative abstraction. Exception: a dependency or file move that an approved milestone plan or an explicit owner decision requires; cite that authorization. Never for speculative abstraction.
- New behaviour has a test that fails without it. Run focused tests after each change and `node scripts/check.mjs --full` at milestone end (it already runs the TypeScript suite; no separate `pnpm tsc --noEmit`).
- Deferred, do not implement without a new decision: queue reorder/clear, hover video previews, related artists, singles/EP classification, offline podcasts, native iOS, playlist drag-and-drop, Home topic chips.
- Real iPhone/Safari/PWA behaviour is unverified. Claim device or live-YouTube results only with a recorded run.
