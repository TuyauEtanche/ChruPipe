import { beforeEach, describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import ModeSwitch from './ModeSwitch'
import { openingRedirect, useModeStore } from './appMode'

const initial = useModeStore.getState()
beforeEach(() => useModeStore.setState(initial, true))

const render = () => renderToStaticMarkup(<MemoryRouter><ModeSwitch /></MemoryRouter>)
const pressed = (html: string) => [...html.matchAll(/aria-pressed="true"[^>]*>.*?<\/svg>([^<]+)</g)].map(m => m[1])

describe('ModeSwitch', () => {
  it('shows both sides, with Videos selected at first', () => {
    const html = render()
    expect(html).toContain('aria-label="Videos or music"')
    expect(html).toContain('ChruPipe Music')
    expect(pressed(html)).toEqual(['ChruPipe'])
  })
})

describe('opening the app', () => {
  it('goes to the Music home when Music was the last side', () => {
    expect(openingRedirect('music', '/')).toBe('/music')
  })
  it('stays put otherwise', () => {
    expect(openingRedirect('videos', '/')).toBeNull()
    expect(openingRedirect('music', '/music/liked')).toBeNull()
    expect(openingRedirect('music', '/watch/abc')).toBeNull()
  })
  it('leaves an offline start to "On this device"', () => {
    expect(openingRedirect('music', '/', true)).toBeNull()
  })
})
