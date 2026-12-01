import { describe, expect, it } from 'vitest'

// Every page and component, as text
const sources = import.meta.glob(['../**/*.{ts,tsx}', '!../**/*.test.{ts,tsx}'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>

/** Text in quotes or between tags, without comments (they may say "phone") */
function shownText(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1')
}

describe('downloads say "device", since they work on computers too', () => {
  it('never says "On this phone", "Save to phone" or "Remove from phone" on screen', () => {
    const found = Object.entries(sources).flatMap(([file, source]) =>
      [...shownText(source).matchAll(/On this phone|on this phone|(Download|Save) to phone|(Remove|remove .*) from (the )?phone/g)]
        .map(m => `${file}: ${m[0]}`))
    expect(Object.keys(sources).length).toBeGreaterThan(20)
    expect(found).toEqual([])
  })
})
