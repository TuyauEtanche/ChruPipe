import { beforeEach, describe, expect, it } from 'vitest'
import { modeForPath, openingRedirect, savedModeState, switchTarget, useModeStore } from './appMode'
import { SIDES } from './sides'

const initial = useModeStore.getState()
beforeEach(() => useModeStore.setState(initial, true))

describe('modeForPath', () => {
  it('puts /music pages in Music and the rest in Videos', () => {
    expect(modeForPath('/music')).toBe('music')
    expect(modeForPath('/music/artist/UC123')).toBe('music')
    expect(modeForPath('/')).toBe('videos')
    expect(modeForPath('/watch/abc')).toBe('videos')
    expect(modeForPath('/musical')).toBe('videos')
  })

  it('puts /archive pages in Archive', () => {
    expect(modeForPath('/archive')).toBe('archive')
    expect(modeForPath('/archive/wubby')).toBe('archive')
    expect(modeForPath('/archive/wubby/dec_2026/14_no-title_1797241213_000.mp4')).toBe('archive')
    expect(modeForPath('/archived')).toBe('videos')
  })

  it('leaves shared pages to the current mode', () => {
    expect(modeForPath('/offline')).toBeNull()
    expect(modeForPath('/offline/video/abc')).toBeNull()
    expect(modeForPath('/settings')).toBeNull()
  })
})

describe('mode store (archive)', () => {
  it('follows archive pages and remembers the last one', () => {
    const { visit } = useModeStore.getState()
    visit('/archive/wubby')
    expect(useModeStore.getState().mode).toBe('archive')
    visit('/feed')
    expect(switchTarget(useModeStore.getState(), 'archive')).toBe('/archive/wubby')
    expect(switchTarget(useModeStore.getState(), 'videos')).toBe('/feed')
  })

  it('reopens on the Archive home when it was the last mode', () => {
    expect(openingRedirect('archive', '/')).toBe('/archive')
    expect(openingRedirect('archive', '/archive/wubby')).toBeNull()
    expect(openingRedirect('archive', '/', true)).toBeNull()
  })
})

describe('mode store', () => {
  it('starts in Videos', () => {
    expect(useModeStore.getState().mode).toBe('videos')
  })

  it('follows the page and keeps the mode on shared pages', () => {
    const { visit } = useModeStore.getState()
    visit('/music/liked')
    expect(useModeStore.getState().mode).toBe('music')
    visit('/settings#player')
    expect(useModeStore.getState().mode).toBe('music')
    visit('/watch/abc?t=3')
    expect(useModeStore.getState().mode).toBe('videos')
  })

  it('switching returns to the last page of that side', () => {
    const { visit } = useModeStore.getState()
    visit('/music/library')
    visit('/feed')
    expect(switchTarget(useModeStore.getState(), 'music')).toBe('/music/library')
    expect(switchTarget(useModeStore.getState(), 'videos')).toBe('/feed')
  })

  it('switching from a shared page goes to the home, not back to Settings', () => {
    const { visit } = useModeStore.getState()
    visit('/music')
    visit('/settings')
    expect(switchTarget(useModeStore.getState(), 'music')).toBe('/music')
    expect(switchTarget(useModeStore.getState(), 'videos')).toBe('/')
  })

  it('remembers only the mode across restarts', () => {
    useModeStore.getState().visit('/music/liked')
    expect(savedModeState(useModeStore.getState())).toEqual({ mode: 'music' })
  })
})

describe('menus', () => {
  it('Videos has no Music link and Music has no video pages', () => {
    const paths = (id: string) => SIDES.find(s => s.id === id)!.tabs.flatMap(t => t.path ?? [])
    expect(paths('videos').some(p => p.startsWith('/music'))).toBe(false)
    expect(paths('music').every(p => p.startsWith('/music'))).toBe(true)
  })
})

