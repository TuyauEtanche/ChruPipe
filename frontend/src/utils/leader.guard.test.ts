import { describe, expect, it } from 'vitest'

/**
 * The browser has one play or pause state for the whole page (#279), so only utils/leader.ts starts, stops and
 * mutes players. A new call elsewhere brings the mixed-up lock screen buttons back.
 */
const sources = import.meta.glob('../**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true }) as Record<string, string>
const PLAYS = /\.play\(\)|\.pause\(\)|playbackState\b/
const MUTES = /\.muted\s*=(?!=)/
/** Players that stay out of it: the episode's muted picture and the dev test page */
const OUTSIDE = new Set(['utils/leader.ts', 'player/EpisodeVideo.tsx', 'features/devTests/LockSoundTest.tsx'])
/** Where the viewer's own mute is set */
const VIEWER_MUTE = new Set(['features/video/watch/PlayerControls.tsx', 'connect/TapForSound.tsx', 'connect/usePlayerBridge.ts', 'connect/playOrMute.ts'])

describe('players are driven from one place', () => {
  it('has no play(), pause(), page state or mute outside utils/leader.ts', () => {
    const files = Object.entries(sources)
      .map(([path, text]) => [path.startsWith('../') ? path.slice(3) : `utils/${path.slice(2)}`, text])
      .filter(([name]) => !/\.test\.|Harness/.test(name))
    expect(files.length).toBeGreaterThan(100)
    const found = files.flatMap(([name, text]) => {
      if (OUTSIDE.has(name)) return []
      return text.split('\n').flatMap((line, i) => {
        const code = line.replace(/^\s*(\/\/|\*|\/\*).*/, '').replace(/\s\/\/.*/, '')
        const bad = PLAYS.test(code) || (MUTES.test(code) && !VIEWER_MUTE.has(name))
        return bad ? [`${name}:${i + 1} ${line.trim()}`] : []
      })
    })
    expect(found).toEqual([])
  })
})
