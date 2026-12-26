import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { chipClass } from './chip'
import HomeChips from '../../features/video/home/HomeChips'
import { FilterChips } from '../library/LibraryParts'

describe('filter chips', () => {
  const picked = 'bg-primary text-surface'

  it('mark the picked one with the text colour, 44 px on phones', () => {
    expect(chipClass(true)).toContain(picked)
    expect(chipClass(true)).not.toContain('bg-red')
    expect(chipClass(false)).toContain('bg-neutral-800 text-neutral-200')
    expect(chipClass(false)).toContain('min-h-11')
  })

  it('look the same on Videos and in a library', () => {
    const home = renderToStaticMarkup(<MemoryRouter><HomeChips selected="all" onPick={() => {}} /></MemoryRouter>)
    const library = renderToStaticMarkup(
      <FilterChips options={[{ id: 'a', label: 'A' }]} value="a" onChange={() => {}} />)
    expect(home).toContain(picked)
    expect(library).toContain(picked)
    // The X that shows everything again is as big as the chips
    expect(library).toMatch(/min-h-11 min-w-11[^>]*aria-label="Show everything"|aria-label="Show everything"[^>]*min-h-11 min-w-11/)
  })
})
