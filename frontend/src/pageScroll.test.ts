/// <reference types="vite/client" />
/**
 * iPhone: the page itself must never scroll or bounce; only the areas inside
 * the app do. These guard the CSS that makes that so (the real check in
 * Safari's engine is in screenshots/shots.spec.ts).
 */
import { describe, it, expect } from 'vitest'
import css from './index.css?raw'

const sources = import.meta.glob<string>('./**/*.tsx', { query: '?raw', import: 'default', eager: true })

describe('page scroll on iPhone', () => {
  it('stops the page itself from bouncing', () => {
    expect(css).toMatch(/html,\s*body\s*{[^}]*overscroll-behavior:\s*none/)
  })

  it('sizes the app to the visible screen, with a fallback', () => {
    expect(css).toMatch(/\.h-app\s*{\s*height:\s*100vh;\s*height:\s*100dvh;/)
    expect(css).toMatch(/\.min-h-app\s*{\s*min-height:\s*100vh;\s*min-height:\s*100dvh;/)
    expect(sources['./App.tsx']).toMatch(/className="[^"]*\bh-app\b/)
  })

  it('never uses 100vh screen heights, which are taller than the screen on iPhone', () => {
    expect(Object.keys(sources).length).toBeGreaterThan(20)
    const offenders = Object.entries(sources)
      .filter(([, code]) => /\b(min-)?h-screen\b/.test(code))
      .map(([file]) => file)
    expect(offenders).toEqual([])
  })

  it("keeps every vertical scroll area's bounce to itself", () => {
    const missing = Object.entries(sources).flatMap(([file, code]) =>
      (code.match(/className=(?:"[^"]*"|'[^']*'|`[^`]*`|\{[^}]*\})/g) ?? [])
        .filter(c => /\boverflow-y-auto\b/.test(c) && !/\boverscroll-y-contain\b/.test(c))
        .map(c => `${file}: ${c}`))
    expect(missing).toEqual([])
  })
})
