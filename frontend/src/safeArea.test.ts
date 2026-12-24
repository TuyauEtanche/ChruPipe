import html from '../index.html?raw'
import { describe, expect, it } from 'vitest'

describe('iPhone safe areas', () => {
  // Without viewport-fit=cover, iOS reports every env(safe-area-inset-*) as 0,
  // so the padding the Music bars already use would do nothing.
  it('the page covers the whole screen so env(safe-area-inset-*) has values', () => {
    expect(html).toMatch(/name="viewport"[^>]*viewport-fit=cover/)
  })

  it('the installed app keeps an opaque status bar above the page', () => {
    expect(html).toMatch(/apple-mobile-web-app-status-bar-style" content="black"/)
  })
})
