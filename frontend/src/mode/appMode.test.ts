import { beforeEach, describe, expect, it } from 'vitest'
import { logoTarget, modeForPath, savedModeState, switchTarget, useModeStore } from './appMode'
import { musicNavItems, videoNavItems } from '../components/layout/Sidebar'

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

  it('leaves shared pages to the current mode', () => {
    expect(modeForPath('/offline')).toBeNull()
    expect(modeForPath('/offline/video/abc')).toBeNull()
    expect(modeForPath('/settings')).toBeNull()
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
    expect(videoNavItems.some(i => i.to.startsWith('/music'))).toBe(false)
    expect(musicNavItems.every(i => i.to.startsWith('/music') || i.to === '/offline')).toBe(true)
  })
})

describe('logo at the top', () => {
  it('on the Music side, goes back to the videos side where you left it', () => {
    expect(logoTarget({ lastPath: { videos: '/feed', music: '/music' } }, 'music')).toEqual({ path: '/feed', mode: 'videos' })
    expect(logoTarget({ lastPath: { videos: '/settings', music: '/music' } }, 'music')).toEqual({ path: '/', mode: 'videos' })
  })
  it('on the videos side, goes to the videos home', () => {
    expect(logoTarget({ lastPath: { videos: '/feed', music: '/music' } }, 'videos')).toEqual({ path: '/', mode: 'videos' })
  })
})
