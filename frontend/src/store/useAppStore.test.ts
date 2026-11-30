import { beforeEach, describe, expect, it } from 'vitest'
import { useAppStore } from './useAppStore'

const initial = useAppStore.getState()
beforeEach(() => useAppStore.setState(initial, true))

describe('default preferences', () => {
  it('hide Shorts and skip sponsors, self-promotion and reminders', () => {
    const s = useAppStore.getState()
    expect(s.hideShorts).toBe(true)
    expect(s.sponsorBlockEnabled).toBe(true)
    expect(s.sponsorBlockCategories).toEqual(['sponsor', 'selfpromo', 'interaction'])
    expect(s.subtitlesEnabled).toBe(false)
  })
})

describe('preferred quality', () => {
  it('is trimmed, and "auto" or blank means automatic', () => {
    const { setPreferredQuality } = useAppStore.getState()
    setPreferredQuality(' 1080p ')
    expect(useAppStore.getState().preferredQuality).toBe('1080p')
    setPreferredQuality('AUTO')
    expect(useAppStore.getState().preferredQuality).toBe('auto')
    setPreferredQuality('   ')
    expect(useAppStore.getState().preferredQuality).toBe('auto')
  })
})

describe('recent searches', () => {
  it('puts the newest first without repeats and keeps 10', () => {
    const { addRecentSearch } = useAppStore.getState()
    for (let i = 1; i <= 12; i++) addRecentSearch(`q${i}`)
    addRecentSearch('q5')
    const list = useAppStore.getState().recentSearches
    expect(list).toHaveLength(10)
    expect(list[0]).toBe('q5')
    expect(list.filter(q => q === 'q5')).toHaveLength(1)
    expect(list).not.toContain('q1')
  })

  it('ignores blank searches and trims spaces', () => {
    const { addRecentSearch } = useAppStore.getState()
    addRecentSearch('   ')
    addRecentSearch('  cats ')
    addRecentSearch('cats')
    expect(useAppStore.getState().recentSearches).toEqual(['cats'])
  })

  it('can remove one or all', () => {
    const s = useAppStore.getState()
    s.addRecentSearch('a'); s.addRecentSearch('b')
    useAppStore.getState().removeRecentSearch('a')
    expect(useAppStore.getState().recentSearches).toEqual(['b'])
    useAppStore.getState().clearRecentSearches()
    expect(useAppStore.getState().recentSearches).toEqual([])
  })
})

describe('theme', () => {
  it('toggles between dark and light', () => {
    useAppStore.getState().toggleTheme()
    expect(useAppStore.getState().theme).toBe('light')
    useAppStore.getState().toggleTheme()
    expect(useAppStore.getState().theme).toBe('dark')
  })
})
