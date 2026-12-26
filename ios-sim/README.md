# iPhone simulator trial (#234)

Does Safari in Apple's iPhone simulator catch two bugs found on a real iPhone?

- Field zoom (#277): tap a text field; does the page zoom in?
- Next video stays paused (#241): does the next video start by itself?

Each runs on the app before and after its fix. The app is a temporary copy: the built
frontend served by `server.mjs` with fixed answers and short Big Buck Bunny / Sintel
clips (CC BY, Blender Foundation, blender.org), made by `media.sh`. No Dev server, no accounts.

Run by `.github/workflows/ios-simulator.yml` (GitHub's free macOS runner), by hand or on the trial branch.
