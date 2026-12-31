import html from '../index.html?raw'
import styles from './index.css?raw'
import postcss, { AtRule, Rule } from 'postcss'
import { describe, expect, it } from 'vitest'

// iPhone zooms in on a focused field whose text is under 16px (#277). jsdom lays nothing out,
// so this reads the stylesheet; e2e/tests/fields.spec.ts measures the real fields.
describe('text fields on touch screens', () => {
  const css = postcss.parse(styles)

  it('every input, select and text area has at least 16px text, over any class', () => {
    const sized = new Set<string>()
    css.walkAtRules('media', (media: AtRule) => {
      if (media.params !== '(pointer: coarse)') return
      media.walkRules((rule: Rule) => rule.walkDecls('font-size', size => {
        if (size.important && size.value.endsWith('px') && parseFloat(size.value) >= 16) rule.selectors.forEach(s => sized.add(s))
      }))
    })
    expect([...sized]).toEqual(expect.arrayContaining(['input', 'select', 'textarea']))
  })

  // It would also zoom for a later, smaller !important size; and turning zoom off is not the fix
  it('nothing overrides it, and pinch zoom stays on', () => {
    const small: string[] = []
    css.walkDecls('font-size', size => {
      if (size.important && size.value !== '16px') small.push(size.toString())
    })
    expect(small).toEqual([])
    expect(html).not.toMatch(/user-scalable|maximum-scale/)
  })
})
