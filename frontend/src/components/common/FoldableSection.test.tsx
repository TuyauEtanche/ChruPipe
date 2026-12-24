import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import FoldableSection from './FoldableSection'

const html = () => renderToStaticMarkup(
  <FoldableSection id="songs" label="Songs" isHeading heading="Songs · 2" actions={<button>Shuffle</button>}>
    <p>first song</p>
  </FoldableSection>,
)

const stored = (value: string | null) =>
  vi.stubGlobal('localStorage', { getItem: (key: string) => (key === 'chrupipe.section.songs' ? value : null) })

describe('FoldableSection', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  it('starts folded, with its heading and buttons still there', () => {
    stored(null)
    const out = html()
    expect(out).toContain('Songs · 2')
    expect(out).toContain('Shuffle')
    expect(out).toContain('aria-expanded="false"')
    expect(out).not.toContain('first song')
  })

  it('puts the heading around the button', () => {
    stored(null)
    expect(html()).toMatch(/<h2[^>]*><button[^>]*aria-expanded/)
  })

  it('opens again if it was left open', () => {
    stored('open')
    const out = html()
    expect(out).toContain('aria-expanded="true"')
    expect(out).toContain('first song')
  })

  it('stays folded when storage is blocked', () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('blocked') } })
    expect(html()).not.toContain('first song')
  })
})
