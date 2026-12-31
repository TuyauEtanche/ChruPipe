import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import BottomSheet, { shouldDismiss } from './BottomSheet'

describe('shouldDismiss (the handle drag)', () => {
  it('closes when pushed far enough', () => {
    expect(shouldDismiss(130, 0, 600)).toBe(true)
    expect(shouldDismiss(110, 0, 600)).toBe(false)
  })
  it('a third of a short sheet is enough', () => {
    expect(shouldDismiss(80, 0, 210)).toBe(true)
    expect(shouldDismiss(60, 0, 210)).toBe(false)
  })
  it('a quick flick closes, a tiny or upward one does not', () => {
    expect(shouldDismiss(40, 0.9, 600)).toBe(true)
    expect(shouldDismiss(10, 0.9, 600)).toBe(false)
    expect(shouldDismiss(-40, 0.9, 600)).toBe(false)
  })
})

describe('BottomSheet', () => {
  it('is a named modal dialog with a phone handle, animating in', () => {
    const h = renderToStaticMarkup(
      <BottomSheet onClose={() => {}} label="Settings" zClass="z-[120]" className="rounded-t-3xl">{() => <p>Body</p>}</BottomSheet>)
    expect(h).toMatch(/role="dialog"[^>]*aria-modal="true"[^>]*aria-label="Settings"/)
    expect(h).toContain('data-testid="sheet-handle"')
    expect(h).toContain('sheet-panel')
    expect(h).toContain('sheet-backdrop')
    expect(h).toContain('<p>Body</p>')
  })
})
