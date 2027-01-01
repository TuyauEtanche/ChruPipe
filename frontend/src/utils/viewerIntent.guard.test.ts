import { describe, expect, it } from 'vitest'

/**
 * A watch party passes on the viewer's own play, pause and seek (utils/viewerIntent.ts). In the player files,
 * every other direct call has to be one of the app's or the phone's own, listed here.
 */
const sources = import.meta.glob<string>([
  '../features/video/watch/PlayerControls.tsx', '../features/video/watch/SponsorBlockTrack.tsx',
  '../features/video/watch/Watch.tsx', '../player/lockScreen.ts', '../connect/usePlayerBridge.ts',
], { query: '?raw', import: 'default', eager: true })

const DIRECT = /\b(startPlaying|stopPlaying)\(|\.currentTime\s*=(?!=)/

const ALLOWED: Record<string, string[]> = {
  // Where a video is put once it has loaded, by History or by another device
  'Watch.tsx': [
    'if (leader && leader.readyState >= HTMLMediaElement.HAVE_METADATA) leader.currentTime = position',
    'video.currentTime = Number.isFinite(video.duration)',
  ],
  // A video loaded or handed over from another device, and a pause because something else started
  'usePlayerBridge.ts': [
    'startPlaying(element).catch((error: unknown) => {',
    'startPlaying(element)',
    'element.currentTime = target',
    'if (command.play === false) stopPlaying(element, { meant: true })',
    'if (command.by) stopPlaying(element, { meant: true })',
    'if (pendingLoad.position != null) element.currentTime = pendingLoad.position',
    '} else stopPlaying(element, { meant: true })',
  ],
}

describe("the viewer's play, pause and seek", () => {
  it('go through viewerIntent', () => {
    expect(Object.keys(sources)).toHaveLength(5)
    const found = Object.fromEntries(Object.entries(sources).map(([path, text]) => [
      path.split('/').pop()!,
      text.split('\n').map(line => line.trim()).filter(line => !/^(\/\/|\*|\/\*)/.test(line) && DIRECT.test(line)),
    ]).filter(([, lines]) => lines.length > 0))
    expect(found).toEqual(ALLOWED)
  })
})
