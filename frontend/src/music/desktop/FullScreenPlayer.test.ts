import { describe, expect, it } from 'vitest'
import source from './FullScreenPlayer.tsx?raw'
import app from '../../App.tsx?raw'

// Full screen must hide the whole page (top bar, Library, side panel) behind
// a solid background; only the player bar stays on top of it.
describe('desktop full-screen player', () => {
  it('covers the whole window with a solid background', () => {
    expect(source).toMatch(/className="fixed inset-0 z-\[60\][^"]*bg-neutral-950/)
    expect(source).not.toMatch(/absolute inset-0/)
  })

  it('keeps the player bar above it', () => {
    expect(app).toMatch(/relative z-\[70\][^"]*"><PlayerBar \/>/)
  })
})
